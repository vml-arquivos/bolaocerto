'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AdminDrawer } from './admin-drawer';
import { api, brl, dateTime, modalityNames, type Rec } from './admin-ui';
import { useIsSuperAdmin } from './staff-gate';
import { ownerCents } from '../lib/owner-amount';
import { poolCode } from '../lib/pool-code';
import style from './owner-operations.module.css';

const root = '/api/v1/admin/carteira/';
const post = (path:string, data:Rec) => api(root+path, {method:'POST', cache:'no-store',
  headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)});
const money = (n:number) => brl(n/100);
const fail = (e:unknown) => e instanceof Error ? e.message : 'Não foi possível concluir. Confira o relatório.';
type Props = {poolId?:string; onClose:()=>void; onChanged:()=>void; reportOnly?:boolean; pendingOnly?:boolean};

export function OwnerOperations(props:Props) {
  const owner = useIsSuperAdmin();
  return owner ? <OwnerPanel {...props}/> : null;
}
function OwnerPanel({poolId,onClose,onChanged,reportOnly,pendingOnly}:Props) {
  const [report,setReport]=useState(!!reportOnly);
  const [self,setSelf]=useState(Boolean(poolId));
  const [email,setEmail]=useState('');
  const [amount,setAmount]=useState(poolId?'1':'');
  const [credit,setCredit]=useState(false);
  const [cap,setCap]=useState(''),[due,setDue]=useState('');
  const [kind,setKind]=useState('bonus');
  const [reason,setReason]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [preview,setPreview]=useState<Rec|null>(null);
  const [done,setDone]=useState<Rec|null>(null);
  const [accepted,setAccepted]=useState(false);
  const [confirmed,setConfirmed]=useState(false);
  const sending=useRef(false);
  const delta=ownerCents(amount)*(kind==='desconto'?-1:1);
  const qty=Number(amount);
  const operation=poolId?(credit?'Registrar venda a prazo':'Conceder cotas'):kind==='desconto'?'Debitar saldo':kind==='reembolso'?'Reembolsar em crédito':'Creditar saldo';
  function reset(){
    setPreview(null);setAccepted(false);setConfirmed(false);setError('');
  }
  async function review(e:FormEvent) {
    e.preventDefault();
    if (busy) return;
    reset();
    if(reason.trim().length<5) return setError('Descreva o motivo com pelo menos cinco caracteres.');
    if (poolId ? !/^\d{1,4}$/.test(amount)||qty<1||qty>1000 : !delta)
      return setError(poolId?'Informe de 1 a 1.000 cotas inteiras.':'Use um valor de R$ 0,01 a R$ 10.000,00 sem separador de milhar.');
    setBusy(true);
    try {
      const data=await post('privado/consultar',{email:self?undefined:email.trim(),bolaoId:poolId});
      if(credit && (!due || !ownerCents(cap) || Math.round(Number(data.bolao.valorCota)*100)*qty>ownerCents(cap)))
        throw new Error('Informe vencimento e limite suficiente para cobrir a venda, até R$ 10.000,00.');
      if(poolId && data.bolao.livres!=null && qty>data.bolao.livres) throw new Error('A quantidade supera as cotas disponíveis.');
      if(!poolId && delta<0 && data.conta.saldoCentavos+delta<0) throw new Error('Saldo insuficiente. Disponível '+money(data.conta.saldoCentavos)+'.');
      setPreview({...data,id:crypto.randomUUID()});
    } catch(e){setError(fail(e));} finally{setBusy(false);}
  }
  async function submit(e:FormEvent) {
    e.preventDefault();
    if(!preview || !confirmed || (poolId&&!accepted) || sending.current) return;
    sending.current=true;setBusy(true);setError('');
    const {conta,bolao,termo}=preview;
    const base={operacaoId:preview.id,usuarioId:conta.id,email:conta.email,motivo:reason.trim(),confirmado:true};
    try {
      const result=poolId
        ? await post(credit?'privado/prazo':'privado/cortesia',{...base,...(credit?{tetoCentavos:ownerCents(cap),vencimento:due,aceitePrazo:accepted}:{}),bolaoId:poolId,quantidade:qty,aceiteTermoConfirmado:accepted,
          termoMandatoHash:termo.hash,limite:bolao.limite,concurso:bolao.concurso,valorCota:bolao.valorCota})
        : await post('ajuste',{...base,tipo:kind,valorCentavos:delta,saldoAnterior:conta.saldoCentavos});
      setDone(result);reset();
    } catch(e){setError(fail(e));setConfirmed(false);} finally{sending.current=false;setBusy(false);}
  }
  function close(){ if(busy)return;onClose();if(done)onChanged(); }
  return <AdminDrawer title={pendingOnly?'Vendas a receber':report?'Relatório privado':poolId?'Cortesia ou venda a prazo':'Ajustar carteira'}
    subtitle={'Superadmin'+(poolId?' · '+poolCode(poolId):'')} onClose={close}>
    <div className={style.box}>
      {!reportOnly && <button type="button" className="admin-button" disabled={busy} onClick={()=>{setReport(!report);reset();}}>
        {report?'Voltar à operação':'Ver relatório privado'}</button>}
      {report ? <Ledger poolId={poolId} pendingOnly={pendingOnly}/> : done ? <section role="status" className={style.summary}>
        <strong>{poolId ? done.quantidade+(credit?' cota(s) a prazo para ':' cota(s) concedida(s) a ')+done.cliente : 'Novo saldo de '+done.cliente+' · '+money(done.saldoCentavos)}</strong>
        {done.cotaId && <span>Cota · {done.cotaId}</span>}<small>Operação · {done.operacaoId}</small>
        <button type="button" className="admin-button" onClick={close}>Concluir</button>
      </section> : !preview ? <form className={style.stack} onSubmit={review}>
        <p>{credit?'A cota participa do sorteio. A dívida impede novas compras até a quitação integral, mesmo após o vencimento.':poolId?'A participação ocupa vagas e entra na apuração. Não gera cobrança, receita ou comissão.':'O ajuste movimenta crédito interno do BL. Não transfere dinheiro para uma conta bancária.'}</p>
        <fieldset disabled={busy} className={style.stack}>
          <legend>Quem recebe o lançamento?</legend>
          <div className="admin-row-actions">{[true,false].map(v=><button key={String(v)} type="button" aria-pressed={self===v}
            className={'admin-button'+(self===v?' admin-button-primary':'')} onClick={()=>setSelf(v)}>{v?'Minha conta':'Outra pessoa'}</button>)}</div>
          {poolId&&<label className="admin-field">Modalidade de lançamento<select value={credit?'prazo':'cortesia'} onChange={e=>setCredit(e.target.value==='prazo')}>
            <option value="cortesia">Cortesia sem cobrança</option><option value="prazo">Venda a prazo</option></select></label>}
          {credit&&<><label className="admin-field">Limite desta venda em reais<input required inputMode="decimal" placeholder="100,00" value={cap} onChange={e=>setCap(e.target.value)}/></label>
            <label className="admin-field">Vencimento (Brasília)<input required type="date" value={due} onChange={e=>setDue(e.target.value)}/></label></>}
          {!self && <label className="admin-field">E-mail da conta<input type="email" required maxLength={180} autoComplete="off" value={email} onChange={e=>setEmail(e.target.value)}/></label>}
          {!poolId && <label className="admin-field">Operação<select value={kind} onChange={e=>setKind(e.target.value)}>
            <option value="bonus">Adicionar crédito</option><option value="desconto">Retirar crédito</option><option value="reembolso">Reembolso em crédito</option></select></label>}
          <label className="admin-field">{poolId?'Quantidade de cotas':'Valor em reais'}<input required inputMode={poolId?'numeric':'decimal'} placeholder={poolId?'2':'50,00'} value={amount} onChange={e=>setAmount(e.target.value)}/></label>
          <label className="admin-field">Motivo privado<textarea required minLength={5} maxLength={160} value={reason} onChange={e=>setReason(e.target.value)}/></label>
          <button className="admin-button admin-button-primary" disabled={busy}>{busy?'Consultando…':'Conferir dados'}</button>
        </fieldset>
      </form> : <form className={style.stack} onSubmit={submit}>
        <section className={style.summary}>
          <strong>{preview.conta.nome} {preview.conta.propria?'· Minha conta':''}</strong><span>{preview.conta.email}</span>
          {poolId ? <>
            <span>{modalityNames[preview.bolao.modalidade]} · Concurso {preview.bolao.concurso} · {poolCode(poolId)}</span>
            <span>Limite · {dateTime(preview.bolao.limite)} (Brasília)</span>
            <span>{preview.bolao.livres??'Sem limite de'} cotas livres · Valor unitário de referência {brl(preview.bolao.valorCota)}</span>
            <strong>{qty} {qty===1?'cota':'cotas'} · {credit?'A receber '+brl(Number(preview.bolao.valorCota)*qty):'Cobrança R$ 0,00'}</strong>
            {credit&&<span>Limite {money(ownerCents(cap))} · Vencimento {due.split('-').reverse().join('/')} · Novas compras bloqueadas até a quitação.</span>}
          </> : <>
            <strong>{operation} · {money(Math.abs(delta))}</strong>
            <span>Saldo atual {money(preview.conta.saldoCentavos)}</span><strong>Após o ajuste {money(preview.conta.saldoCentavos+delta)}</strong>
          </>}
          <span>Motivo · {reason}</span>
        </section>
        {poolId&&<><details><summary>Termo de participação · {preview.termo.versao}</summary><div className={style.terms}>{preview.termo.texto}</div></details>
          <label className={style.check}><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/>
            {preview.conta.propria?'Li e aceito o termo de participação.':'Confirmo que o titular aceitou esta versão do termo e autorizou a participação.'}{credit?' Confirmo também o aceite do valor a prazo, vencimento e bloqueio de compras pelo titular.':''}</label></>}
        <label className={style.check}><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Conferi a conta e os dados. Confirmo o lançamento.</label>
        <div className="admin-row-actions"><button type="button" disabled={busy} className="admin-button" onClick={reset}>Editar</button>
          <button disabled={busy||!confirmed||Boolean(poolId&&!accepted)} className="admin-button admin-button-primary">{busy?'Registrando…':operation}</button></div>
      </form>}
      {!report&&error&&<p role="alert" className="admin-toast admin-toast-error">{error}</p>}
    </div>
  </AdminDrawer>;
}

function Ledger({poolId,pendingOnly}:{poolId?:string;pendingOnly?:boolean}) {
  const [message,setMessage]=useState('');
  const [items,setItems]=useState<Rec[]>([]);
  const [email,setEmail]=useState(''),[type,setType]=useState(pendingOnly?'pendente':'');
  const [cursor,setCursor]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const seq=useRef(0);
  async function load(next='') {
    const id=++seq.current;
    setBusy(true);setError('');
    const q=new URLSearchParams();
    if(poolId) q.set('bolaoId',poolId);
    if(email.trim()) q.set('email',email.trim().toLowerCase());
    if(type) q.set('tipo',type);
    if(next) q.set('cursor',next);
    try {
      const data=await api(root+'privado/relatorio?'+q.toString(),{cache:'no-store'});
      if(id===seq.current){setItems(old=>next?[...old,...data.items]:data.items);setCursor(data.cursor??'');}
    } catch(e){if(id===seq.current)setError(fail(e));} finally{if(id===seq.current)setBusy(false);}
  }
  useEffect(()=>{void load();return ()=>{seq.current++;};},[poolId]);
  function clear(){setMessage("");setItems([]);setCursor('');setError('Use Filtrar para atualizar o relatório.');}
  return <section className={style.stack}>
    {pendingOnly?<p>Confira o recebimento antes de quitar. Os vencimentos mais próximos aparecem primeiro.</p>:<p>Para registrar o recebimento integral, selecione <strong>A receber · quitar</strong> e filtre.</p>}
    <form className={style.stack} onSubmit={e=>{e.preventDefault();void load();}}>
      <label className="admin-field">E-mail do titular<input type="email" disabled={busy} value={email} onChange={e=>{setEmail(e.target.value);clear();}}/></label>
      {!pendingOnly&&<label className="admin-field">Tipo<select value={type} disabled={busy} onChange={e=>{setType(e.target.value);clear();}}>
        <option value="">Todos os lançamentos</option><option value="pendente">A receber · quitar</option><option value="prazo">Vendas a prazo</option><option value="quitacao">Quitações</option><option value="cortesia">Cotas sem pagamento</option><option value="credito">Créditos</option><option value="debito">Débitos</option>
      </select></label>}
      <button className="admin-button" disabled={busy}>{busy?'Consultando…':'Filtrar'}</button>
    </form>
    {message&&<p role="status">{message}</p>}
    {error&&<p role="status">{error}</p>}
    {!busy&&!error&&!items.length&&<p>Não há lançamentos para este filtro.</p>}
    {items.map(row=>{
      const d=row.payloadDepois;
      if(row.evento==='pendente')return <Collect key={row.id} row={row} reload={()=>{setMessage("Quitação registrada para "+d.nome+" · "+money(d.valorCentavos));void load();}}/>;
      const settlement=row.evento==='privado.quitacao';
      const title=settlement?'Quitação '+money(d.valorCentavos):d.dividaCentavos?'Venda a prazo '+money(d.valorCentavos):d.cotaId?d.quantidade+' cota(s) sem pagamento':money(d.valorCentavos);
      return <details className={style.summary} key={row.id}>
        <summary>{dateTime(row.criadoEm)} · {d.nome} · {title}</summary>
        <p>{d.email} · Conta {d.usuarioId}</p>
        {settlement?<p>{d.forma} · Pagamento {d.pagamentoId} · Cota {d.cotaId} · Bolão {d.bolaoId}</p>:d.cotaId?<><p>{poolCode(d.bolaoId)} · {modalityNames[d.modalidade]} #{d.concurso} · Ocupação {d.ocupadasAntes} → {d.ocupadasDepois}</p>
          <p>Referência por cota {brl(d.valorCota)} · {d.dividaCentavos?d.quantidade+" cota(s) · Teto "+money(d.tetoCentavos)+" · Vencimento "+dateTime(d.vencimento)+" · Pagamento "+d.pagamentoId:"Cobrança R$ 0,00"} · Limite {dateTime(d.limite)}</p>
          <p>Bolão {d.bolaoId} · Cota {d.cotaId}</p><p>Termo {d.versaoTermo} · {d.aceiteProprio?'Aceite próprio':'Aceite atestado pelo operador'}</p></>
        :<><p>{d.tipo} · Saldo {money(d.saldoAnterior)} → {money(d.saldoAtual)}</p><p>Movimento {d.movimentoId}</p></>}
        <p>Motivo · {d.motivo}</p><p>Responsável · {d.autor} · {d.autorEmail}</p><small>Operação {row.id}</small>
      </details>;
    })}
    {cursor&&<button type="button" disabled={busy} className="admin-button" onClick={()=>void load(cursor)}>Carregar mais</button>}
  </section>;
}

function Collect({row,reload}:{row:Rec;reload:()=>void}) {
  const d=row.payloadDepois;
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [id]=useState(()=>crypto.randomUUID());
  async function receive(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    const form=new FormData(e.currentTarget);
    setBusy(true);setError('');
    try {
      await post('privado/quitar',{operacaoId:id,usuarioId:d.usuarioId,email:d.email,cotaId:d.cotaId,
        valorCentavos:d.valorCentavos,forma:form.get('forma'),motivo:form.get('motivo'),confirmado:true});
      reload();
    } catch(e){setError(fail(e));setBusy(false);}
  }
  return <details className={style.summary}>
    <summary>{d.nome} · {money(d.valorCentavos)} · {Date.parse(d.vencimento)<Date.now()?'Em atraso':'Vence'} · {dateTime(d.vencimento)}</summary>
    <p>{d.email} · {d.quantidade} cota(s) · {poolCode(d.bolaoId)} · {modalityNames[d.modalidade]} #{d.concurso}</p>
    <p>Cota {d.cotaId} · Pagamento {row.id}</p>
    <form className={style.stack} onSubmit={receive}>
      <label className="admin-field">Forma do recebimento<select name="forma" required><option value="">Selecione</option><option value="pix">Pix</option><option value="dinheiro">Dinheiro</option><option value="transferencia">Transferência</option></select></label>
      <label className="admin-field">Referência do recebimento<input name="motivo" required minLength={5} maxLength={160}/></label>
      <label className={style.check}><input type="checkbox" required/>Conferi e recebi {money(d.valorCentavos)} integralmente. Liberar novas compras.</label>
      <button disabled={busy} className="admin-button admin-button-primary">Confirmar quitação</button>
      {error&&<p role="alert">{error}</p>}
    </form>
  </details>;
}
