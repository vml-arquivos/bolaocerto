import type { PublicPool } from './domain';

/**
 * Tela principal: bolão de sorteio que já passou não aparece mais.
 * "Vendas encerradas" mostra só o que parou de vender e ainda espera o sorteio.
 * Os já sorteados ficam na página de Resultados.
 */
export function awaitingDraw(pool: PublicPool, now: Date = new Date()): boolean {
  const contest = pool.concurso;
  if (!contest || pool.resultado || pool.transparencia?.apuracao || pool.status === 'apurado' || pool.status === 'cancelado') return false;
  const draw = new Date(contest.dataSorteio).getTime();
  return Number.isFinite(draw) && draw > now.getTime();
}
