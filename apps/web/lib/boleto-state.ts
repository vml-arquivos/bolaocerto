// A expiração do prazo nunca é uma confirmação nem uma baixa.
export function boletoState(p: {
  metodo?: string; status: string; vencimentoEm?: string|null; statusCota?: string;
  boletoUrl?: string|null; linhaDigitavel?: string|null; qrCodePix?: string|null;
}, now: number) {
  if (p.metodo !== 'boleto' || p.status !== 'pendente') return null;
  if (p.statusCota && p.statusCota !== 'reservada') return 'Reserva indisponível';
  if (p.vencimentoEm && Date.parse(p.vencimentoEm) <= now) return 'Prazo do boleto encerrado';
  if (!p.boletoUrl && !p.linhaDigitavel && !p.qrCodePix) return 'Aguardando os dados do boleto';
  return null;
}
