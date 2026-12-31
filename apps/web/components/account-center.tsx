'use client';
import { useState } from 'react';
import { useCanOpen } from './staff-gate';
import { AdminDrawer } from './admin-drawer';
import { api, brl, dateTime, type Rec } from './admin-ui';
import { Collect } from './owner-operations';
import { DocActions } from './doc-actions';
import { NoteForm, ShareActions } from './admin-finance-tools';
import type { AdminCtx } from './admin-views/shared';
import { poolCode } from '../lib/pool-code';
import style from './owner-operations.module.css';

export function AccountCenter({item,ctx,close}:{item:Rec;ctx:AdminCtx;close:()=>void}){
  const canOpen=useCanOpen();
  const [cancel,setCancel]=useState(false),[busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const p=item.pagamento,n=p?.notaFiscal,credit=p?.origem==='a_prazo';
  const holder=item.titularNome||item.comprador?.nome||'Conferir cadastro';
  const pool=item.bolaoId||item.bolao?.id;
  function refresh(){close();ctx.notify('success','Operação registrada. Dados atualizados.');void ctx.load();}
  async function cancelNote(values:Record<string,string>){
    if(!n||busy||!window.confirm('Cancelar somente a nota '+(n.numero||n.id)+' de '+holder+'? A venda continuará registrada.'))return;
    setBusy(true);setError('');
    try{
      await api('/api/v1/admin/notas-fiscais/'+n.id+'/cancelar',{method:'POST',body:JSON.stringify(values),headers:{'Content-Type':'application/json'}});
      refresh();
    }catch(e){setError(e instanceof Error?e.message:'Confira a situação da nota.');}finally{setBusy(false);}
  }
  return <AdminDrawer title="Conta da cota" subtitle={holder} onClose={()=>{if(!busy)close()}}>
    <div className={style.box}>
      <section className={style.summary}>
        <strong>{holder} · {item.titularCpf}</strong>
        <span>Comprador · {credit?holder:item.comprador?.nome||holder} · {item.comprador?.email}</span>
        <span>{poolCode(pool)} · Concurso {item.bolao?.concurso?.numeroConcurso} · {dateTime(item.criadoEm)}</span>
        <strong>{item.quantidade} cota(s) · {brl(p?.valorBruto??item.valorPago??Number(item.bolao?.valorCota)*item.quantidade)}</strong>
        <span>Cota {item.id} · {item.status}</span>
        {p&&<span>Pagamento {p.id} · {p.status} · {credit?'Crédito BL':p.metodo}</span>}
        {credit&&<span>{item.origemVenda==='a_prazo'?'Débito na carteira':item.origemVenda==='prazo_quitado'?'Dívida quitada':'Venda revertida'}</span>}
      </section>
      <section className={style.summary}>
        <strong>Recibo da cota</strong>
        {p?.status==='confirmado'?<DocActions path={`/api/v1/cotas/${item.id}/recibo?formato=pdf`} name={`recibo-${item.id}.pdf`}/>:<span>Sem recibo de venda confirmada.</span>}
        <strong>Nota fiscal · {n?.numero||''} {n?.status||'sem emissão'}</strong>
        {n?.pdfUrl&&<DocActions path={`/api/v1/admin/downloads/notas/${n.id}/arquivo?tipo=pdf`} name={`nota-${n.id}.pdf`}/>}
        {canOpen('notas-fiscais')&&n&&n.status!=='cancelada'&&(cancel?<NoteForm kind="cancelar" onSubmit={cancelNote} busy={busy} onCancel={()=>setCancel(false)}/>:<button className="admin-button" onClick={()=>setCancel(true)}>Cancelar nota fiscal</button>)}
        {canOpen('notas-fiscais')&&<a href="/admin?view=notas-fiscais">Gerenciar notas fiscais</a>}
        {error&&<p role="alert">{error}</p>}
      </section>
      <strong>Gerenciar venda</strong>
      {p?.origem==='venda_bl'?<p>Venda registrada.</p>:credit?(ctx.superAdmin&&p.status==='confirmado'?<Collect reload={refresh} row={{expand:true,id:p.id,payloadDepois:{
        usuarioId:item.compradorId,email:item.comprador?.email,nome:holder,cotaId:item.id,bolaoId:pool,quantidade:item.quantidade,
        modalidade:item.bolao?.concurso?.modalidade,concurso:item.bolao?.concurso?.numeroConcurso,vencimento:p.vencimentoEm,
        valorCentavos:Math.round(Number(p.valorBruto)*100),quitada:item.origemVenda==='prazo_quitado',
        cancelado:p.observacao==='boleto_cancelado',boleto:p.boletoUrl,linha:p.linhaDigitavel,provedor:p.pspProvedor}}}/>:<p>{p.status==='confirmado'?'Ações disponíveis apenas à conta principal.':'Venda revertida.'}</p>):
        <ShareActions item={item} notify={ctx.notify} onDone={refresh}/>}
      <button className="admin-button" onClick={()=>{close();ctx.setAttachFor({pool:{id:pool,modalidade:item.bolao?.concurso?.modalidade,concurso:item.bolao?.concurso?.numeroConcurso,status:item.bolao?.status},share:item});}}>Anexos e comprovantes</button>
    </div>
  </AdminDrawer>;
}
