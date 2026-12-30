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

type CheckoutState = Parameters<typeof boletoState>[0] & { prazoReservaEm?:string|null };
export function unallocated(p:CheckoutState){
  return p.status==='confirmado'&&!!p.statusCota&&!['paga','registrada','apurada','premiada'].includes(p.statusCota);
}
export function paymentNotice(p:CheckoutState,now:number){
  if(p.status!=='pendente')return null;
  const boleto=boletoState(p,now);
  if(p.statusCota&&p.statusCota!=='reservada')return 'Reserva indisponível';
  if(p.vencimentoEm&&Date.parse(p.vencimentoEm)<=now)return boleto??'Prazo de pagamento encerrado';
  if(p.prazoReservaEm&&Date.parse(p.prazoReservaEm)<=now)return 'Prazo da reserva encerrado';
  return boleto;
}
