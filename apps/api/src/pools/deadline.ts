import { capFestivalSales,boundedCutoff,dateOnlyDraw } from '@bolaocerto/shared-types';

type Schedule = {
  dataSorteio?:Date;
  cutoffAt:Date;
  fonteSincronizacao?:string|null;
  especial?:string|null;
};
type Window = {vendaInicioEm?:Date|null; vendaFimEm?:Date|null};
export function contestCutoff(c:Schedule):Date {
  if(!c.dataSorteio)return c.cutoffAt;
  const civilDate=dateOnlyDraw(c.dataSorteio)&&!c.especial&&['caixa','fallback'].includes(c.fonteSincronizacao??'');
  const operational = capFestivalSales(c.especial, c.dataSorteio, c.cutoffAt);
  return boundedCutoff(c.dataSorteio, operational, civilDate);
}
export function saleDeadline(pool:Window,contest:Schedule){
  const end=contestCutoff(contest);
  return pool.vendaFimEm && pool.vendaFimEm<end?pool.vendaFimEm:end;
}
export function insideSale(pool:Window&{concurso:Schedule},now=new Date()){
  return (!pool.vendaInicioEm||pool.vendaInicioEm<=now)&&now<saleDeadline(pool,pool.concurso);
}

/** A cobrança bancária pode continuar existindo depois do limite da reserva. */
export function paymentLimit(share:{
  status:string;expiraReservaEm?:Date|null;
  bolao:Window & {status:string;concurso:Schedule & {status:string;resultado?:unknown}};
},due?:Date|null,now=new Date()){
  const pool=share.bolao;
  const available=share.status==='reservada'&&pool.status==='aberto'&&pool.concurso.status==='aberto'
    && !pool.concurso.resultado&&insideSale(pool,now);
  const end=Math.min(share.expiraReservaEm?.getTime()??Infinity,due?.getTime()??Infinity,
    saleDeadline(pool,pool.concurso).getTime());
  return new Date(available?end:Math.min(now.getTime(),end));
}
