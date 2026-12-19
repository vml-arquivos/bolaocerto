import { Prisma, StatusBolao, StatusCota } from '@prisma/client';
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

/** Cotas que contam como venda (ou que ainda podem virar venda: reserva com Pix gerado). */
const SOLD_OR_PENDING: StatusCota[] = [StatusCota.reservada, StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada];

/**
 * Bolão que chegou ao horário limite (ou ao sorteio) sem nenhuma cota vendida é encerrado e arquivado:
 * sai de todas as listas do site, do painel e dos links do afiliado, e fica guardado no histórico.
 * Não mexe em bolão de teste, nem em bolão com cota paga ou com reserva aguardando o Pix (espera a reserva vencer).
 */
export function emptyFinishedWhere(now: Date = new Date()): Prisma.BolaoWhereInput {
  return {
    arquivadoEm: null, teste: false, cotasVendidas: 0,
    status: { in: [StatusBolao.rascunho, StatusBolao.aberto, StatusBolao.fechado] },
    concurso: { OR: [{ cutoffAt: { lte: now } }, { resultado: { isNot: null } }] },
    cotas: { none: { status: { in: SOLD_OR_PENDING } } },
  };
}

export async function archiveEmptyFinishedPools(prisma: PrismaService, audit: AuditService | null, now: Date = new Date()): Promise<string[]> {
  const pools = await prisma.bolao.findMany({ where: emptyFinishedWhere(now), select: { id: true, status: true }, take: 500 });
  if (!pools.length) return [];
  const ids = pools.map((pool) => pool.id);
  // Repete o filtro na gravação: se entrou uma venda entre a busca e a gravação, o bolão fica como está.
  await prisma.bolao.updateMany({ where: { id: { in: ids }, ...emptyFinishedWhere(now) }, data: { status: StatusBolao.fechado, arquivadoEm: now } });
  if (audit) {
    for (const pool of pools) await audit.record(prisma, { entidade: 'bolao', entidadeId: pool.id, evento: 'bolao.arquivado_automatico', payloadAntes: { status: pool.status, arquivado: false }, payloadDepois: { status: StatusBolao.fechado, arquivado: true, motivo: 'Chegou ao horário limite do sorteio sem nenhuma cota vendida', em: now.toISOString() } }).catch(() => undefined);
  }
  return ids;
}
