'use client';
import { useEffect, useState } from 'react';
import { api, dateTime, modalityNames } from './admin-ui';
import css from './monitor.module.css';

type Item = {
  horaIncerta?:boolean; permiteHora?:boolean; id:string; modalidade:string; numero:number|null; nome:string|null; problema:string;
  boloes:number; sorteio:string; limite:string;
  proposta:null|{sorteio:string; limite:string; fonte:string};
};
type Report = {items:Item[]; analisados:number; consultadoEm:string; podeAplicar:boolean};
type Preview = Item & {versao:string; reservas:number; vendas:number; proposta:NonNullable<Item['proposta']>};
const base='/api/v1/admin/concursos/integridade';
const message=(e:unknown)=>e instanceof Error?e.message:'Falha ao consultar concursos.';

function ScheduleReview({item,allowed,done}:{item:Item;allowed:boolean;done:()=>void}) {
  const [preview,setPreview]=useState<Preview|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [hora,setHora]=useState('');
  const [source,setSource]=useState('');
  const [checked,setChecked]=useState(false);
  async function inspect(){
    setBusy(true);setError('');setChecked(false);setSource('');
    try {setPreview(await api<Preview>(base+'/'+item.id+(hora?'?hora='+encodeURIComponent(hora):''),{cache:'no-store'}));}
    catch(e){setError(message(e));}
    finally{setBusy(false);}
  }
  async function apply(){
    if(!preview || !checked || busy || !allowed) return;
    setBusy(true);setError('');
    try{
      await api(base+'/'+item.id,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({hora:hora||undefined,versao:preview.versao,referencia:source.trim(),conferido:checked})});
      setPreview(null);done();
    }catch(e){setError(message(e));setPreview(null);}
    finally{setBusy(false);}
  }
  return <article style={{borderTop:'1px solid #d6e1ea',paddingBlock:12,overflowWrap:'anywhere'}}>
    <strong>{modalityNames[item.modalidade]??item.modalidade} · {item.nome} {item.numero?'#'+item.numero:'Número a definir'} · {item.boloes} {item.boloes===1?'bolão':'bolões'}</strong>
    <p>{item.problema} · Limite {dateTime(item.limite)} · Sorteio {item.horaIncerta?new Date(item.sorteio).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})+' · hora a confirmar':dateTime(item.sorteio)}</p>
    {allowed&&item.permiteHora&&<div className={css.tools}>
      <label>Hora confirmada do sorteio em Brasília <input type="time" step="60" value={hora} disabled={busy}
        onChange={e=>{setHora(e.target.value);setPreview(null);setChecked(false);setSource('');setError('')}}/></label>
      <small>Confira a fonte oficial. A prévia mantém o dia do concurso e o menor limite entre o prazo atual, o corte da modalidade e uma hora antes do sorteio.</small>
    </div>}
    {!item.proposta && !(allowed&&item.permiteHora&&hora) ? <small>Confira data, hora e situação na fonte oficial. Sem ajuste automático disponível.</small> :
      <button type="button" className="admin-button admin-button-small" disabled={busy}
        onClick={()=>preview?setPreview(null):void inspect()}>{preview?'Fechar prévia':'Ver prévia do ajuste'}</button>}
    {error && <p role="alert" className={css.problem}>{error}</p>}
    {preview && <div className={css.panel}>
      <strong>{hora?'Conferência de horário':'Sincronização com o calendário interno'} · {preview.boloes} {preview.boloes===1?'bolão':'bolões'}</strong>
      <p>Sorteio · {preview.horaIncerta?'Hora a confirmar':dateTime(preview.sorteio)} → <b>{dateTime(preview.proposta.sorteio)}</b></p>
      <p>Limite · {dateTime(preview.limite)} → <b>{dateTime(preview.proposta.limite)}</b></p>
      <p>Referência do cadastro · {preview.proposta.fonte}</p>
      <p>Verifique o comunicado oficial vigente. A prévia não consulta fontes externas em tempo real.</p>
      {(preview.reservas>0 || preview.vendas>0) ?
        <p role="alert">Ajuste bloqueado. Revise {preview.reservas} reserva(s) e {preview.vendas} janela(s) de venda incompatíveis.</p>
        : allowed ? <>
          <div className={css.tools}><input aria-label="Referência oficial conferida" placeholder="Comunicado oficial, data e referência" value={source} maxLength={180} disabled={busy}
            onChange={e=>{setSource(e.target.value);setChecked(false)}} /></div>
          <label><input type="checkbox" disabled={busy} checked={checked} onChange={e=>setChecked(e.target.checked)}/> Conferi o concurso, a data e a hora na fonte oficial e aceito o limite indicado para todos os bolões vinculados.</label>
          <div className={css.bar}><button type="button" disabled={busy||!checked||source.trim().length<10} onClick={()=>void apply()}>Aplicar horário e registrar no histórico</button></div>
        </> : <small>Somente o superadmin pode aplicar este ajuste.</small>}
    </div>}
  </article>;
}

export function ContestIntegrityPanel({refreshKey,load}:{refreshKey:unknown;load:()=>Promise<void>}) {
  const [data,setData]=useState<Report|null>(null);
  const [error,setError]=useState('');
  const [revision,reload]=useState(0);
  const [notice,setNotice]=useState('');
  useEffect(()=>{
    let active=true;
    setData(null);setError('');
    void api<Report>(base,{cache:'no-store'}).then(r=>{if(active)setData(r)}).catch(e=>{if(active)setError(message(e))});
    return ()=>{active=false};
  },[refreshKey,revision]);
  function done(){
    setNotice('Ajuste registrado no histórico.');reload(v=>v+1);
    void load().catch(()=>setNotice('Ajuste registrado. Atualize a lista de concursos.'));
  }
  return <section className={css.panel} aria-label="Integridade dos concursos">
    <div className={css.bar}><h2>Integridade dos concursos</h2>
      <button type="button" disabled={!data&&!error} onClick={()=>reload(v=>v+1)}>Revisar novamente</button>
    </div>
    {notice&&<p role="status">{notice}</p>}
    {error?<p role="alert">{error}</p>:!data?<p>Conferindo horários…</p>:<>
      <p>Todos os concursos com status aberto · {data.analisados} analisados · {dateTime(data.consultadoEm)} (Brasília)</p>
      {data.items.length===0?<strong>Nenhuma divergência de horário detectada.</strong>:
        <details><summary style={{cursor:'pointer'}}><b>{data.items.length} concurso(s) para revisar · {data.items.reduce((n,r)=>n+r.boloes,0)} bolão(ões) vinculados</b></summary>
          {data.items.map(item=><ScheduleReview key={item.id} item={item} allowed={data.podeAplicar} done={done}/>)}
        </details>}
    </>}
  </section>;
}
