'use client';
import {useEffect,useState} from 'react';
import {useCanOpen} from './staff-gate';
import Link from 'next/link';
import {fetchAdmin,money} from './admin-views/shared';
import styles from './live-sales.module.css';

type Day={dia:string;venda:number;entrada:number;divida:number;qtd:number};
type Sale={id:string;cota:string;horario:string;tipo:string;venda:number;entrada:number;qtd:number};
type Flow={recebiveisVisiveis?:boolean;atualizadoEm:string;dias:Day[];movimentos:Sale[]};
const dayLabel=(date:string)=>date.slice(5).split('-').reverse().join('/');
const hour=(date:string)=>new Date(date).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo'});
const total=(rows:Day[],key:'venda'|'entrada'|'divida')=>rows.reduce((sum,d)=>sum+Math.round(d[key]*100),0)/100;
export function LiveSales({period}:{period:string}){
  const canOpen=useCanOpen();
  const [data,setData]=useState<Flow|null>(null),[error,setError]=useState(false);
  const [selected,select]=useState('');
  useEffect(()=>{
    let active=true,running=false;
    const abort=new AbortController();
    async function refresh(){
      if(!active||document.hidden||running)return;
      running=true;
      try{
        const next=await fetchAdmin('/api/v1/admin/dashboard/fluxo?periodo='+encodeURIComponent(period),{cache:'no-store',signal:abort.signal});
        if(!Array.isArray(next?.dias)||!Array.isArray(next?.movimentos))throw new Error();
        if(active){setData(next);setError(false);}
      }catch{if(active)setError(true);}
      finally{running=false;}
    }
    void refresh();
    const id=window.setInterval(refresh,4000);
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('online',refresh);
    return ()=>{active=false;abort.abort();window.clearInterval(id);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('online',refresh)};
  },[period]);
  const days=data?.dias??[], latest=data?.movimentos??[];
  const detail=canOpen('ver-recebiveis')&&data?.recebiveisVisiveis!==false;
  const bars=(d:Day)=>detail?[d.venda,d.entrada,d.divida]:[d.venda];
  const peak=Math.max(1,...days.flatMap(bars));
  const day=days.find(d=>d.dia===selected)??days.at(-1);
  return <section className={styles.shell} aria-label="Movimentação financeira">
    <header><strong>Movimentação do período</strong><span className={error?styles.warn:styles.live}>
      {error?'Conexão interrompida · tentando novamente':data?'Atualização automática · 4 s':'Consultando…'}
      {data&&' · '+hour(data.atualizadoEm)+' BRT'}</span></header>
    {data&&<>
      <div className={styles.stats}>
        <div><small>Caixa de vendas · créditos</small><b>{money(total(days,'venda'))}</b><span>{days.reduce((n,d)=>n+d.qtd,0)} cotas vendidas</span></div>
        {detail&&<><div><small>Entradas registradas</small><b>{money(total(days,'entrada'))}</b><span>Pagamentos externos e quitações</span></div>
        <div><small>A receber dessas vendas</small><b>{money(total(days,'divida'))}</b><span>Dívidas em aberto na carteira</span></div></>}
      </div>
      <div className={styles.cols}>
        <div>
          <h3>Fluxo por dia</h3>
          <div className={styles.legend}><span>Vendas</span>{detail&&<><span>Entradas</span><span>A receber</span></>}</div>
          {day?<><div className={styles.chart}>
            {days.map(d=><button type="button" key={d.dia} onClick={()=>select(d.dia)} onFocus={()=>select(d.dia)} aria-pressed={day.dia===d.dia}
              aria-label={dayLabel(d.dia)+' · Vendas '+money(d.venda)+(detail?' · Entradas '+money(d.entrada)+' · A receber '+money(d.divida):'')}>
              {bars(d).map((v,i)=><i key={i} style={{height:v?Math.max(2,100*v/peak)+'%':'0'}}/>)}
            </button>)}
          </div><div className={styles.dates}><span>{dayLabel(days[0]!.dia)}</span><span>{dayLabel(days.at(-1)!.dia)}</span></div>
          <p><b>{dayLabel(day.dia)}</b> · {money(day.venda)} vendidos{detail&&<> · {money(day.entrada)} recebidos · {money(day.divida)} em aberto</>}</p></>:<p>Sem movimento no período.</p>}
          <small>Selecione uma barra para conferir o dia. {detail?'A venda é creditada no ato. A quitação registra somente a entrada de dinheiro.':'Total das vendas confirmadas. O saldo bancário é apurado separadamente.'}</small>
        </div>
        <div><h3>Últimos movimentos</h3>
          <div id="fluxo" className={styles.feed}>{latest.map(m=><Link key={m.id} href={canOpen('cotas')?'/admin?view=cotas&busca='+encodeURIComponent(m.cota):'#fluxo'}>
            <span><strong>{m.tipo}{m.qtd>0?' · '+m.qtd+' cota(s)':''}</strong><small>{m.horario} · {m.cota.slice(0,8)}</small></span>
            <b>{money(m.venda||m.entrada)} ›</b></Link>)}{!latest.length&&<p>Nenhum movimento no período.</p>}</div>
          {canOpen('relatorios')&&<Link href="/admin?view=relatorios">Ver relatórios e baixar PDFs →</Link>}
        </div>
      </div>
    </>}
  </section>;
}
