import type { PrismaService } from '../common/prisma.service';
import type { AuthUser } from '../auth/auth.utils';
import { canManage, isSuperAdmin } from '../admin/superadmin';

type Pool = {
  id: string;
  cotasVendidas: number;
  totalCotas: number | null;
  cotasIlimitadas: boolean;
  premioTotal: unknown;
  status: string;
};
type Share = {
  id: string;
  bolaoId: string;
  status: string;
  quantidade: number;
  valorPremio: unknown;
  pagamento?: {
    criadoEm?: Date;
    status: string;
    valorBruto: unknown;
    pspTransactionId?: string | null;
  } | null;
};
export function integrity(pool: Pool, shares: Share[], missing: Set<string>) {
  let occupied = 0,
    prize = 0,
    unallocated = 0,
    transfers = 0,
    duplicates = 0;
  const transactions = new Set<string>();
  for (const s of shares) {
    if (missing.has(s.id)) transfers++;
    const paid = ['paga', 'registrada', 'apurada', 'premiada'].includes(s.status);
    if (paid || s.status === 'reservada') occupied += s.quantidade;
    if (paid) {
      if (s.valorPremio == null) unallocated++;
      prize += Math.round(Number(s.valorPremio ?? 0) * 100);
    }
    const ref = s.pagamento?.pspTransactionId?.trim();
    if (s.pagamento?.status === 'confirmado' && ref) {
      if (transactions.has(ref)) duplicates++;
      transactions.add(ref);
    }
  }
  const expected = Math.round(Number(pool.premioTotal ?? 0) * 100);
  return {
    contadorDivergente: pool.cotasVendidas != null && occupied !== pool.cotasVendidas,
    capacidadeExcedida: !pool.cotasIlimitadas && pool.totalCotas != null && occupied > pool.totalCotas,
    rateioPendente: pool.status === 'apurado' && (prize !== expected || (expected > 0 && unallocated > 0)),
    transferenciasIncompletas: transfers,
    referenciasRepetidas: duplicates,
  };
}
export type Flags = ReturnType<typeof integrity>;
export async function transfers(db: PrismaService, ids: string[]) {
  const incomplete = new Set<string>();
  for (let start = 0; start < ids.length; start += 1500) {
    const events = await db.auditoriaEvento.findMany({
      where: {
        entidade: 'cota',
        entidadeId: { in: ids.slice(start, start + 1500) },
        evento: 'cota.venda_transferida',
      },
      select: { entidadeId: true, atorId: true, payloadAntes: true, payloadDepois: true },
    });
    for (const e of events) {
      const reason = (e.payloadDepois as { motivo?: unknown } | null)?.motivo;
      if (!e.atorId || !e.payloadAntes || typeof reason !== 'string' || !reason.trim())
        incomplete.add(e.entidadeId);
    }
  }
  return incomplete;
}
export function responsible(
  actor: AuthUser,
  user?: { id: string; nome: string; papel: string; email: string } | null,
) {
  if (!user) return 'Equipe administrativa';
  return actor.id === user.id ? 'Você' : canManage(actor, user) ? user.nome : 'Responsável da equipe';
}
export async function auditTrail(db: PrismaService, actor: AuthUser, id: string, ids: string[]) {
  if (!isSuperAdmin(actor) || actor.verComoPor) return null;
  const rows = await db.auditoriaEvento.findMany({
    where: {
      OR: [
        { entidade: 'bolao', entidadeId: id },
        ...['cota', 'pagamento'].map((entidade) => ({ entidade, entidadeId: { in: ids.slice(0, 5000) } })),
      ],
    },
    select: { evento: true, criadoEm: true, entidadeId: true, ator: { select: { nome: true } } },
    orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }],
    take: 101,
  });
  return {
    partial: rows.length > 100 || ids.length > 5000,
    items: rows
      .slice(0, 100)
      .map((e) => ({
        event: e.evento,
        date: e.criadoEm,
        record: e.entidadeId,
        actor: e.ator?.nome ?? 'Sistema ou sem ator',
      })),
  };
}

const stageNames: Record<string, string> = {
  'bolao.ficha_gerada': 'Arquivo da ficha gerado',
  'bolao.publicado': 'Publicado',
  'bolao.aprovado_e_publicado': 'Aprovado e publicado',
  'bolao.fechado': 'Vendas encerradas',
  'bolao.fechado_automatico': 'Vendas encerradas automaticamente',
  'bolao.reaberto': 'Vendas reabertas',
  'bolao.cancelado': 'Cancelado',
  'bolao.numeros_definidos': 'Dezenas definidas',
  'bolao.cotas_transferidas_entrada': 'Transferência de cotas recebida',
  'bolao.cotas_transferidas_saida': 'Transferência de cotas enviada',
  'bolao.contador_corrigido': 'Contador corrigido',
};
export async function operationalStages(db: PrismaService, actor: AuthUser, id: string) {
  const raw = await db.auditoriaEvento.findMany({
    where: { entidade: 'bolao', entidadeId: id, evento: { in: Object.keys(stageNames) } },
    select: {
      evento: true,
      criadoEm: true,
      ator: { select: { id: true, nome: true, papel: true, email: true } },
    },
    orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }],
    take: 101,
  });
  return {
    partial: raw.length > 100,
    items: raw
      .slice(0, 100)
      .map((e) => ({
        date: e.criadoEm,
        title: stageNames[e.evento],
        actor: e.ator ? responsible(actor, e.ator) : 'Sistema ou sem ator',
      })),
  };
}
