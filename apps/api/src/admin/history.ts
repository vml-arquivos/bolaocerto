import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../common/prisma.service';
import type { AuthUser } from '../auth/auth.utils';
import { isSuperAdmin } from './superadmin';
import type { AdminListQueryDto, HistoryQueryDto } from './admin.dto';

type Paging = { page: number; pageSize: number; skip: number; take: number };
export function requireOwner(actor: AuthUser) {
  if (!actor || actor.verComoPor || !isSuperAdmin(actor))
    throw new ForbiddenException('Exclusivo da conta principal.');
}
export function safeSnapshot(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(safeSnapshot);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [
      key,
      /senha|password|token|hash|cookie|authorization|secret|segredo|credencial|qr.?code|pix|cpf|cnpj|barras|digitavel|url|base64|certificado|assinatura|api.?key|chave|documentoIdentidade|private|otp|session|access.?key/i.test(
        key,
      )
        ? '[protegido]'
        : safeSnapshot(v),
    ]),
  );
}

export async function readHistory(
  db: PrismaService,
  q: HistoryQueryDto,
  { page, pageSize, skip, take }: Paging,
  dates: { gte?: Date; lte?: Date },
) {
  const sql = Prisma.sql;
  const conditions: Prisma.Sql[] = [sql`true`];
  if (dates.gte && dates.lte && dates.gte > dates.lte) throw new BadRequestException('Período invertido.');
  if (dates.gte) conditions.push(sql`a.criado_em >= ${dates.gte}`);
  if (dates.lte) conditions.push(sql`a.criado_em <= ${dates.lte}`);
  if (q.origem) conditions.push(q.origem === 'sistema' ? sql`a.ator_id IS NULL` : sql`a.ator_id IS NOT NULL`);
  const people = sql`concat_ws(' ',u.nome,u.email,alvo.nome,comprador.nome,c.titular_nome,vendedor.nome,a.payload_depois->>'nome',a.payload_antes->>'nome')`;
  const payment = sql`concat_ws(' ',p.id,p.psp_transaction_id,p.metodo,p.psp_provedor,
 case when a.entidade='pagamento' then a.entidade_id end,a.payload_depois->>'pspTransactionId',a.payload_antes->>'pspTransactionId',a.payload_depois->>'pagamentoId')`;
  const pool = sql`coalesce(c.bolao_id,case when a.entidade='bolao' then a.entidade_id end)`;
  const state = sql`coalesce(a.payload_depois->>'status',a.payload_depois#>>'{pagamento,status}')`;
  const contains = (expr: Prisma.Sql, term?: string) => {
    if (term?.trim()) conditions.push(sql`strpos(lower(${expr}),lower(${term.trim()}::text))>0`);
  };
  contains(people, q.pessoa);
  contains(payment, q.pagamento);
  contains(sql`a.evento`, q.status);
  contains(sql`a.entidade`, q.entidade);
  if (q.situacao) conditions.push(sql`lower(${state})=lower(${q.situacao}::text)`);
  contains(
    sql`concat_ws(' ',a.id,a.evento,a.entidade,a.entidade_id,a.ator_id,${people},${payment},c.id,c.comprador_id,${pool},'BL-'||left((${pool})::text,13),co.modalidade,co.numero_concurso,${state},a.payload_depois->>'rota',a.payload_depois->>'cotaId',a.payload_depois->>'bolaoId')`,
    q.busca,
  );
  // Cada ligação é 1:1. LEFT JOIN mantém o evento mesmo após remoção da entidade.
  const source = sql`FROM auditoria_eventos a
 LEFT JOIN usuarios u ON u.id=a.ator_id
 LEFT JOIN usuarios alvo ON a.entidade='usuario' AND alvo.id=a.entidade_id
 LEFT JOIN notas_fiscais nf ON a.entidade='nota_fiscal' AND nf.id=a.entidade_id
 LEFT JOIN pagamentos p ON (p.id=CASE WHEN a.entidade='pagamento' THEN a.entidade_id ELSE nf.pagamento_id END OR (a.entidade='cota' AND p.cota_id=a.entidade_id))
 LEFT JOIN cotas c ON c.id=coalesce(p.cota_id,case when a.entidade='cota' then a.entidade_id end)
 LEFT JOIN usuarios comprador ON comprador.id=c.comprador_id
 LEFT JOIN afiliados af ON af.id=c.afiliado_referencia_id
 LEFT JOIN usuarios vendedor ON vendedor.id=af.usuario_id
 LEFT JOIN boloes b ON b.id=${pool}
 LEFT JOIN concursos co ON co.id=CASE WHEN a.entidade='concurso' THEN a.entidade_id ELSE b.concurso_id END
 WHERE ${Prisma.join(conditions, ' AND ')}`;
  const [counts, rows] = await db.$transaction(
    [
      db.$queryRaw<{ total: number }[]>(sql`select count(*)::int total ${source}`),
      db.$queryRaw<
        Record<string, unknown>[]
      >(sql`select a.id,a.entidade,a.entidade_id "entidadeId",a.evento,a.criado_em "criadoEm",a.ator_id "atorId",u.nome "autor",alvo.nome "alvo",
 a.payload_antes "payloadAntes",a.payload_depois "payloadDepois",${state} "situacao",
 p.id "pagamentoId",p.metodo::text "metodo",p.valor_bruto::text "valor",p.status::text "atual",p.psp_transaction_id "transacao",
 c.id "cotaId",c.quantidade,comprador.nome "comprador",vendedor.nome "vendedor",${pool} "bolaoId",co.modalidade,co.numero_concurso "concurso"
 ${source} ORDER BY a.criado_em DESC,a.id DESC LIMIT ${take} OFFSET ${skip}`),
    ],
    { isolationLevel: 'RepeatableRead' },
  );
  const total = counts[0]?.total ?? 0;
  return {
    items: rows.map((r) => ({
      ...r,
      payloadAntes: safeSnapshot(r.payloadAntes),
      payloadDepois: safeSnapshot(r.payloadDepois),
    })),
    pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) },
  };
}

export async function readPanel(db: PrismaService, id: string, q: AdminListQueryDto, { skip, take, page }: Paging) {
  const user = await db.usuario.findUnique({
    where: { id },
    select: {
      id: true,
      nome: true,
      email: true,
      papel: true,
      criadoEm: true,
      desativadoEm: true,
      statusKyc: true,
      afiliado: { select: { codigoAfiliado: true, statusAprovacao: true } },
      lotericasOperadas: { select: { id: true, razaoSocial: true, statusContrato: true } },
      _count: { select: { cotasCompradas: true } },
    },
  });
  if (!user || user.desativadoEm) throw new NotFoundException('Conta indisponível.');
  const mode = q.modalidade ?? 'conta';
  const select = {
    id: true,
    status: true,
    concurso: { select: { modalidade: true, numeroConcurso: true } },
    jogos: { orderBy: { ordem: 'asc' }, select: { ordem: true, numeros: true, status: true } },
  } as const;
  const paging = { skip, take: take + 1, orderBy: [{ criadoEm: 'desc' as const }, { id: 'desc' as const }] };
  const pack = (rows: unknown[]) => ({ user, page, more: rows.length > take, items: rows.slice(0, take) });
  if (mode === 'conta' || mode === 'equipe') return pack([]);
  if (mode === 'carteira')
    return pack(
      await db.carteiraMovimento.findMany({
        where: { usuarioId: id },
        ...paging,
        select: { id: true, criadoEm: true, tipo: true, valorCentavos: true, descricao: true },
      }),
    );
  if (mode === 'contratos')
    return pack(
      await db.contrato.findMany({
        where: { usuarioId: id },
        ...paging,
        select: { id: true, criadoEm: true, titulo: true, status: true, assinadoEm: true },
      }),
    );
  if (mode === 'grupos')
    return pack(
      await db.grupoMembro.findMany({
        where: { usuarioId: id },
        ...paging,
        select: { id: true, criadoEm: true, grupo: { select: { id: true, nome: true, tipo: true } } },
      }),
    );
  if (mode === 'comissoes')
    return pack(
      await db.comissao.findMany({
        where: { afiliado: { usuarioId: id } },
        ...paging,
        select: { id: true, criadoEm: true, cotaId: true, valor: true, status: true, pagoEm: true },
      }),
    );
  if (mode === 'loterica' || mode === 'boloes') {
    const where: Prisma.BolaoWhereInput =
      mode === 'loterica'
        ? { lotericaParceiraId: { in: user.lotericasOperadas.map((l) => l.id) }, lotericaEnviadoEm: { not: null } }
        : { criadoPor: id };
    return pack(
      await db.bolao.findMany({
        where,
        ...paging,
        select: { ...select, cotasVendidas: true, totalCotas: true, lotericaEnviadoEm: true },
      }),
    );
  }
  if (!['cliente', 'afiliado'].includes(mode)) throw new BadRequestException('Painel inválido.');
  const where: Prisma.CotaWhereInput =
    mode === 'cliente' ? { compradorId: id } : { afiliadoReferencia: { usuarioId: id } };
  return pack(
    await db.cota.findMany({
      where,
      ...paging,
      select: {
        id: true,
        criadoEm: true,
        quantidade: true,
        status: true,
        comprador: { select: { nome: true } },
        bolao: { select },
        pagamento: { select: { id: true, status: true, metodo: true, valorBruto: true, confirmadoEm: true } },
        comissao: { select: { valor: true, status: true } },
      },
    }),
  );
}
