import { Prisma, StatusBolao } from '@prisma/client';
import type { AuditService } from '../common/audit.service';
import type { PrismaService } from '../common/prisma.service';

/**
 * Bolão cujo concurso já passou do horário limite (ou já tem resultado) sai da venda na hora:
 * o status vai de "aberto" para "fechado". Ele some da vitrine, da aba "Abertos" do painel e dos links do afiliado,
 * mas continua no histórico, na operação (registro na lotérica) e na apuração. Nada de cota, pagamento ou comissão muda.
 */
export function finishedSaleWhere(now: Date = new Date()): Prisma.BolaoWhereInput {
  return { status: StatusBolao.aberto, concurso: { OR: [{ cutoffAt: { lte: now } }, { resultado: { isNot: null } }] } };
}

/** Filtro do que ainda está à venda de verdade: concurso antes do horário limite e sem resultado. */
export function onSaleContestWhere(now: Date = new Date()): Prisma.ConcursoWhereInput {
  return { cutoffAt: { gt: now }, resultado: { is: null } };
}

export async function closeFinishedPools(prisma: PrismaService, audit: AuditService | null, now: Date = new Date()): Promise<string[]> {
  const pools = await prisma.bolao.findMany({ where: finishedSaleWhere(now), select: { id: true }, take: 500 });
  if (!pools.length) return [];
  const ids = pools.map((pool) => pool.id);
  // Repete o filtro no update: se alguém mexeu no bolão entre a busca e a gravação, ele não é fechado por engano.
  await prisma.bolao.updateMany({ where: { id: { in: ids }, ...finishedSaleWhere(now) }, data: { status: StatusBolao.fechado } });
  if (audit) {
    for (const id of ids) await audit.record(prisma, { entidade: 'bolao', entidadeId: id, evento: 'bolao.fechado_automatico', payloadDepois: { motivo: 'Concurso passou do horário limite ou já foi sorteado', em: now.toISOString() } }).catch(() => undefined);
  }
  return ids;
}
