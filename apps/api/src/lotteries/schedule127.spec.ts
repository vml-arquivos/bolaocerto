import {parseCaixaDate, importedCutoff,syncSchedule,validContestPair} from '@bolaocerto/shared-types';
import {contestCutoff,insideSale,paymentLimit,saleDeadline} from '../pools/deadline';
import {parseSalesRules} from '../pools/sales-rules';
const date=(s:string)=>parseCaixaDate(s)!;
const civil=date('01/01/2027');
const morning=date('01/01/2027 10:00');
const cutoff=date('01/01/2027 09:00');
const c={status:'aberto',dataSorteio:morning,cutoffAt:cutoff,especial:null,fonteSincronizacao:'caixa'};
const pool={status:'aberto',concurso:c,vendaInicioEm:date('31/12/2026 16:00'),vendaFimEm:date('01/01/2027 08:30')};
it('preserva hora confirmada e limite anterior se a fonte enviar apenas a data',()=>{
 expect(syncSchedule(c,civil,importedCutoff(civil,'19:00'))).toEqual({});
 expect(syncSchedule({...c,fonteSincronizacao:'projetado'},civil,importedCutoff(civil,'19:00')).dataSorteio).toEqual(civil);
});
it('não reaproveita horário de outro dia',()=>{
 const day=date('02/01/2027');
 expect(syncSchedule(c,day,importedCutoff(day,'19:00')).dataSorteio).toEqual(day);
});
it('não estende o corte local e evita prazo posterior ao sorteio',()=>{
 expect(importedCutoff(morning,'19:00')).toEqual(cutoff);
 expect(importedCutoff(morning,'10:00')).toEqual(cutoff);
 expect(importedCutoff(morning,'07:00')).toEqual(date('01/01/2027 07:00'));
 expect(contestCutoff({...c,cutoffAt:morning})).toEqual(cutoff);
});
it('respeita a data civil da CAIXA sem confundir 00:00 com início do sorteio',()=>{
 const evening=date('01/01/2027 19:00');
 expect(contestCutoff({...c,dataSorteio:civil,cutoffAt:evening})).toEqual(evening);
 expect(contestCutoff({...c,dataSorteio:civil,cutoffAt:date('02/01/2027 01:00')})).toEqual(civil);
});
it('não importa sequência invertida, repetida ou fora de ordem',()=>{
 expect(validContestPair(10,11,civil,date('02/01/2027'))).toBe(true);
 expect(validContestPair(10,10,civil,morning)).toBe(false);
 expect(validContestPair(10,9,civil,date('02/01/2027'))).toBe(false);
 expect(validContestPair(10,11,morning,civil)).toBe(false);
 expect(validContestPair(10,11,civil,morning)).toBe(false);
});
it('aceita início inclusivo e encerra exatamente no primeiro limite',()=>{
 expect(saleDeadline(pool,c)).toEqual(pool.vendaFimEm);
 expect(insideSale(pool,new Date(+pool.vendaInicioEm-1))).toBe(false);
 expect(insideSale(pool,pool.vendaInicioEm)).toBe(true);
 expect(insideSale(pool,new Date(+pool.vendaFimEm-1))).toBe(true);
 expect(insideSale(pool,pool.vendaFimEm)).toBe(false);
 expect(insideSale({...pool,vendaFimEm:morning},cutoff)).toBe(false);
});
it('separa o prazo bancário da reserva e bloqueia resultado antecipado',()=>{
 const now=date('01/01/2027 08:00');
 const share={status:'reservada',bolao:pool,expiraReservaEm:date('01/01/2027 08:15')};
 expect(paymentLimit(share,morning,now)).toEqual(share.expiraReservaEm);
 expect(paymentLimit(share,date('01/01/2027 08:05'),now)).toEqual(date('01/01/2027 08:05'));
 expect(paymentLimit({...share,bolao:{...pool,concurso:{...c,resultado:{}}}},morning,now)).toEqual(now);
});
it('rejeita datas impossíveis e janela sem tempo útil e interpreta o horário local em Brasília',()=>{
 const ctx={cutoffAt:cutoff,totalCotas:12};
 expect(()=>parseSalesRules({vendaInicioEm:'2026-02-30T12:00'},ctx)).toThrow();
 expect(()=>parseSalesRules({vendaInicioEm:'2027-01-01T09:00'},ctx)).toThrow();
 expect(parseSalesRules({vendaInicioEm:'2027-01-01T08:00'},ctx).vendaInicioEm?.toISOString()).toBe('2027-01-01T11:00:00.000Z');
});
