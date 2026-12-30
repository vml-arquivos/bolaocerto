import test from 'node:test';
import assert from 'node:assert/strict';
import {paymentNotice,unallocated} from '../lib/boleto-state.ts';
const p={status:'pendente',statusCota:'reservada',prazoReservaEm:'2027-01-01T09:00:00-03:00',vencimentoEm:'2027-01-01T23:59:59-03:00',qrCodePix:'test'};
const limit=Date.parse(p.prazoReservaEm);
for (const metodo of ['pix','boleto','cartao'])test('bloqueia '+metodo+' exatamente no fim da reserva',()=>{
 assert.equal(paymentNotice({...p,metodo},limit-1),null);
 assert.equal(paymentNotice({...p,metodo},limit),'Prazo da reserva encerrado');
 assert.equal(paymentNotice({...p,metodo,statusCota:'cancelada'},limit-1),'Reserva indisponível');
});
test('não dá garantia de cota só pela baixa bancária',()=>{
 for(const statusCota of ['reservada','cancelada','estornada'])assert.equal(unallocated({...p,status:'confirmado',statusCota}),true);
 for(const statusCota of ['paga','registrada','premiada','apurada'])assert.equal(unallocated({...p,status:'confirmado',statusCota}),false);
});
