import test from 'node:test';
import assert from 'node:assert/strict';
import {boletoState} from '../lib/boleto-state.ts';
const now=Date.parse('2026-12-29T14:00:00Z');
const p={metodo:'boleto',status:'pendente',statusCota:'reservada',vencimentoEm:new Date(now+1000).toISOString()};
test('boleto sem instrumento utilizável permite consultar sem orientar a pagar',()=>{
  assert.equal(boletoState(p,now),'Aguardando os dados do boleto');
  for(const key of ['boletoUrl','linhaDigitavel','qrCodePix'])assert.equal(boletoState({...p,[key]:'x'},now),null);
});
test('prazo encerrado e reserva cancelada suspendem instruções sem concluir a cobrança',()=>{
  assert.equal(boletoState({...p,boletoUrl:'x'},now+1000),'Prazo do boleto encerrado');
  assert.equal(boletoState({...p,statusCota:'cancelada'},now),'Reserva indisponível');
});
test('boleto já liquidado, Pix e cartão preservam os fluxos originais',()=>{
  for(const status of ['confirmado','estornado','falhou'])assert.equal(boletoState({...p,status},now),null);
  for(const metodo of ['cartao','pix','pix_automatico'])assert.equal(boletoState({...p,metodo},now),null);
});
