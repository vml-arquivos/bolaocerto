import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { isSuperAdmin } from '../admin/superadmin';
import type { AuthUser } from '../auth/auth.utils';
import type { PrismaService } from '../common/prisma.service';
import { poolCode, poolCodeRange, receiptRange } from '../pools/pool-code';

export function parseSearch(input: unknown) {
  const q = typeof input === 'string' ? input.trim() : '';
  if (q.length < 3 || !/[a-z0-9]/i.test(q) || q.length > 110 || /[%\\]/.test(q) || /[\x00-\x1f]/.test(q))
    throw new BadRequestException('Informe de 3 a 110 caracteres válidos.');
  const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(q) ? q : undefined;
  const digits = /^[+()\d. /-]+$/.test(q) ? q.replace(/\D/g, '') : '';
  const contest = /^#?\d{1,8}$/.test(q) ? Number(q.replace('#', '')) : null;
  return { q, uuid, digits, contest, code: poolCodeRange(q), receipt: receiptRange(q) };
}

// Body only. Do not place a CPF, phone or provider reference in navigation URLs.
export async function universalSearch(db: PrismaService, actor: AuthUser, input: unknown, page: unknown = 1) {
  if (!isSuperAdmin(actor) || actor.verComoPor || actor.espelho) throw new ForbiddenException();
  const { q, uuid, digits, contest, code, receipt } = parseSearch(input);
  const text = { contains: q.replace(/_/g, '\\_'), mode: 'insensitive' as const };
  if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1 || page > 1000)
    throw new BadRequestException('Página inválida. Refine a pesquisa.');
  const size = 12,
    take = size + 1,
    skip = (page - 1) * size;
  const identity = uuid ? { id: uuid } : null;
  const customer = {
    OR: [
      ...(identity ? [identity] : []),
      { nome: text },
      { email: text },
      { afiliado: { codigoAfiliado: text } },
      ...(digits.length === 11 ? [{ cpf: digits }] : []),
      ...(digits.length >= 7 ? [{ telefone: { endsWith: digits } }] : []),
    ],
  };
  const ref = {
    id: true,
    teste: true,
    arquivadoEm: true,
    concurso: { select: { numeroConcurso: true, modalidade: true } },
  } as const;
  const [pools, people, sales, shops, files, events] = await Promise.all([
    db.bolao.findMany({
      take,
      skip,
      orderBy: [{ criadoEm: 'desc' }, { id: 'asc' }],
      where: code
        ? { id: code }
        : (identity ??
          (contest !== null
            ? { concurso: { numeroConcurso: contest } }
            : {
                OR: [
                  { grupo: { nome: text } },
                  { codigoBilhete: { equals: q } },
                  { lotericaParceira: { razaoSocial: text } },
                ],
              })),
      select: ref,
    }),
    db.usuario.findMany({
      take,
      skip,
      orderBy: [{ nome: 'asc' }, { id: 'asc' }],
      where: { ...customer, desativadoEm: null },
      select: { id: true, nome: true, papel: true },
    }),
    db.cota.findMany({
      take,
      skip,
      orderBy: [{ criadoEm: 'desc' }, { id: 'asc' }],
      where: receipt
        ? { id: receipt }
        : {
            OR: [
              ...(identity ? [identity, { pagamento: identity }] : []),
              { pagamento: { pspTransactionId: q } },
              ...(digits.length === 11 ? [{ titularCpf: digits }] : []),
              { titularNome: text },
              { comprador: customer },
            ],
          },
      select: { id: true, bolaoId: true, status: true, pagamento: { select: { id: true, status: true } } },
    }),
    db.lotericaParceira.findMany({
      take,
      skip,
      orderBy: [{ razaoSocial: 'asc' }, { id: 'asc' }],
      where: {
        OR: [
          ...(identity ? [identity] : []),
          { razaoSocial: text },
          { codigoCaixa: q },
          ...(digits.length === 14 ? [{ cnpj: digits }] : []),
        ],
      },
      select: { id: true, razaoSocial: true, statusContrato: true },
    }),
    db.anexo.findMany({
      take,
      skip,
      orderBy: [{ criadoEm: 'desc' }, { id: 'asc' }],
      where: { removidoEm: null, OR: [...(identity ? [identity] : []), { nomeOriginal: text }] },
      select: { id: true, nomeOriginal: true, bolaoId: true, cotaId: true },
    }),
    db.auditoriaEvento.findMany({
      take,
      skip,
      orderBy: [{ criadoEm: 'desc' }, { id: 'asc' }],
      where: uuid ? { OR: [{ id: uuid }, { entidadeId: uuid }] } : { evento: text },
      select: { entidadeId: true, evento: true, criadoEm: true },
    }),
  ]);
  const results = [
    ...pools.slice(0, size).map((p) => ({
      kind: 'Bolões',
      title:
        poolCode(p.id) +
        ' · ' +
        p.concurso.modalidade +
        ' #' +
        p.concurso.numeroConcurso +
        (p.teste ? ' · Teste' : '') +
        (p.arquivadoEm ? ' · Arquivado' : ''),
      pool: p.id,
    })),
    ...people
      .slice(0, size)
      .map((p) => ({ kind: 'Pessoas', title: p.nome + ' · ' + p.papel, user: p.id, record: p.id })),
    ...sales.slice(0, size).map((s) => ({
      kind: 'Cotas e pagamentos',
      title:
        poolCode(s.bolaoId) +
        ' · Recibo BL-' +
        s.id.slice(0, 8).toUpperCase() +
        ' · ' +
        s.status +
        ' · ' +
        (s.pagamento?.status ?? 'sem cobrança'),
      pool: s.bolaoId,
      share: s.id,
      record: s.pagamento?.id ?? s.id,
    })),
    ...shops.slice(0, size).map((s) => ({
      kind: 'Lotéricas',
      title: s.razaoSocial + ' · ' + s.statusContrato,
      record: s.id,
    })),
    ...files.slice(0, size).map((s) => ({
      kind: 'Anexos',
      title: poolCode(s.bolaoId) + ' · ' + s.nomeOriginal,
      pool: s.bolaoId,
      share: s.cotaId,
      file: s.id,
      record: s.id,
    })),
    ...events.slice(0, size).map((e) => ({
      kind: 'Histórico',
      title: e.evento + ' · ' + e.criadoEm.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
      record: e.entidadeId,
    })),
  ];
  return {
    results,
    limited: page < 1000 && [pools, people, sales, shops, files, events].some((x) => x.length === take),
  };
}
