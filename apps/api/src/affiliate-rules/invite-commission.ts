import { Prisma, StatusComissao } from '@prisma/client';
import { isSuperAdmin } from '../admin/superadmin';

/**
 * Comissão de quem convidou: o administrador que convidou (ou cadastrou) o afiliado ganha um percentual sobre a mesma
 * taxa de administração que serve de base para a comissão do afiliado. Exemplo: afiliado com 20% e convite com 10%.
 * O percentual padrão fica em configuracoes_sistema ("afiliado.comissao_convite"); cada afiliado pode ter o seu.
 */
export const INVITE_COMMISSION_KEY = 'afiliado.comissao_convite';
export const DEFAULT_INVITE_PCT = 10;
export const MAX_INVITE_PCT = 50;

const round2 = (value: number) => Math.round(value * 100) / 100;

export function normalizeInvitePct(raw: unknown, fallback = DEFAULT_INVITE_PCT): number {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= MAX_INVITE_PCT ? round2(value) : fallback;
}

type ConfigStore = { configuracaoSistema?: { findUnique: (args: { where: { chave: string } }) => Promise<{ valor: string } | null> } };

export async function readInviteCommissionPct(store: ConfigStore): Promise<number> {
  if (!store.configuracaoSistema?.findUnique) return DEFAULT_INVITE_PCT;
  const row = await store.configuracaoSistema.findUnique({ where: { chave: INVITE_COMMISSION_KEY } }).catch(() => null);
  if (!row?.valor) return DEFAULT_INVITE_PCT;
  try { return normalizeInvitePct((JSON.parse(row.valor) as { pct?: unknown })?.pct); } catch { return DEFAULT_INVITE_PCT; }
}

/** Valor da comissão de convite sobre a base (taxa de administração da venda). */
export function inviteCommissionValue(base: number, pct: number): number {
  if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(pct) || pct <= 0) return 0;
  return round2(base * (pct / 100));
}

type Tx = Prisma.TransactionClient;

/** Quem recebe a comissão de convite das vendas deste afiliado (só administrador ativo, fora a conta principal) e com qual percentual. */
export async function inviterFor(tx: Tx, afiliadoId: string): Promise<{ usuarioId: string; pct: number } | null> {
  const affiliate = await tx.afiliado.findUnique({
    where: { id: afiliadoId },
    select: { usuarioId: true, comissaoConvitePct: true, convidadoPor: { select: { id: true, papel: true, email: true, desativadoEm: true } } },
  });
  const inviter = affiliate?.convidadoPor;
  if (!affiliate || !inviter || inviter.papel !== 'admin' || inviter.desativadoEm || inviter.id === affiliate.usuarioId) return null;
  // A conta principal é a própria empresa: não gera comissão de convite para ela mesma.
  if (isSuperAdmin(inviter)) return null;
  const pct = affiliate.comissaoConvitePct !== null ? normalizeInvitePct(Number(affiliate.comissaoConvitePct), 0) : await readInviteCommissionPct(tx);
  return pct > 0 ? { usuarioId: inviter.id, pct } : null;
}

/**
 * Cria (uma vez por cota) a comissão de convite de uma venda confirmada do afiliado.
 * Não mexe em comissão que já existe: a venda confirmada de novo não gera duas.
 */
export async function createInviteCommission(tx: Tx, input: { cotaId: string; afiliadoId: string; base: number }) {
  const inviter = await inviterFor(tx, input.afiliadoId);
  if (!inviter) return null;
  const value = inviteCommissionValue(input.base, inviter.pct);
  if (value <= 0) return null;
  return tx.comissaoConvite.upsert({
    where: { cotaId: input.cotaId },
    create: { usuarioId: inviter.usuarioId, afiliadoId: input.afiliadoId, cotaId: input.cotaId, valor: new Prisma.Decimal(value), baseCalculo: new Prisma.Decimal(round2(input.base)), percentual: new Prisma.Decimal(inviter.pct), status: StatusComissao.pendente },
    update: {},
  });
}

/** A venda foi cancelada ou estornada: a comissão de convite que ainda não foi paga deixa de valer. */
export async function cancelInviteCommission(tx: Tx, cotaId: string | { in: string[] }, observacao?: string) {
  return tx.comissaoConvite.updateMany({ where: { cotaId, status: StatusComissao.pendente }, data: { status: StatusComissao.cancelada, ...(observacao ? { observacao } : {}) } });
}

/**
 * A venda passou para outro afiliado (ou virou venda direta): a comissão de convite acompanha.
 * Comissão de convite já paga fica como está, para nunca pagar duas vezes.
 */
export async function moveInviteCommission(tx: Tx, input: { cotaId: string; afiliadoId: string | null; base: number; observacao: string }) {
  const current = await tx.comissaoConvite.findUnique({ where: { cotaId: input.cotaId } });
  if (current?.status === StatusComissao.paga) return current;
  const inviter = input.afiliadoId ? await inviterFor(tx, input.afiliadoId) : null;
  const value = inviter ? inviteCommissionValue(input.base, inviter.pct) : 0;
  if (!inviter || value <= 0 || !input.afiliadoId) {
    if (current && current.status === StatusComissao.pendente) return tx.comissaoConvite.update({ where: { id: current.id }, data: { status: StatusComissao.cancelada, observacao: input.observacao } });
    return current;
  }
  const data = { usuarioId: inviter.usuarioId, afiliadoId: input.afiliadoId, valor: new Prisma.Decimal(value), baseCalculo: new Prisma.Decimal(round2(input.base)), percentual: new Prisma.Decimal(inviter.pct), status: StatusComissao.pendente, observacao: input.observacao };
  return current ? tx.comissaoConvite.update({ where: { id: current.id }, data }) : tx.comissaoConvite.create({ data: { ...data, cotaId: input.cotaId } });
}

/** Total das comissões de convite por situação (para os relatórios financeiros). */
export async function inviteCommissionTotals(prisma: unknown, where: Prisma.ComissaoConviteWhereInput = {}): Promise<{ pendente: number; paga: number; cancelada: number }> {
  const out = { pendente: 0, paga: 0, cancelada: 0 };
  const table = (prisma as { comissaoConvite?: { groupBy?: (args: unknown) => Promise<Array<{ status: StatusComissao; _sum: { valor: Prisma.Decimal | null } }>> } }).comissaoConvite;
  if (!table?.groupBy) return out;
  const rows = await table.groupBy({ by: ['status'], where, _sum: { valor: true } }).catch(() => []);
  for (const row of rows) out[row.status] = round2(Number(row._sum.valor ?? 0));
  return out;
}
