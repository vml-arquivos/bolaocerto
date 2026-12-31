'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {api,dateTime} from './admin-ui';
import {useCanOpen,useStaffId,useIsSuperAdmin} from './staff-gate';
import {poolCode} from '../lib/pool-code';
import {answerQuestion} from '../lib/ops-assistant';
import {destination,shortlist,taskKey,type Task} from '../lib/desk';
import css from './desk.module.css';

const labels:Record<string,string>={jogos:'Simular jogos',financeiro:'Ver movimentação',cotas:'Gerir contas',carteira:'Ver carteiras',relatorios:'Abrir relatórios'};
export function Desk({tasks,tips,ready,warning}:{tasks:Task[];tips:Record<string,string>;ready:boolean;warning:string}){
  const staff=useStaffId(),can=useCanOpen(),owner=useIsSuperAdmin();
  const [now,tick]=useState(0),[delays,update]=useState<Record<string,number>>({});
  const [input,type]=useState(''),[question,ask]=useState('');
  const [selected,select]=useState(''),[remote,explain]=useState(''),[busy,setBusy]=useState(false);
  const [storageIssue,warn]=useState(false);
  const key=staff?'bl:lembretes:v1:'+staff:'';
  useEffect(()=>{
    function sync(){
      tick(Date.now());
      if(key)try{const value=JSON.parse(localStorage.getItem(key)||'{}');if(value&&typeof value==='object')update(value);}catch{warn(true);}
    }
    sync();
    const timer=setInterval(()=>tick(Date.now()),15000);
    window.addEventListener('storage',sync);
    return ()=>{clearInterval(timer);window.removeEventListener('storage',sync)};
  },[key]);
  const active=shortlist(tasks,now,delays);
  const urgent=active.filter(t=>t.priority===0).length;
  const postponed=shortlist(tasks,now).filter(t=>t.priority>0&&Number(delays[taskKey(t)])>now);
  const due=active.filter(t=>delays[taskKey(t)]&&Number(delays[taskKey(t)])<=now);
  const nav=destination(question);
  const answer=question&&!nav?answerQuestion(tasks,question):null;
  const list=question?answer?.found??[]:active;
  const task=list.find(t=>taskKey(t)===selected)??list[0];
  function delay(t:Task,m:number){
    const next=Object.fromEntries(Object.entries(delays).filter(([id])=>tasks.some(j=>taskKey(j)===id)));
    if(m)next[taskKey(t)]=Date.now()+60000*m;else delete next[taskKey(t)];
    update(next);select('');ask('');type('');tick(Date.now());
    if(key)try{localStorage.setItem(key,JSON.stringify(next));}catch{warn(true);}
  }
  const current=task?taskKey(task):'';
  const [hintFor,setHintFor]=useState('');
  async function suggest(t:Task){
    setBusy(true);setHintFor(taskKey(t));explain('');
    try{
      const response=await api('/api/v1/admin/pendencias/orientar',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({assunto:t.key,prioridade:t.priority})});
      explain(response.orientacao);
    }catch{explain('Atendimento indisponível. Use a orientação local acima.');}
    finally{setBusy(false);}
  }
  return <details className={css.box}>
    <summary>Assistente BL <span>{ready?urgent+(urgent===1?' urgente · ':' urgentes · ')+due.length+' lembretes agora':'Conferir situação'} · Consultar</span></summary>
    <div className={css.content}>
      {warning&&<p role="status">{warning}</p>}
      <form className={css.bar} onSubmit={e=>{e.preventDefault();ask(input.trim());select('')}}>
        <input aria-label="Consultar assistente" maxLength={120} value={input} onChange={e=>type(e.target.value)} placeholder="Ex. O que é urgente no concurso 3100?"/>
        <button className="admin-button admin-button-primary">Consultar</button>
      </form>
      <div className={css.bar}>{['Prioridades','Minhas pendências','Sem registro','Notas fiscais','Simular jogos','Recibos'].map(s=>
        <button type="button" key={s} onClick={()=>{const q=s==='Prioridades'?'':s;ask(q);type(q);select('')}}>{s}</button>)}</div>
      {nav?(nav==='restrito'?<p>A consulta não executa operações nem prevê resultados. Use a tela responsável para revisar qualquer alteração.</p>:
        can(nav)?<Link href={'/admin?view='+nav+(nav==='jogos'?'&aba=banco':'')}>{labels[nav]} →</Link>:<p>Essa área exige outra permissão.</p>):
        !ready?<p>Aguardando dados de pendências atualizados.</p>:!task?<p>{question&&!answer?'Pergunte por urgências, registro, comprovante, nota fiscal ou número do concurso.':'Nenhuma tarefa nesse filtro.'}</p>:
        <section>
          <label>Escolher tarefa ({list.length})<select value={current} onChange={e=>select(e.target.value)}>
            {list.map(t=><option key={taskKey(t)} value={taskKey(t)}>{t.priority===0?'Urgente · ':''}{poolCode(t.p.id)} · #{t.p.concurso} · {t.label}</option>)}
          </select></label>
          <strong>{task.p.minha?'Sua tarefa · ':''}{task.label} · {poolCode(task.p.id)}</strong>
          <p>{tips[task.key]} {task.p.corte&&'Limite informado em '+dateTime(task.p.corte)+' (Brasília).'}</p>
          <div className={css.bar}>
            {can('controle')&&['relatorios','financeiro','notas-fiscais','comissoes'].some(k=>can(k))&&<Link href={'/admin?view=controle&bolao='+task.p.id+'&foco='+task.key}>Ver ficha</Link>}
            {can('cotas')&&<Link href={'/admin?view=cotas&busca='+poolCode(task.p.id)}>Ver cotas</Link>}
            <Link href="/admin?view=pendencias">Todas as pendências</Link>
            {owner&&<button type="button" disabled={busy} onClick={()=>void suggest(task)}>{busy?'Consultando…':'Orientação da IA'}</button>}
          </div>
          {hintFor===current&&remote&&<p role="status">{remote}</p>}
          {task.priority>0&&<div className={css.bar}>
            {due.some(t=>taskKey(t)===current)&&<button type="button" onClick={()=>delay(task,0)}>Lembrete visto</button>}
            {[15,60].map(m=><button key={m} type="button" onClick={()=>delay(task,m)}>Lembrar em {m} min</button>)}
          </div>}
        </section>}
      {!!due.length&&<div role="status" className={css.bar}>{due.map(t=><button type="button" key={taskKey(t)} onClick={()=>{select(taskKey(t));ask('');type('')}}>Agora · {t.label} · #{t.p.concurso}</button>)}</div>}
      {postponed.map(t=><button key={taskKey(t)} type="button" onClick={()=>delay(t,0)}>Antecipar · {t.label} · #{t.p.concurso} · {dateTime(new Date(delays[taskKey(t)]!).toISOString())}</button>)}
      <small>{storageIssue?'Armazenamento indisponível. ':''}Lembretes neste navegador. Urgências ficam visíveis. As perguntas são processadas aqui. A orientação externa recebe somente assunto e prioridade.</small>
    </div>
  </details>;
}
