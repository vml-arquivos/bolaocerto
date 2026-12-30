import { BadRequestException } from '@nestjs/common';
import { capFestivalSales, calculateBrazilCutoff, provisionalContestNumber } from '@bolaocerto/shared-types';

type Db = {
  concurso: { findFirst: (args: never) => Promise<{ numeroConcurso: number } | null>; findMany: (args: never) => Promise<any[]>; findUnique: (args: never) => Promise<any>; update: (args: never) => Promise<any> };
  configLoteria: { findUnique: (args: never) => Promise<{ horarioCorteLocal: string } | null> };
  $transaction: <T>(cb: (tx: any) => Promise<T>) => Promise<T>;
};

/** Fecha as apostas no horário padrão da modalidade ou 1 hora antes do sorteio, o que vier primeiro (sorteios de manhã). */
export function festivalCutoff(drawDate: Date, horarioCorteLocal: string, key?: string | null): Date {
  const standard = calculateBrazilCutoff(drawDate, horarioCorteLocal);
  const beforeDraw = new Date(drawDate.getTime() - 60 * 60 * 1000);
  return capFestivalSales(key, drawDate, standard <= beforeDraw ? standard : beforeDraw, horarioCorteLocal);
}

const NOMES: Record<string, string> = { megasena: 'Mega-Sena', lotofacil: 'Lotofácil', quina: 'Quina', lotomania: 'Lotomania', duplasena: 'Dupla Sena', timemania: 'Timemania', diadesorte: 'Dia de Sorte', supersete: 'Super Sete', loteca: 'Loteca' };

/** Maior número de concurso que já foi sorteado (tem data passada ou já foi apurado). Número de festa/cadastro novo precisa ser maior que ele. */
export async function lastDrawnNumber(db: Pick<Db, 'concurso'>, modalidade: string): Promise<number | null> {
  const row = await db.concurso.findFirst({ where: { modalidade, numeroConcurso: { gt: 0 }, OR: [{ status: 'apurado', especial: null }, { dataSorteio: { lte: new Date() } }] }, orderBy: { numeroConcurso: 'desc' }, select: { numeroConcurso: true } } as never);
  return row?.numeroConcurso ?? null;
}

/** Recusa número de concurso que já foi sorteado: gravar um sorteio futuro com esse número faria a CAIXA "apurar" o concurso errado. */
export async function assertNumberNotDrawn(db: Pick<Db, 'concurso'>, modalidade: string, numero: number): Promise<void> {
  const last = await lastDrawnNumber(db, modalidade);
  if (last !== null && numero <= last) {
    throw new BadRequestException(`O concurso ${numero} da ${NOMES[modalidade] ?? modalidade} já foi sorteado (o último foi o ${last}). Informe um número maior que ${last}, ou deixe o número em branco se a CAIXA ainda não divulgou.`);
  }
}

/** Na sincronização, recupera apenas festas futuras sem resultado e com prazo vigente. */
export async function healBrokenFestivals(db: Db): Promise<number> {
  try {
    const now = new Date();
    const broken = await db.concurso.findMany({
      where: { especial: { not: null }, status: 'apurado', resultado: { is: null }, dataSorteio: { gt: now }, cutoffAt: { gt: now } },
      include: { resultado: { select: { id: true } }, _count: { select: { boloes: true } } },
    } as never);
    let fixed = 0;
    for (const row of broken) {
      if (row.status !== 'apurado' || row.resultado || row.cutoffAt <= now || row.dataSorteio <= now) continue;
      const where = { id: row.id, status: 'apurado', resultado: { is: null }, cutoffAt: row.cutoffAt, dataSorteio: row.dataSorteio };
      const config = await db.configLoteria.findUnique({ where: { modalidade: row.modalidade } } as never);
      const cutoffAt = new Date(Math.min(row.cutoffAt.getTime(), festivalCutoff(row.dataSorteio, config?.horarioCorteLocal ?? '19:00', row.especial).getTime()));
      if (cutoffAt <= now) continue;
      if (row._count.boloes > 0) { await db.concurso.update({ where, data: { status: 'aberto', cutoffAt } } as never); fixed += 1; continue; }
      const provisional = provisionalContestNumber(row.dataSorteio);
      const taken = row.numeroConcurso !== provisional && (await db.concurso.findUnique({ where: { modalidade_numeroConcurso: { modalidade: row.modalidade, numeroConcurso: provisional } } } as never));
      await db.$transaction(async (tx) => {
        await tx.concurso.update({ where: { ...where, boloes: { none: {} } }, data: { status: 'aberto', cutoffAt, valorEstimadoPremio: null, acumulado: false, fonteSincronizacao: 'manual', ...(taken ? {} : { numeroConcurso: provisional, numeroDefinido: false }) } });
      });
      fixed += 1;
    }
    return fixed;
  } catch { return 0; }
}
