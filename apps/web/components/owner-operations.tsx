'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AdminDrawer } from './admin-drawer';
import { api, brl, dateTime, modalityNames, type Rec } from './admin-ui';
import { useCanOpen, useIsSuperAdmin } from './staff-gate';
import { ownerCents } from '../lib/owner-amount';
import { poolCode } from '../lib/pool-code';
import style from './owner-operations.module.css';

const root = '/api/v1/admin/carteira/';
const post = (path:string, data:Rec) => api(root+path, {method:'POST', cache:'no-store',
  headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)});
const money = (n:number) => brl(n/100);
const fail = (e:unknown) => e instanceof Error ? e.message : 'Não foi possível concluir. Confira o relatório.';
type Props = {poolId?:string; unitPrice?:number; onClose:()=>void; onChanged:()=>void; reportOnly?:boolean; pendingOnly?:boolean};

export function OwnerOperations(props:Props) {
  const owner = useIsSuperAdmin();
  const can=useCanOpen();
  const permitted=props.poolId&&!props.reportOnly?can('vender-prazo')&&can('boloes'):props.pendingOnly&&props.reportOnly&&can('ver-recebiveis');
  return owner||permitted ? <OwnerPanel {...props}/> : null;
}
function OwnerPanel({poolId,unitPrice,onClose,onChanged,reportOnly,pendingOnly}:Props) {
  const owner=useIsSuperAdmin();
  const seeDebt=useCanOpen()('ver-recebiveis');
  const [report,setReport]=useState(!!reportOnly);
  const [self,setSelf]=useState(owner&&Boolean(poolId));
  const [email,setEmail]=useState('');
  const [amount,setAmount]=useState(poolId?'1':'');
  const [holder,setHolder]=useState('');
  const generic=(s:string)=>!s?.trim()||/^(administrador|admin|superadmin|super admin|bolão livre|sistema|sem nome|cotista|cliente)( |$)/i.test(s.trim());
  const [credit,setCredit]=useState(!owner&&Boolean(poolId));
  const [due,setDue]=useState('');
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
  const unitCents=Math.round(Number(preview?.bolao?.valorCota??unitPrice)*100);
  const saleCents=unitCents*qty;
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
      if(credit && !due) throw new Error('Informe o vencimento da venda.');
      if(poolId && data.bolao.livres!=null && qty>data.bolao.livres) throw new Error('A quantidade supera as cotas disponíveis.');
      if(!poolId && delta<0 && data.conta.saldoCentavos+delta<0) throw new Error('Saldo insuficiente. Disponível '+money(data.conta.saldoCentavos)+'.');
      setHolder(generic(data.conta.nome)?'':data.conta.nome);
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
        ? await post(credit?'privado/prazo':'privado/cortesia',{...base,titular:holder.trim(),...(credit?{vencimento:due,aceitePrazo:accepted}:{}),bolaoId:poolId,quantidade:qty,aceiteTermoConfirmado:accepted,
          termoMandatoHash:termo.hash,limite:bolao.limite,concurso:bolao.concurso,valorCota:bolao.valorCota})
        : await post('ajuste',{...base,tipo:kind,valorCentavos:delta,saldoAnterior:conta.saldoCentavos});
      setDone(result);reset();
    } catch(e){setError(fail(e));setConfirmed(false);} finally{sending.current=false;setBusy(false);}
  }
  function close(){ if(busy)return;onClose();if(done)onChanged(); }
  return <AdminDrawer title={pendingOnly?'Vendas a receber':report?'Relatório privado':poolId?(owner?'Cortesia ou venda a prazo':'Venda a prazo'):'Ajustar carteira'}
    subtitle={(owner?'Superadmin':'Equipe')+(poolId?' · '+poolCode(poolId):'')} onClose={close}>
    <div className={style.box}>
      {owner&&!reportOnly && <button type="button" className="admin-button" disabled={busy} onClick={()=>{setReport(!report);reset();}}>
        {report?'Voltar à operação':'Ver relatório privado'}</button>}
      {report ? <Ledger poolId={poolId} pendingOnly={pendingOnly}/> : done ? <section role="status" className={style.summary}>
        <strong>{poolId ? done.quantidade+(credit?' cota(s) a prazo para ':' cota(s) concedida(s) a ')+done.cliente : 'Novo saldo de '+done.cliente+' · '+money(done.saldoCentavos)}</strong>
        {credit&&done.valorCentavos>0&&<strong>Venda registrada no financeiro · {money(done.valorCentavos)}{seeDebt?' a receber':''}</strong>}
        {done.cotaId && <span>Cota · {done.cotaId}</span>}<small>Operação · {done.operacaoId}</small>
        <button type="button" className="admin-button" onClick={close}>Concluir</button>
      </section> : !preview ? <form className={style.stack} onSubmit={review}>
        <p>{credit?'A venda entra no financeiro do BL e gera um débito na carteira do titular. A dívida impede novas compras até a quitação integral, mesmo após o vencimento.':poolId?'A participação ocupa vagas e entra na apuração. Não gera cobrança, receita ou comissão.':'O ajuste movimenta crédito interno do BL. Não transfere dinheiro para uma conta bancária.'}</p>
        <fieldset disabled={busy} className={style.stack}>
          <legend>Quem recebe o lançamento?</legend>
          <div className="admin-row-actions">{(owner?[true,false]:[false]).map(v=><button key={String(v)} type="button" aria-pressed={self===v}
            className={'admin-button'+(self===v?' admin-button-primary':'')} onClick={()=>setSelf(v)}>{v?'Minha conta':'Outra pessoa'}</button>)}</div>
          {owner&&poolId&&<label className="admin-field">Modalidade de lançamento<select value={credit?'prazo':'cortesia'} onChange={e=>setCredit(e.target.value==='prazo')}>
            <option value="cortesia">Cortesia sem cobrança</option><option value="prazo">Venda a prazo</option></select></label>}
          {credit&&<label className="admin-field">Vencimento (Brasília)<input required type="date" value={due} onChange={e=>setDue(e.target.value)}/></label>}
          {!self && <label className="admin-field">E-mail da conta<input type="email" required maxLength={180} autoComplete="off" value={email} onChange={e=>setEmail(e.target.value)}/></label>}
          {!poolId && <label className="admin-field">Operação<select value={kind} onChange={e=>setKind(e.target.value)}>
            <option value="bonus">Adicionar crédito</option><option value="desconto">Retirar crédito</option><option value="reembolso">Reembolso em crédito</option></select></label>}
          <label className="admin-field">{poolId?'Quantidade de cotas':'Valor em reais'}<input required inputMode={poolId?'numeric':'decimal'} placeholder={poolId?'2':'50,00'} value={amount} onChange={e=>setAmount(e.target.value)}/></label>
          {credit&&<output aria-live="polite">{/^\d{1,4}$/.test(amount)&&qty>=1&&qty<=1000&&unitCents>0
            ? <strong>{qty} × {money(unitCents)} = {money(saleCents)}{seeDebt?' a receber':''}</strong>
            : 'Confira a quantidade e o preço da cota.'}</output>}
          <label className="admin-field">Motivo privado<textarea required minLength={5} maxLength={160} value={reason} onChange={e=>setReason(e.target.value)}/></label>
          <button className="admin-button admin-button-primary" disabled={busy}>{busy?'Consultando…':'Conferir dados'}</button>
        </fieldset>
      </form> : <form className={style.stack} onSubmit={submit}>
        <section className={style.summary}>
          <strong>{poolId?holder||'Identifique o titular':preview.conta.nome} {preview.conta.propria?'· Minha conta':''}</strong><span>{preview.conta.email}</span>
          {poolId ? <>
            {generic(preview.conta.nome)&&<label className="admin-field">Nome completo do titular deste CPF<input required maxLength={150} value={holder} onChange={e=>{setHolder(e.target.value);setConfirmed(false);setAccepted(false)}}/></label>}
            {owner&&credit&&<span>Carteira após a venda · {money(preview.conta.saldoCentavos-saleCents)}</span>}
            <span>{modalityNames[preview.bolao.modalidade]} · Concurso {preview.bolao.concurso} · {poolCode(poolId)}</span>
            <span>Encerramento das vendas · {dateTime(preview.bolao.limite)} (Brasília)</span>
            <span>{preview.bolao.livres??'Sem limite de'} cotas livres · Valor unitário de referência {brl(preview.bolao.valorCota)}</span>
            <strong>{qty} {qty===1?'cota':'cotas'} · {credit?(seeDebt?'A receber ':'Total ')+money(saleCents):'Cobrança R$ 0,00'}</strong>
            {credit&&<span>Vencimento {due.split('-').reverse().join('/')} · Novas compras bloqueadas até a quitação.</span>}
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
          <button disabled={busy||!confirmed||Boolean(poolId&&(!accepted||generic(holder)))} className="admin-button admin-button-primary">{busy?'Registrando…':operation}</button></div>
      </form>}
      {!report&&error&&<p role="alert" className="admin-toast admin-toast-error">{error}</p>}
    </div>
  </AdminDrawer>;
}

function Ledger({poolId,pendingOnly}:{poolId?:string; unitPrice?:number;pendingOnly?:boolean}) {
  const [message,setMessage]=useState('');
  const [items,setItems]=useState<Rec[]>([]);
  const owner=useIsSuperAdmin();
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
    {!owner?<p>Somente consulta · vencimentos mais próximos primeiro.</p>:pendingOnly?<p>Confira o recebimento antes de quitar. Os vencimentos mais próximos aparecem primeiro.</p>:<p>Para registrar o recebimento integral, selecione <strong>A receber · quitar</strong> e filtre.</p>}
    <form className={style.stack} onSubmit={e=>{e.preventDefault();void load();}}>
      <label className="admin-field">E-mail do titular<input type="email" disabled={busy} value={email} onChange={e=>{setEmail(e.target.value);clear();}}/></label>
      {!pendingOnly&&<label className="admin-field">Tipo<select value={type} disabled={busy} onChange={e=>{setType(e.target.value);clear();}}>
        <option value="">Todos os lançamentos</option><option value="pendente">A receber · quitar</option><option value="quitadas">Vendas liquidadas · estornar</option><option value="prazo">Vendas a prazo</option><option value="quitacao">Quitações</option><option value="cortesia">Cotas sem pagamento</option><option value="credito">Créditos</option><option value="debito">Débitos</option>
      </select></label>}
      <button className="admin-button" disabled={busy}>{busy?'Consultando…':'Filtrar'}</button>
    </form>
    {message&&<p role="status">{message}</p>}
    {error&&<p role="status">{error}</p>}
    {!busy&&!error&&!items.length&&<p>Não há lançamentos para este filtro.</p>}
    {items.map(row=>{
      const d=row.payloadDepois;
      if(!owner)return row.evento==='consulta'?<section className={style.summary} key={row.id}><strong>{d.nome} · {money(d.valorCentavos)}</strong><span>{poolCode(d.bolaoId)} · #{d.concurso} · {d.quantidade} cota(s)</span><span>Vencimento · {dateTime(d.vencimento)}</span></section>:null;
      if(row.evento==='pendente')return <Collect key={row.id} row={row} reload={()=>{setMessage("Operação registrada. Consulte o relatório privado.");void load();}}/>;
      if(['editar','cancelar','excluir','estornar','boleto','baixar_boleto','boleto_cancelado'].includes(row.evento.split('.')[1]))return <details className={style.summary} key={row.id}><summary>{dateTime(row.criadoEm)} · {row.evento.split('.')[1]} · {d.nome} · {money(d.valorCentavos)}</summary><p>{d.nomeAnterior} → {d.nome} · {d.vencimentoAntes?dateTime(d.vencimentoAntes)+' → '+dateTime(d.vencimento):d.referencia}</p><p>{d.email} · {d.autor} · {d.motivo}</p><p>Cota {d.cotaId} · Pagamento {d.pagamentoId} · Operação {row.id}</p></details>;
      const settlement=row.evento==='privado.quitacao';
      const title=settlement?'Quitação '+money(d.valorCentavos):d.dividaCentavos?'Venda a prazo '+money(d.valorCentavos):d.cotaId?d.quantidade+' cota(s) sem pagamento':money(d.valorCentavos);
      return <details className={style.summary} key={row.id}>
        <summary>{dateTime(row.criadoEm)} · {d.nome} · {title}</summary>
        <p>{d.email} · Conta {d.usuarioId}</p>
        {settlement?<p>{d.forma} · Pagamento {d.pagamentoId} · Cota {d.cotaId} · Bolão {d.bolaoId}</p>:d.cotaId?<><p>{poolCode(d.bolaoId)} · {modalityNames[d.modalidade]} #{d.concurso} · Ocupação {d.ocupadasAntes} → {d.ocupadasDepois}</p>
          <p>Referência por cota {brl(d.valorCota)} · {d.dividaCentavos?d.quantidade+" cota(s) · Vencimento "+dateTime(d.vencimento)+" · Pagamento "+d.pagamentoId:"Cobrança R$ 0,00"} · Limite {dateTime(d.limite)}</p>
          <p>Bolão {d.bolaoId} · Cota {d.cotaId}</p><p>Termo {d.versaoTermo} · {d.aceiteProprio?'Aceite próprio':'Aceite atestado pelo operador'}</p></>
        :<><p>{d.tipo} · Saldo {money(d.saldoAnterior)} → {money(d.saldoAtual)}</p><p>Movimento {d.movimentoId}</p></>}
        <p>Motivo · {d.motivo}</p><p>Responsável · {d.autor} · {d.autorEmail}</p><small>Operação {row.id}</small>
      </details>;
    })}
    {cursor&&<button type="button" disabled={busy} className="admin-button" onClick={()=>void load(cursor)}>Carregar mais</button>}
  </section>;
}

export function Collect({row,reload}:{row:Rec;reload:()=>void}) {
  const d=row.payloadDepois;
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [action,setAction]=useState('');
  const [id,setId]=useState(()=>crypto.randomUUID());
  const external=d.provedor && d.provedor!=='manual';
  const actions=d.quitada?['estornar']:external?(d.provedor==='emitindo'?['boleto']:['baixar_boleto']):['quitar','editar',...(d.cancelado?[]:['boleto']),'cancelar','excluir'];
  const labels:Record<string,string>={baixar_boleto:'Cancelar boleto',quitar:'Confirmar quitação',editar:'Editar nome ou vencimento',cancelar:'Cancelar venda',excluir:'Excluir da lista',estornar:'Estornar venda quitada',boleto:external?'Retomar emissão':'Emitir boleto Cora'};
  const instructions:Record<string,string>={baixar_boleto:'Cancelar apenas o boleto na Cora. A venda e o débito continuarão ativos.',quitar:'Recebi integralmente e conferi o pagamento.',editar:'O CPF e a conta permanecem os mesmos. O titular autorizou a correção.',cancelar:'Reverter a venda, devolver a vaga e anular o débito.',excluir:'Reverter a venda e o débito, devolver a vaga e retirar das listas. O histórico será preservado.',estornar:'Já devolvi integralmente o valor fora da plataforma. Não gerar outro crédito.',boleto:'Autorizo a emissão de uma cobrança bancária real. Após emitir, aguarde a liquidação antes de alterar.'};
  async function receive(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy||!actions.includes(action))return;
    const form=new FormData(e.currentTarget);
    setBusy(true);setError('');
    try {
      await post(action==='quitar'?'privado/quitar':'privado/gerir',{operacaoId:id,usuarioId:d.usuarioId,email:d.email,cotaId:d.cotaId,
        valorCentavos:d.valorCentavos,motivo:form.get('motivo'),confirmado:true,
        ...(action==='quitar'?{forma:form.get('forma')}:{acao:action,titularAtual:d.nome,vencimentoAtual:d.vencimento,
          titular:form.get('titular')||undefined,vencimento:form.get('vencimento')||undefined,devolvido:action==='estornar'?true:undefined})});
      setAction('');setBusy(false);
      reload();
    } catch(e){setError(fail(e));setBusy(false);}
  }
  return <details open={row.expand||undefined} className={style.summary}>
    <summary>{d.nome} · {money(d.valorCentavos)} · {d.quitada?'Quitada · vencimento':Date.parse(d.vencimento)<Date.now()?'Em atraso':'Vence'} · {dateTime(d.vencimento)}</summary>
    <p>{d.email} · {d.quantidade} cota(s) · {poolCode(d.bolaoId)} · {modalityNames[d.modalidade]} #{d.concurso}</p>
    <p>Cota {d.cotaId} · Pagamento {row.id}</p>
    {d.boleto&&/^https:\/\//i.test(d.boleto)&&<a className="admin-button" href={d.boleto} rel="noopener noreferrer" target="_blank">Abrir boleto</a>}
    {d.linha&&<p>{d.linha}</p>}
    {external&&!d.quitada&&<p>Cobrança vinculada à Cora. A baixa depende da confirmação bancária.</p>}
    <div className="admin-row-actions">{actions.map(a=><button type="button" disabled={busy} key={a} className="admin-button admin-button-small" onClick={()=>{setError('');setId(crypto.randomUUID());setAction(action===a?'':a)}}>{labels[a]}</button>)}</div>
    {action&&<form key={action} className={style.stack} onSubmit={receive}>
      {action==='editar'&&<><label className="admin-field">Nome completo do titular<input name="titular" defaultValue={d.nome} required maxLength={150}/></label>
        <label className="admin-field">Novo vencimento (opcional)<input name="vencimento" type="date"/></label></>}
      {action==='quitar'&&<>
      <label className="admin-field">Forma do recebimento<select name="forma" required><option value="">Selecione</option><option value="pix">Pix</option><option value="dinheiro">Dinheiro</option><option value="transferencia">Transferência</option></select></label>
      </>}<label className="admin-field">{action==='quitar'?'Referência do recebimento':'Motivo privado'}<input name="motivo" required minLength={5} maxLength={160}/></label>
      <label className={style.check}><input type="checkbox" required/>{instructions[action]} Valor de {money(d.valorCentavos)}.</label>
      <button disabled={busy} className="admin-button admin-button-primary">{busy?'Aguarde…':'Confirmar · '+labels[action]}</button>
      {error&&<p role="alert">{error}</p>}
    </form>}
  </details>;
}
