'use client';
import { inPreview, previewNotice } from '../lib/panel-preview';

import { paymentNotice,unallocated } from '../lib/boleto-state';
import { PixQr } from './pix-qr';
import { useCallback, useEffect, useState } from 'react';
import { money } from '../lib/domain';

export type PaymentView = {
  status: string; statusCota?:string; prazoReservaEm?:string|null; metodo?: string; qrCodePix?: string | null; qrCodeUrl?: string | null; linhaDigitavel?: string | null; boletoUrl?: string | null; checkoutUrl?: string | null;
  vencimentoEm?: string | null; valorBruto?: string;
};

const dueFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setCopied(true); window.setTimeout(() => setCopied(false), 2500); } catch { setCopied(false); }
  }
  return <div className="pix-box"><small>{label}</small><code style={{ wordBreak: 'break-all' }}>{value}</code><button type="button" className="button button-secondary" onClick={() => void copy()}>{copied ? 'Copiado!' : 'Copiar código'}</button></div>;
}

/** Mostra Pix e/ou boleto da cobrança e acompanha a confirmação automaticamente. */
export function PaymentInstructions({ shareId, payment, onPaid }: { shareId: string; payment: PaymentView; onPaid?: () => void }) {
  const [current, setCurrent] = useState<PaymentView>(payment);
  useEffect(() => setCurrent(payment), [payment]);

  const refresh = useCallback(async () => {
    if(inPreview()){previewNotice();return;}
    try {
      const response = await fetch(`/api/v1/cotas/${shareId}/pagamento`, { credentials: 'include' });
      if (!response.ok) return;
      const next = await response.json() as PaymentView;
      setCurrent((previous) => ({ ...previous, ...next }));
      if (next.status === 'confirmado'&&!unallocated(next)) onPaid?.();
    } catch { /* tenta novamente no próximo ciclo */ }
  }, [shareId, onPaid]);

  useEffect(() => {
    if (inPreview() || current.status !== 'pendente') return;
    const timer = window.setInterval(() => void refresh(), 6000);
    return () => window.clearInterval(timer);
  }, [current.status, refresh]);

  const [,tick]=useState(0);
  useEffect(()=>{
    if(current.status!=='pendente')return;
    const end=Math.min(...[current.prazoReservaEm,current.vencimentoEm].filter(Boolean).map(d=>Date.parse(String(d))));
    if(!Number.isFinite(end)||end<Date.now()-1000)return;
    const timer=window.setTimeout(()=>tick(v=>v+1),Math.min(2147483647,Math.max(0,end-Date.now()+10)));
    return ()=>window.clearTimeout(timer);
  },[current.status,current.prazoReservaEm,current.vencimentoEm]);
  if(unallocated(current))return <p role="alert">Pagamento recebido. Cota ainda sem confirmação. Não pague novamente. Consulte a equipe.</p>;
  if (current.status === 'confirmado') return <div className="form-message form-success" role="status"><strong>Pagamento confirmado!</strong> Sua cota está garantida.</div>;
  if (current.status === 'falhou' || current.status === 'estornado') return <div className="form-message form-error" role="alert">Esta cobrança foi encerrada. Se já pagou, fale com a equipe antes de reservar novamente.</div>;
  const notice=paymentNotice(current,Date.now());
  if(notice)return <div className="form-message" role="status"><strong>{notice}</strong><p>Se já pagou, aguarde a confirmação. Não repita o pagamento.</p><button type="button" className="button button-secondary" onClick={()=>void refresh()}>Consultar situação</button></div>;
  const isBoleto = current.metodo === 'boleto';
  const isCard = current.metodo === 'cartao';
  return <div className="payment-instructions" style={{ display: 'grid', gap: 12 }}>
    {current.prazoReservaEm&&<p>Limite da reserva · {dueFormat.format(new Date(current.prazoReservaEm))} (Brasília)</p>}
    {current.vencimentoEm && (!current.prazoReservaEm||isBoleto) && <p className="muted">{isBoleto ? 'Boleto' : isCard ? 'Pagamento no cartão' : 'Pix'} válido até <strong>{dueFormat.format(new Date(current.vencimentoEm))}</strong>{current.valorBruto ? <> · valor <strong>{money(current.valorBruto)}</strong></> : null}</p>}
    {current.qrCodePix && !isCard && <div style={{ justifySelf: 'center' }}><PixQr payload={current.qrCodePix} size={220} /></div>}
    {current.qrCodePix && <CopyField label="Pix copia e cola" value={current.qrCodePix} />}
    {isBoleto && current.linhaDigitavel && <CopyField label="Linha digitável do boleto" value={current.linhaDigitavel} />}
    {isCard && current.checkoutUrl && <a className="button button-primary" href={current.checkoutUrl}>Pagar no cartão (página segura)</a>}
    {isBoleto && current.boletoUrl && <a className="button button-secondary" href={current.boletoUrl} target="_blank" rel="noreferrer">Abrir boleto (PDF)</a>}
    <p className="muted" role="status">Aguardando pagamento… esta tela atualiza sozinha. {isCard ? 'Você paga na página segura do Mercado Pago e volta para o site; o número do cartão não passa pelo Bolão Livre. ' : ''}{isBoleto ? 'Boletos podem levar até 3 dias úteis para compensar; pagando pelo Pix do boleto a confirmação é imediata.' : ''}</p>
  </div>;
}
