import type { PrismaService } from '../common/prisma.service';

type Charge = {
  id: string; cotaId: string; metodo: string; status: string; criadoEm: Date;
  pspTransactionId: string | null; vencimentoEm: Date | null;
  cota: { status: string; expiraReservaEm: Date | null };
};

// Informações operacionais, sem alterar o status financeiro nem expor o log bruto.
export async function boletoReview(db: PrismaService, charges: Charge[], now = new Date()) {
  const slips = charges.filter(p => p.metodo === 'boleto');
  const candidates = slips.filter(p => p.cota.status === 'cancelada' || p.status === 'falhou');
  const expired = new Map<string, Date>();
  for (let offset = 0; offset < candidates.length; offset += 500) {
    const ids = candidates.slice(offset, offset + 500).map(p => p.cotaId);
    const events = await db.auditoriaEvento.findMany({
      where: { entidade: 'cota', entidadeId: { in: ids }, evento: 'cota.reservada.expirada' },
      select: { entidadeId: true, criadoEm: true }, orderBy: { criadoEm: 'asc' },
    });
    for (const e of events) expired.set(e.entidadeId, e.criadoEm);
  }
  return new Map(slips.map(p => {
    const event = expired.get(p.cotaId);
    const expiradaEm = event && event >= p.criadoEm ? event : null;
    let situacaoBoleto = 'Conferir cobrança';
    if (p.status === 'estornado') situacaoBoleto = 'Estornado';
    else if (p.status === 'confirmado') situacaoBoleto = ['paga','registrada','apurada','premiada'].includes(p.cota.status)
      ? 'Pagamento confirmado' : 'Confirmado · conferir cota';
    else if (expiradaEm) situacaoBoleto = 'Reserva expirada';
    else if (p.status === 'falhou') situacaoBoleto = p.pspTransactionId ? 'Falha a conferir' : 'Sem ID do provedor';
    else if (p.cota.status !== 'reservada') situacaoBoleto = 'Conferir situação da cota';
    else if (!p.pspTransactionId) situacaoBoleto = 'Sem ID do provedor';
    else if (p.vencimentoEm && p.vencimentoEm < now) situacaoBoleto = 'Vencido · conferir baixa';
    else if (p.cota.expiraReservaEm && p.cota.expiraReservaEm < now) situacaoBoleto = 'Prazo da reserva encerrado';
    else if (p.vencimentoEm) situacaoBoleto = p.vencimentoEm.getTime() - now.getTime() <= 86400000
      ? 'Vence em até 24 h' : 'Aguardando pagamento';
    return [p.id, { situacaoBoleto, expiradaEm }] as const;
  }));
}
