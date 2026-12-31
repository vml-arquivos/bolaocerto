'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { poolCode } from '../../lib/pool-code';
import { fetchAdmin, money } from './shared';
import css from './financial-review.module.css';

type Finding = {
  id:string; bolao:string; flags:string[]; status:string; pagamento:string;
  pago:number|null; bruto:number|null; taxa:number|null; bilhete:number|null; comissao:number|null;
};
type Review = {at:string; next:string|null; checked:number; items:Finding[]};
const amount = (value:number|null) => value===null?'—':money(value/100);

export function FinancialReview({period}:{period:string}) {
  const [report,setReport] = useState<Review|null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  const [filter,setFilter] = useState('');
  const [limit,setLimit] = useState(10);
  const request = useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  async function check(previous?:Review) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(false);
    if (!previous) {setReport(null);setFilter('');setLimit(10);}
    try {
      const q = new URLSearchParams({periodo:period});
      if (previous?.next) {q.set('apos',previous.next);q.set('ate',previous.at);}
      const page:Review = await fetchAdmin('/api/v1/admin/pendencias/auditoria-financeira?'+q,{
        cache:'no-store',signal:controller.signal,
      });
      if (!Array.isArray(page.items) || !Number.isInteger(page.checked) || !page.at) throw new Error();
      if (!controller.signal.aborted) setReport(previous ? {
        ...page, checked:previous.checked+page.checked,items:[...previous.items,...page.items],
      } : page);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      request.current=null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const flags = [...new Set(report?.items.flatMap(item=>item.flags) ?? [])];
  const found = report?.items.filter(item=>!filter||item.flags.includes(filter)) ?? [];
  return <details className={css.panel}>
    <summary>Auditoria financeira</summary>
    <p>Cotas criadas ou pagamentos confirmados no período selecionado. Exclui testes. Somente leitura.</p>
    <div className={css.actions}>
      <button type="button" disabled={busy} className="admin-button" onClick={()=>void check()}>
        {busy?'Conferindo…':report?'Reiniciar auditoria':'Conferir período'}
      </button>
      {report?.next && <button type="button" disabled={busy} className="admin-button admin-button-primary"
        onClick={()=>void check(report)}>Conferir próximo lote</button>}
    </div>
    {error && <p role="alert">Consulta incompleta. Reinicie a auditoria.</p>}
    {report && <>
      <p role="status"><strong>{report.next?'Parcial · ':''}{report.checked} registros conferidos · {report.items.length} para revisar</strong>
        <br/>Até {new Date(report.at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})} (Brasília)</p>
      {report.next && <p>Há mais registros no período. Continue para concluir.</p>}
      {flags.length>1 && <select aria-label="Filtrar divergências" value={filter} onChange={e=>{setFilter(e.target.value);setLimit(10)}}>
        <option value="">Todas as divergências</option>
        {flags.map(flag=><option key={flag}>{flag}</option>)}
      </select>}
      {found.slice(0,limit).map(item=><article key={item.id}>
        <strong>{poolCode(item.bolao)} · Cota {item.id.slice(0,8)}</strong>
        <ul>{item.flags.map(flag=><li key={flag}>{flag}</li>)}</ul>
        <p>Cota {item.status} · {amount(item.pago)}<br/>Pagamento {item.pagamento} · {amount(item.bruto)}</p>
        {item.bruto!==null && <p>Bilhete {amount(item.bilhete)} · Taxa {amount(item.taxa)} · Comissão {amount(item.comissao)}</p>}
        <Link prefetch={false} className="admin-button" href={'/admin?view=controle&bolao='+item.bolao+'&cota='+item.id}>Localizar cota</Link>
      </article>)}
      {found.length>limit && <button className="admin-button" type="button" onClick={()=>setLimit(limit+10)}>Mostrar mais ({found.length-limit})</button>}
    </>}
  </details>;
}
