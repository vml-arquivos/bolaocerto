/**
 * Avisos e e-mails que ficaram parados enquanto a Brevo bloqueava o servidor novo (de 07/12 a 17/12/2026).
 * O sistema tenta cada envio 10 vezes e desiste. Aqui eles voltam para a fila uma vez por início do sistema;
 * o que já foi enviado nunca é mexido. Só vale para essa janela, então não repete para sempre.
 */
import type { PrismaClient } from '@prisma/client';

const INICIO = new Date('2026-12-07T00:00:00.000-03:00');
const FIM = new Date('2026-12-17T12:00:00.000-03:00');

export async function reenviarAvisosParados(prisma: PrismaClient, log: (msg: string) => void, agora = new Date()) {
  const where = { enviadoEm: null, tentativas: { gte: 10 }, criadoEm: { gte: INICIO, lte: FIM } };
  // O envio só olha os avisos dos últimos 7 dias: os mais antigos voltam com a data de agora para não ficarem de fora.
  const antigos = await prisma.notificacao.updateMany({ where: { ...where, criadoEm: { gte: INICIO, lte: new Date(agora.getTime() - 6 * 86_400_000) } }, data: { tentativas: 0, proximaTentativaEm: agora, ultimoErro: null, criadoEm: agora } });
  const recentes = await prisma.notificacao.updateMany({ where, data: { tentativas: 0, proximaTentativaEm: agora, ultimoErro: null } });
  const total = antigos.count + recentes.count;
  if (total) log(`Avisos parados de volta para envio: ${total}`);
  return total;
}
