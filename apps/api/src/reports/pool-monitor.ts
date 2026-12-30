import { validUncollected } from '../shares/credit';
import { integrity, transfers, type Flags } from './integrity';
import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../common/prisma.service';
import { PROOF_TYPES } from '../attachments/proof';

// Compact 16-byte UUIDs keep a selection of 300 pools below ordinary URL limits.
export function selectedPools(value: string) {
  const bytes = Buffer.from(value, 'base64url');
  if (!bytes.length || bytes.length > 4800 || bytes.length % 16 || bytes.toString('base64url') !== value)
    throw new BadRequestException('Seleção inválida. Atualize os bolões e tente novamente.');
  const ids: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const hex = bytes.toString('hex', i, i + 16);
    ids.push(
      [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-'),
    );
  }
  return [...new Set(ids)];
}

export function reconcileRow(
  status: string,
  paid: unknown,
  payment?: { status: string; valorBruto: unknown } | null,
  origin?:string,
) {
  if (origin==='cortesia'||origin==='a_prazo') {
    if (validUncollected(origin,paid,payment)) return null;
    return 'Conferir lançamento e valor da cota especial';
  }
  const confirmed = payment?.status === 'confirmado';
  const allocated = ['paga', 'registrada', 'apurada', 'premiada'].includes(status);
  const cents = (n: unknown) => Math.round(Number(n) * 100);
  if (confirmed && !allocated) return 'Pagamento confirmado sem cota paga';
  if (allocated && !confirmed) return 'Cota paga sem confirmação de pagamento';
  if (allocated && confirmed && (paid == null || cents(paid) !== cents(payment.valorBruto)))
    return 'Conferir valor da cota e do pagamento';
  return null;
}

export async function monitorPools(
  db: PrismaService,
  ids: string[],
  now: Date,
  checks?: { pools: Parameters<typeof integrity>[0][]; flags: Map<string, Flags> },
) {
  const result = new Map(
    ids.map((id) => [
      id,
      {
        jogosCadastrados: 0,
        provas: 0,
        comprovantesVisiveis: 0,
        notasErro: 0,
        semNota: 0,
        vencidas: 0,
        divergencias: 0,
        confirmadoCentavos: 0,
      },
    ]),
  );
  if (!ids.length) return result;
  const where = { bolaoId: { in: ids } };
  const [games, proofs, shares] = await Promise.all([
    db.jogoBolao.groupBy({ by: ['bolaoId'], where, _count: { _all: true } }),
    db.anexo.groupBy({
      by: ['bolaoId', 'visivelParticipantes'],
      where: { ...where, cotaId: null, removidoEm: null, tipo: { in: [...PROOF_TYPES] } },
      _count: { _all: true },
    }),
    db.cota.findMany({
      where,
      select: {
        bolaoId: true,
        id: true,
        quantidade: true,
        valorPremio: true,
        status: true,
        valorPago: true, origemVenda:true,
        expiraReservaEm: true,
        pagamento: {
          select: {
            status: true,
            valorBruto: true,
            pspTransactionId: true,
            notaFiscal: { select: { status: true } },
          },
        },
      },
    }),
  ]);
  if (checks) {
    const byPool = new Map<string, typeof shares>();
    for (const s of shares) {
      if (!byPool.has(s.bolaoId)) byPool.set(s.bolaoId, []);
      byPool.get(s.bolaoId)!.push(s);
    }
    const missing = await transfers(db, shares.map((s) => s.id).filter(Boolean));
    for (const p of checks.pools) checks.flags.set(p.id, integrity(p, byPool.get(p.id) ?? [], missing));
  }
  for (const x of games) result.get(x.bolaoId)!.jogosCadastrados = x._count._all;
  for (const x of proofs)
    if (x.bolaoId) {
      const entry = result.get(x.bolaoId)!;
      entry.provas += x._count._all;
      if (x.visivelParticipantes) entry.comprovantesVisiveis += x._count._all;
    }
  for (const x of shares) {
    const state = result.get(x.bolaoId)!;
    const pay = x.pagamento;
    if (pay?.notaFiscal?.status === 'erro') state.notasErro++;
    if (pay?.status === 'confirmado') {
      state.confirmadoCentavos += Math.round(Number(pay.valorBruto) * 100);
      if (!pay.notaFiscal) state.semNota++;
    }
    if (x.status === 'reservada' && x.expiraReservaEm && x.expiraReservaEm < now) state.vencidas++;
    if (reconcileRow(x.status, x.valorPago, pay,x.origemVenda)) state.divergencias++;
  }
  return result;
}
