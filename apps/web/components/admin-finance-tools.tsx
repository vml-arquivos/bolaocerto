'use client';
import {noteGroups,noteReason,reasons} from '../lib/note-review';
import { SaleReview } from './sale-review';

import {ReportReview} from './report-review';
import {periodRange} from '../lib/periods';
import { poolCode } from '../lib/pool-code';
import { FormEvent, Fragment, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { concursoNo } from '../lib/contest';
import { authenticatedFetch as authFetch } from '../lib/client-api';
import { useIsSuperAdmin } from './staff-gate';
import { AddressFields } from './address-fields';
import { DocActions, Pager, SearchBox, usePagedSearch } from './doc-actions';
import { modalityNames } from '../lib/domain';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Rec = Record<string, any>;

const brl = (value: unknown) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value ?? 0));
const dateTime = (value: unknown) => (value ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(String(value))) : '—');
const label = (value: unknown) => String(value ?? '—').replaceAll('_', ' ');
function chip(status: unknown) {
  const s = String(status ?? '').toLowerCase();
  if (['paga', 'pago', 'confirmado', 'registrada', 'apurada', 'premiada', 'emitida'].includes(s)) return 'status-chip status-success';
  if (['pendente', 'reservada', 'reservada (vencida)', 'sem cobrança', 'aguardando', 'aguardando_certificado', 'aguardando certificado', 'sem nota'].includes(s)) return 'status-chip status-warning';
  if (['falhou', 'cancelada', 'estornado', 'estornada', 'erro'].includes(s)) return 'status-chip status-danger';
  return 'status-chip';
}

async function api<T = Rec>(path: string, options?: RequestInit): Promise<T> {
  const response = await authFetch(path, options);
  if (response.status === 401) { window.location.href = '/login?next=/admin'; throw new Error('Sessão expirada.'); }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(Array.isArray(payload?.message) ? payload.message.join(' ') : payload?.message || 'Não foi possível concluir a operação.');
  return payload as T;
}

async function download(path: string) {
  const response = await authFetch(path);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(Array.isArray(payload?.message) ? payload.message.join(' ') : payload?.message || 'Falha ao gerar o arquivo.');
  }
  const disposition = response.headers.get('content-disposition') ?? '';
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'relatorio';
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = name; document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const noteText = (note: Rec) => [note.participante, note.email, note.numero, note.status, note.origem, note.referencia, note.erro].filter(Boolean).join(' ');
const normalizedDoc=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const matchesDocument=(row:Rec,q:string)=>normalizedDoc(q).split(/\s+/).every(word=>normalizedDoc(docText(row)).includes(word));
const docText = (row: Rec) => [row.numero,row.participante,row.tomador,row.email,row.codigoBolao,row.modalidade,row.concurso,row.valor,row.metodo,row.status,row.cotaId].join(' ');


function Panel({ title, description, action, children }: { title: string; description?: string; action?: ReactNode; children: ReactNode }) {
  return <section className="admin-panel"><div className="admin-panel-heading"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</div>{children}</section>;
}
function Kpi({ label: title, value, hint, tone = 'blue' }: { label: string; value: string | number; hint?: string; tone?: 'blue' | 'violet' | 'green' | 'amber' | 'rose' }) {
  return <article className={`admin-kpi admin-kpi-${tone}`}><span className="admin-kpi-icon" aria-hidden="true">{tone === 'green' ? '↗' : tone === 'amber' ? '!' : tone === 'rose' ? '◎' : tone === 'violet' ? '◆' : '◌'}</span><div><span>{title}</span><strong>{value}</strong>{hint && <small>{hint}</small>}</div></article>;
}
function Table({ children, minWidth = 900 }: { children: ReactNode; minWidth?: number }) {
  return <div className="admin-table-scroll"><table className="admin-table" style={{ minWidth }}>{children}</table></div>;
}
function Empty({ text }: { text: string }) {
  return <div className="admin-empty"><span>BL</span><strong>{text}</strong></div>;
}

/* -------------------------------------------------------------------------- */
/* Relatórios                                                                 */
/* -------------------------------------------------------------------------- */

type Tab = 'resumo' | 'vendas' | 'pagamentos' | 'nao-pagos' | 'comissoes' | 'notas-fiscais' | 'boloes' | 'recibos' | 'arquivos-notas';
const TABS: Array<[Tab, string]> = [['resumo', 'Resumo financeiro'], ['vendas', 'Vendas de cotas'], ['pagamentos', 'Pagamentos'], ['nao-pagos', 'Quem não pagou'], ['comissoes', 'Comissões'], ['notas-fiscais', 'Notas fiscais'], ['boloes', 'Por bolão'], ['recibos', 'Recibos'], ['arquivos-notas', 'Arquivos fiscais']];
/** Abas de documentos: listam pelo período e baixam um a um ou todos num .zip. */
const DOC_PATH: Partial<Record<Tab, string>> = { recibos: '/api/v1/admin/downloads/recibos', 'arquivos-notas': '/api/v1/admin/downloads/notas' };
/** Ordem de cada aba quando ela abre: vendas e pagamentos separados por bolão; notas por data; o resto por nome. */
const DEFAULT_ORDER: Partial<Record<Tab, string>> = { vendas: 'bolao', pagamentos: 'bolao', 'nao-pagos': 'bolao', 'notas-fiscais': 'data_asc', boloes: 'bolao', recibos: 'nome', 'arquivos-notas': 'data_asc' };
const ORDER_OPTIONS: Array<[string, string]> = [['bolao', 'Separado por bolão'], ['nome', 'Nome (A–Z)'], ['data', 'Data: mais recente primeiro'], ['data_asc', 'Data: mais antiga primeiro']];
const POOL_FILTER_TABS: Tab[] = ['vendas', 'pagamentos', 'nao-pagos'];
const AFFILIATE_FILTER_TABS: Tab[] = ['vendas', 'pagamentos', 'comissoes'];
const poolName = (row: Rec) => `${row.bolaoId ? poolCode(row.bolaoId) + " · " : ""}${modalityNames[String(row.modalidade)] ?? label(row.modalidade)} #${row.concurso}`;
const textOrder = (a: unknown, b: unknown) => String(a ?? '').localeCompare(String(b ?? ''), 'pt-BR', { sensitivity: 'base' });
const when = (value: unknown) => (value ? new Date(String(value)).getTime() : 0);
const monthKey = (value: unknown) => { if (!value) return ''; const date = new Date(String(value)); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`; };
const monthTitle = (value: unknown) => (value ? new Date(String(value)).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : 'Sem data');
/** Últimos 12 meses para escolher o período de uma vez. */
function lastMonths() {
  const out: Array<[string, string]> = [];
  const now = new Date();
  for (let i = 0; i < 12; i += 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    out.push([key, date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })]);
  }
  return out;
}
/** Linhas com um cabeçalho por bolão (nome, quantas cotas e total) quando a lista está "separada por bolão". */
/** Chave de cada bolão nos relatórios separados por bolão. */
const groupKeyOf = (row: Rec) => String(row.bolaoId ?? `${row.modalidade}-${row.concurso}-${row.grupo ?? ''}`);
type Fold = { closed: Set<string>; toggle: (key: string) => void };
/** Separa as linhas por bolão: cabeçalho com nome, valor da cota e subtotal; cada bolão pode ser encolhido ou aberto. */
function withPoolHeaders(rows: Rec[], grouped: boolean, columns: number, amountKey: string, render: (row: Rec, index: number) => ReactNode, fold?: Fold) {
  if (!grouped) return rows.map(render);
  const out: ReactNode[] = [];
  let current = '';
  rows.forEach((row, index) => {
    const key = groupKeyOf(row);
    const open = !fold?.closed.has(key);
    if (key !== current) {
      current = key;
      const same = rows.filter((item) => groupKeyOf(item) === key);
      out.push(<tr key={`grupo-${key}-${index}`} className={`report-group-row${open ? '' : ' is-closed'}`}><td colSpan={columns}><div className="report-group-head">
        <button type="button" className="report-group-toggle" aria-expanded={open} title={open ? 'Encolher este bolão' : 'Mostrar as linhas deste bolão'} onClick={() => fold?.toggle(key)}><span className="report-group-caret" aria-hidden="true">{open ? '▾' : '▸'}</span><strong>{poolName(row)}{row.grupo ? ` · ${row.grupo}` : ''}</strong></button>
        {row.valorCota !== undefined && row.valorCota !== null && <span className="pool-price-tag">{brl(row.valorCota)} <span>/ cota</span></span>}
        <small>{same.length} {same.length === 1 ? 'registro' : 'registros'} · {same.reduce((sum, item) => sum + Number(item.quantidade ?? 0), 0)} cotas · {amountKey==='valorBruto'?'Cobrado ':''}{brl(same.reduce((sum, item) => sum + Number(item[amountKey] ?? 0), 0))}{amountKey==='valorBruto'&&<> · Recebido {brl(same.reduce((sum,item)=>sum+(item.status==='confirmado'?Math.round(Number(item.valorBruto)*100):0),0)/100)}</>}</small>
      </div></td></tr>);
    }
    if (open) out.push(render(row, index));
  });
  return out;
}

/** Botões para encolher ou abrir todos os bolões de uma vez. */
function FoldAll({ rows, fold, grouped }: { rows: Rec[]; fold: Fold & { set: (keys: Set<string>) => void }; grouped: boolean }) {
  if (!grouped || !rows.length) return null;
  const keys = [...new Set(rows.map(groupKeyOf))];
  const allClosed = keys.every((key) => fold.closed.has(key));
  return <div className="report-fold-bar"><span>{keys.length} {keys.length === 1 ? 'bolão' : 'bolões'}</span><button type="button" className="admin-button admin-button-small admin-button-ghost" onClick={() => fold.set(allClosed ? new Set() : new Set(keys))}>{allClosed ? 'Abrir todos' : 'Encolher todos'}</button></div>;
}

export function ReportsView() {
  // Bolões encolhidos nos relatórios separados por bolão (vale para a aba aberta).
  const [closedPools, setClosedPools] = useState<Set<string>>(() => new Set());
  const fold = { closed: closedPools, set: setClosedPools, toggle: (key: string) => setClosedPools((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; }) };
  const [tab, setTab] = useState<Tab>(() => {
    if (typeof window === 'undefined') return 'resumo';
    const wanted = new URLSearchParams(window.location.search).get('aba');
    return TABS.some(([key]) => key === wanted) ? wanted as Tab : 'resumo';
  });
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const [status, setStatus] = useState('');
  const [bolaoId, setBolaoId] = useState('');
  const [afiliadoId, setAfiliadoId] = useState('');
  const [month, setMonth] = useState('');
  const [ordem, setOrdem] = useState(() => DEFAULT_ORDER[tab] ?? 'nome');
  const [review,setReview]=useState<{path:string;id:string}|null>(null);
  const [term,setTerm]=useState('');
  const [lookup,setLookup]=useState('');
  const [situation,setSituation]=useState('');
  const [method,setMethod]=useState('');
  const [noteState,setNoteState]=useState('');
  const [poolStatus, setPoolStatus] = useState('');
  const [pools, setPools] = useState<Rec[]>([]);
  const [affiliates, setAffiliates] = useState<Rec[]>([]);
  // Cada aba abre na própria ordem (vendas por bolão, notas por data…).
  useEffect(() => { setOrdem(DEFAULT_ORDER[tab] ?? 'nome'); }, [tab]);
  // Listas para os filtros: bolões e afiliados em ordem alfabética.
  useEffect(() => {
    void api('/api/v1/admin/boloes?pageSize=100').then((result) => setPools((Array.isArray(result.items) ? result.items : []).slice().sort((a: Rec, b: Rec) => textOrder(modalityNames[a.concurso?.modalidade] ?? a.concurso?.modalidade, modalityNames[b.concurso?.modalidade] ?? b.concurso?.modalidade) || (Number(a.concurso?.numeroConcurso) || 0) - (Number(b.concurso?.numeroConcurso) || 0) || textOrder(a.grupo?.nome, b.grupo?.nome)))).catch(() => undefined);
    void api('/api/v1/admin/afiliados?pageSize=100').then((result) => setAffiliates(Array.isArray(result.items) ? result.items : [])).catch(() => undefined);
  }, []);
  function chooseMonth(value: string) {
    setMonth(value);
    if (!value) { setDe(''); setAte(''); return; }
    const [year, mon] = value.split('-').map(Number) as [number, number];
    const last = new Date(year, mon, 0).getDate();
    setDe(`${value}-01`); setAte(`${value}-${String(last).padStart(2, '0')}`);
  }
  const [data, setData] = useState<Rec | null>(null);
  const [list, setList] = useState<Rec[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState('');
  // Recibos por nome (A-Z); notas em arquivo por data (ou a ordem escolhida).
  const sortedList = DOC_PATH[tab] ? [...list].sort((a, b) => {
    const name = (row: Rec) => row.participante ?? row.tomador;
    const date = (row: Rec) => when(row.pagoEm ?? row.emitidaEm ?? row.criadoEm);
    if (ordem === 'data') return date(b) - date(a) || textOrder(name(a), name(b));
    if (ordem === 'data_asc') return date(a) - date(b) || textOrder(name(a), name(b));
    return textOrder(name(a), name(b)) || date(b) - date(a);
  }) : list;
  const docsPage = usePagedSearch<Rec>(sortedList, docText, 25);
  const [error, setError] = useState('');

  const query = useCallback((extra: Record<string, string> = {}) => {
    const params = new URLSearchParams(extra);
    if (lookup && ['vendas','nao-pagos','pagamentos','notas-fiscais'].includes(tab)) params.set('busca',lookup);
    if (tab==='boloes'&&poolStatus)params.set('situacaoBolao',poolStatus);
    if (['vendas','pagamentos'].includes(tab)&&situation)params.set('statusPagamento',situation);
    if (tab==='pagamentos'&&method)params.set('metodo',method);
    if (tab==='notas-fiscais'&&noteState)params.set('statusNota',noteState);
    if (de) params.set('de', de);
    if (ate) params.set('ate', ate);
    if (status && tab === 'vendas') params.set('status', status);
    if (bolaoId && (POOL_FILTER_TABS.includes(tab)||tab==='boloes')) params.set('bolaoId', bolaoId);
    if (afiliadoId && AFFILIATE_FILTER_TABS.includes(tab)) params.set('afiliadoId', afiliadoId);
    if (ordem && tab !== 'resumo' && tab !== 'comissoes' && !DOC_PATH[tab]) params.set('ordem', ordem);
    return params.toString();
  }, [de, ate, status, tab, bolaoId, afiliadoId, ordem,lookup,poolStatus,situation,method,noteState]);

  const sequence = useRef(0);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const load = useCallback(async (quiet = false) => {
    const id = ++sequence.current;
    if (!quiet) { setLoading(true);setData(null);setList([]); }
    setError('');
    try {
      const result = await api(`${DOC_PATH[tab] ?? `/api/v1/admin/relatorios/${tab}`}?${query()}`);
      if (id !== sequence.current) return;
      if (tab === 'boloes' || DOC_PATH[tab]) setList(result as unknown as Rec[]); else setData(result);
      setUpdatedAt(new Date());
    } catch (failure) { if (id === sequence.current) setError(failure instanceof Error ? failure.message : 'Falha ao carregar o relatório.'); }
    finally { if (id === sequence.current) setLoading(false); }
  }, [tab, query]);
  useEffect(() => { void load(); return () => { sequence.current++; }; }, [load]);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible' && !exporting && !review) void load(true); };
    const timer = window.setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [load, exporting, review]);

  async function exportFile(path: string, format: 'csv' | 'xlsx' | 'pdf', key: string) {
    setExporting(`${key}-${format}`); setError('');
    try { await download(`${path}${path.includes('?') ? '&' : '?'}${path.includes('/relatorios/boloes/')?'formato='+format:query({ formato: format })}`); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Falha ao exportar.'); }
    finally { setExporting(''); }
  }
  const ExportButtons = ({ path, id }: { path: string; id: string }) => <div className="admin-row-actions">
    <button className="admin-button admin-button-small admin-button-primary" disabled={Boolean(exporting)} onClick={()=>setReview({path,id})}>Prévia</button>
    <button className="admin-button admin-button-small admin-button-secondary" disabled={Boolean(exporting)} onClick={() => void exportFile(path, 'pdf', id)}>{exporting === `${id}-pdf` ? 'Gerando…' : 'PDF'}</button>
    <button className="admin-button admin-button-small" disabled={Boolean(exporting)} onClick={() => void exportFile(path, 'xlsx', id)}>{exporting === `${id}-xlsx` ? 'Gerando…' : 'Baixar planilha (XLSX)'}</button>
    <button className="admin-button admin-button-small admin-button-ghost" disabled={Boolean(exporting)} onClick={() => void exportFile(path, 'csv', id)}>{exporting === `${id}-csv` ? 'Gerando…' : 'CSV'}</button>
  </div>;

  async function exportZip(path: string, key: string, withPeriod = true) {
    setExporting(`${key}-zip`); setError('');
    try { await download(withPeriod ? `${path}?${query(docsPage.query.trim()?{busca:docsPage.query.trim()}:{})}` : path); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Falha ao baixar.'); }
    finally { setExporting(''); }
  }
  const brDay = (value: string) => value.split('-').reverse().join('/');
  const periodLabel = DOC_PATH[tab] && ate && !de ? '30 dias até '+brDay(ate) : de || ate ? `${de ? brDay(de) : 'início'} a ${ate ? brDay(ate) : 'hoje'}` : 'últimos 30 dias';

  const summary = tab === 'resumo' ? data : null;
  const rows: Rec[] = tab === 'vendas' || tab === 'nao-pagos' || tab === 'comissoes' || tab === 'pagamentos' || tab === 'notas-fiscais' ? (data?.linhas ?? []) : [];
  const grouped = ordem === 'bolao';
  const poolRows = (columns: number, amountKey: string, render: (row: Rec, index: number) => ReactNode) => withPoolHeaders(rows, grouped, columns, amountKey, render, fold);
  const foldBar = <FoldAll rows={rows} fold={fold} grouped={grouped} />;

  return <>
    <div className="admin-page-heading"><div><h1>Relatórios</h1></div></div>
    {review&&<ReportReview downloadError={error} url={review.path+'?'+(review.path.includes('/relatorios/boloes/')?'':query())} fetcher={authFetch} busy={!!exporting} close={()=>setReview(null)} download={format=>exportFile(review.path,format,review.id)}/>}
    <div className="admin-row-actions" style={{marginBottom:12}}>
    {([['hoje','Hoje'],['7d','Últimos 7 dias'],['mes','Este mês'],['mes_passado','Mês passado']] as const).map(([key,text])=><button key={key} className="admin-button admin-button-small" onClick={()=>{const r=periodRange(key,'','');setMonth('');setDe(r.de??'');setAte(r.ate??'')}}>{text}</button>)}
    {['vendas','nao-pagos','pagamentos','notas-fiscais'].includes(tab)&&<form className="admin-row-actions" onSubmit={e=>{e.preventDefault();setLookup(term.trim())}}><label className="admin-field">Pessoa ou transação<input type="search" placeholder="Nome, e-mail, ID ou código BL" value={term} maxLength={140} onChange={e=>{setTerm(e.target.value);if(!e.target.value)setLookup('')}}/></label><button className="admin-button" type="submit">Buscar</button></form>}
    </div>
    <div className="admin-toolbar"><div className="admin-toolbar-filters">
      <label className="admin-field"><span>De</span><input type="date" value={de} onChange={(event) => {setMonth('');setDe(event.target.value)}} /></label>
      <label className="admin-field"><span>Até</span><input type="date" value={ate} onChange={(event) => {setMonth('');setAte(event.target.value)}} /></label>
      {['vendas','pagamentos'].includes(tab)&&<label className="admin-field">Pagamento<select value={situation} onChange={e=>setSituation(e.target.value)}><option value="">Todos</option>{['pendente','confirmado','falhou','estornado'].map(x=><option key={x} value={x}>{x}</option>)}</select></label>}
      {tab==='pagamentos'&&<label className="admin-field">Forma<select value={method} onChange={e=>setMethod(e.target.value)}><option value="">Todas</option>{['pix','boleto','cartao','pix_automatico','manual'].map(x=><option key={x} value={x}>{label(x)}</option>)}</select></label>}
      {tab==='notas-fiscais'&&<label className="admin-field">Nota<select value={noteState} onChange={e=>setNoteState(e.target.value)}><option value="">Todas</option>{['aguardando','aguardando_certificado','emitida','erro','cancelada'].map(x=><option key={x} value={x}>{label(x)}</option>)}</select></label>}
      {tab === 'vendas' && <label className="admin-field"><span>Status da cota</span><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">Todos</option>{['reservada', 'paga', 'registrada', 'apurada', 'premiada', 'cancelada', 'estornada'].map((item) => <option key={item} value={item}>{label(item)}</option>)}</select></label>}
      <label className="admin-field"><span>Mês</span><select value={month} onChange={(event) => chooseMonth(event.target.value)}><option value="">Período livre</option>{lastMonths().map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label>
      {(POOL_FILTER_TABS.includes(tab)||tab==='boloes') && <label className="admin-field"><span>Bolão</span><select value={bolaoId} onChange={(event) => setBolaoId(event.target.value)}><option value="">Todos os bolões</option>{pools.map((pool) => <option key={pool.id} value={pool.id}>{poolCode(pool.id)} · {modalityNames[pool.concurso?.modalidade] ?? pool.concurso?.modalidade} #{pool.concurso?.numeroConcurso}{pool.grupo?.nome ? ` · ${pool.grupo.nome}` : ''}</option>)}</select></label>}
      {AFFILIATE_FILTER_TABS.includes(tab) && <label className="admin-field"><span>Afiliado</span><select value={afiliadoId} onChange={(event) => setAfiliadoId(event.target.value)}><option value="">Todos (e venda direta)</option>{affiliates.map((item) => <option key={item.id} value={item.id}>{item.usuario?.nome ?? item.codigoAfiliado}</option>)}</select></label>}
      {tab === 'boloes' && <label className="admin-field"><span>Situação do bolão</span><select value={poolStatus} onChange={(event) => setPoolStatus(event.target.value)}><option value="">Todos</option><option value="andamento">Em andamento (abertos)</option><option value="encerrados">Encerrados</option></select></label>}
      {tab !== 'resumo' && tab !== 'comissoes' && <label className="admin-field"><span>Ordem</span><select value={ordem} onChange={(event) => setOrdem(event.target.value)}>{ORDER_OPTIONS.filter(([value]) => value !== 'bolao' || POOL_FILTER_TABS.includes(tab) || tab === 'boloes').map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label>}
      <button className="admin-button" onClick={() => { setTerm('');setLookup('');setNoteState('');setMethod('');setSituation('');docsPage.setQuery('');setDe(''); setAte(''); setStatus(''); setMonth(''); setBolaoId(''); setAfiliadoId(''); setPoolStatus(''); setOrdem(DEFAULT_ORDER[tab] ?? 'nome'); }}>Limpar</button>
    </div></div>
    <div className="report-tabs" role="tablist" aria-label="Relatórios">{TABS.map(([key, title]) => <button key={key} role="tab" aria-selected={tab === key} className={`report-tab ${tab === key ? 'is-current' : ''}`} onClick={() => {if(key!==tab){setLoading(true);setTab(key);setTerm('');setLookup('');setNoteState('');setMethod('');setSituation('');docsPage.setQuery('');setOrdem(DEFAULT_ORDER[key]??'nome')}}}>{title}</button>)}</div>
    <p className="admin-muted-note" role="status">{DOC_PATH[tab]||de||ate?periodLabel:'Todo o período'}{lookup&&' · Busca ativa — '+lookup}{(tab==='boloes'||POOL_FILTER_TABS.includes(tab))&&bolaoId&&' · '+poolCode(bolaoId)}{term.trim()!==lookup&&' · Pressione Buscar para aplicar a alteração'}{!loading&&!error&&rows.length>0&&' · '+rows.length+' registros na tela'}{rows.length>=500&&' · Lista limitada. Confira a prévia antes de exportar.'}</p>
    {error && <div className="admin-toast admin-toast-error" role="alert">{error}</div>}
    {loading && <div className="admin-spinner" aria-label="Carregando" />}

    {!loading && summary && <>
      <Panel title="Resumo executivo" action={<ExportButtons path="/api/v1/admin/relatorios/resumo" id="resumo" />}>{null}</Panel>
      {Number(summary.pagamentosSemCotaParaEstorno) > 0 && <div className="admin-toast admin-toast-error" role="alert"><strong>{summary.pagamentosSemCotaParaEstorno} pagamento(s) recebido(s) sem cota</strong> (reserva expirou e o bolão lotou). Devolva o valor ao participante e registre o estorno em “Quem não pagou”.</div>}
      <div className="admin-kpi-grid">
        <Kpi label="Receita bruta" value={brl(summary.receitaBruta)} hint={`${summary.pagamentosConfirmados} pagamentos confirmados`} tone="green" />
        <Kpi label="Custo dos jogos" value={brl(summary.custoJogos)} tone="blue" />
        <Kpi label="Taxa de administração" value={brl(summary.taxaAdministracao)} tone="violet" />
        <Kpi label="Comissões (total)" value={brl(summary.comissoes?.total)} hint={`${brl(summary.comissoes?.pendente)} a pagar · ${brl(summary.comissoes?.paga)} pagas`} tone="amber" />
        <Kpi label="Resultado da plataforma" value={brl(summary.resultadoLiquidoPlataforma)} tone="green" />
        <Kpi label="Ticket médio" value={brl(summary.ticketMedio)} tone="blue" />
        <Kpi label="A receber (no prazo)" value={brl(summary.aReceber?.valorAguardando)} tone="amber" />
        <Kpi label="Vencido sem pagar" value={brl(summary.aReceber?.valorVencido)} tone="rose" />
      </div>
      <div className="admin-dashboard-grid">
        <Panel title="Recebimentos por forma de pagamento"><Table minWidth={420}><thead><tr><th>Forma</th><th>Pagamentos</th><th>Valor</th></tr></thead><tbody>{(summary.porMetodo ?? []).map((row: Rec) => <tr key={row.metodo}><td>{label(row.metodo)}</td><td>{row.pagamentos}</td><td className="td-nowrap">{brl(row.valor)}</td></tr>)}</tbody></Table>{!(summary.porMetodo ?? []).length && <Empty text="Nenhum pagamento confirmado no período" />}</Panel>
        <Panel title="Cotas por situação"><Table minWidth={420}><thead><tr><th>Status</th><th>Registros</th><th>Cotas</th></tr></thead><tbody>{(summary.cotasPorStatus ?? []).map((row: Rec) => <tr key={row.status}><td><span className={chip(row.status)}>{label(row.status)}</span></td><td>{row.registros}</td><td>{row.cotas}</td></tr>)}</tbody></Table>{!(summary.cotasPorStatus ?? []).length && <Empty text="Nenhuma cota no período" />}</Panel>
      </div>
    </>}

    {!loading && tab === 'vendas' && <Panel title="Vendas de cotas" action={<ExportButtons path="/api/v1/admin/relatorios/vendas" id="vendas" />}>
      {foldBar}<Table minWidth={1240}><thead><tr><th>Data</th><th>Participante</th><th>CPF</th><th>Bolão</th><th>Qtd.</th><th>Total</th><th>Cota</th><th>Pagamento</th><th>Forma</th><th>Pago em</th><th>Afiliado</th><th>Comissão</th></tr></thead><tbody>{poolRows(12, 'valorTotal', (row, index) => <tr key={index}><td className="td-date">{dateTime(row.criadoEm)}</td><td><SaleReview row={row}/><strong>{row.participante}</strong><small>{row.email}</small></td><td className="td-nowrap">{row.cpf}</td><td>{label(row.modalidade)} #{row.concurso}<small>{row.grupo}</small></td><td>{row.quantidade}</td><td className="td-nowrap">{brl(row.valorTotal)}</td><td><span className={chip(row.statusCota)}>{label(row.statusCota)}</span></td><td><span className={chip(row.statusPagamento)}>{label(row.statusPagamento)}</span></td><td>{label(row.metodo)} <small>{row.origem}</small></td><td className="td-date">{dateTime(row.pagoEm)}</td><td>{row.afiliado ? <><strong>{row.afiliadoNome ?? row.afiliado}</strong><small>{row.afiliado}</small></> : 'Venda direta'}</td><td className="td-nowrap">{row.comissao === null || row.comissao === undefined ? '—' : brl(row.comissao)}</td></tr>)}</tbody></Table>
      {!rows.length && <Empty text="Nenhuma venda no período" />}
    </Panel>}

    {!loading && tab === 'nao-pagos' && <>
      <Panel title="Quem não pagou" action={<ExportButtons path="/api/v1/admin/relatorios/nao-pagos" id="nao-pagos" />}>
        {foldBar}<Table minWidth={1080}><thead><tr><th>Reservada em</th><th>Participante</th><th>Contato</th><th>Bolão</th><th>Qtd.</th><th>Valor</th><th>Situação</th><th>Vencimento</th></tr></thead><tbody>{poolRows(8, 'valorTotal', (row, index) => <tr key={index}><td className="td-date">{dateTime(row.criadoEm)}</td><td><SaleReview row={row}/><strong>{row.participante}</strong></td><td>{row.email}<small>{row.telefone ?? ''}</small></td><td>{poolName(row)}<small>{row.grupo}</small></td><td>{row.quantidade}</td><td className="td-nowrap">{brl(row.valorTotal)}</td><td><span className={chip(row.statusCota)}>{label(row.statusCota)}</span></td><td className="td-date">{dateTime(row.vencimento)}</td></tr>)}</tbody></Table>
        {!rows.length && <Empty text="Ninguém inadimplente no período" />}
      </Panel>
      {(data?.pagosSemCota ?? []).length > 0 && <Panel title="Pagos sem cota — estornar ao participante">
        <Table minWidth={760}><thead><tr><th>Participante</th><th>Bolão</th><th>Valor pago</th><th>Pago em</th></tr></thead><tbody>{(data?.pagosSemCota ?? []).map((row: Rec, index: number) => <tr key={index}><td>{row.participante}<small>{row.email}</small></td><td>{label(row.modalidade)} #{row.concurso}</td><td className="td-nowrap">{brl(row.valorTotal)}</td><td className="td-date">{dateTime(row.pagoEm)}</td></tr>)}</tbody></Table>
      </Panel>}
    </>}

    {!loading && tab === 'comissoes' && <Panel title="Comissões por afiliado" action={<ExportButtons path="/api/v1/admin/relatorios/comissoes" id="comissoes" />}>
      <Table minWidth={960}><thead><tr><th>Afiliado</th><th>Código</th><th>Chave Pix</th><th>%</th><th>Vendas</th><th>Base</th><th>A pagar</th><th>Paga</th><th>Cancelada</th></tr></thead><tbody>{rows.map((row, index) => <tr key={index}><td><strong>{row.afiliado}</strong></td><td>{row.codigo}</td><td>{row.chavePix ?? '—'}</td><td>{row.percentual}%</td><td>{row.vendas}</td><td className="td-nowrap">{brl(row.base)}</td><td className="td-nowrap">{brl(row.pendente)}</td><td className="td-nowrap">{brl(row.paga)}</td><td className="td-nowrap">{brl(row.cancelada)}</td></tr>)}</tbody></Table>
      {!rows.length && <Empty text="Nenhuma comissão no período" />}
    </Panel>}

    {!loading && tab === 'pagamentos' && <Panel title="Pagamentos" action={<ExportButtons path="/api/v1/admin/relatorios/pagamentos" id="pagamentos" />}>
      {foldBar}<Table minWidth={1320}><thead><tr><th>Criado</th><th>Participante</th><th>Bolão</th><th>Forma</th><th>Cobrança</th><th>Pagamento</th><th>Bruto</th><th>Custo</th><th>Taxa adm.</th><th>Comissão</th><th>Resultado</th><th>Nota fiscal</th></tr></thead><tbody>{poolRows(12, 'valorBruto', (row, index) => <tr key={index}><td className="td-date">{dateTime(row.criadoEm)}</td><td><SaleReview row={row}/><strong>{row.participante}</strong><small>{row.email}</small></td><td>{poolName(row)}{row.afiliadoNome ? <small>por {row.afiliadoNome}</small> : <small>venda direta</small>}</td><td>{label(row.metodo)}<small>{row.provedor}</small></td><td><small>{row.cobranca ?? '—'}</small>{row.metodo==='boleto'&&row.vencimento&&<small>Vencimento {dateTime(row.vencimento)}</small>}{row.situacaoBoleto&&<small>{row.situacaoBoleto}</small>}</td><td><span className={chip(row.status)}>{label(row.status)}</span></td><td className="td-nowrap">{brl(row.valorBruto)}</td><td className="td-nowrap">{row.custoBilhete === null ? '—' : brl(row.custoBilhete)}</td><td className="td-nowrap">{row.taxaAdmin === null ? '—' : brl(row.taxaAdmin)}</td><td className="td-nowrap">{row.comissao === null ? '—' : brl(row.comissao)}</td><td className="td-nowrap">{row.resultadoPlataforma === null ? '—' : brl(row.resultadoPlataforma)}</td><td>{row.notaFiscal ? <span className={chip(row.notaFiscal)}>{label(row.notaFiscal)}</span> : '—'}{row.numeroNota ? <small>nº {row.numeroNota}</small> : null}</td></tr>)}</tbody></Table>
      {!rows.length && <Empty text="Nenhum pagamento no período" />}
    </Panel>}

    {!loading && tab === 'notas-fiscais' && <Panel title="Notas fiscais de serviço" action={<ExportButtons path="/api/v1/admin/relatorios/notas-fiscais" id="notas-fiscais" />}>
      <Table minWidth={1080}><thead><tr><th>Solicitada</th><th>Tomador</th><th>Situação</th><th>Origem</th><th>Nº</th><th>Valor da nota</th><th>ISS estimado</th><th>Taxa adm. do pagamento</th><th>PDF</th></tr></thead><tbody>{rows.map((row, index) => <tr key={index}><td className="td-date">{dateTime(row.criadoEm)}</td><td><SaleReview row={row} kind="invoice"/><strong>{row.participante}</strong><small>{row.email}</small></td><td><span className={chip(row.status)}>{label(row.status)}</span>{row.erro ? <small>{row.erro}</small> : null}</td><td>{label(row.origem)}</td><td>{row.numero ?? '—'}</td><td className="td-nowrap">{brl(row.valorNota)}</td><td className="td-nowrap">{row.issEstimado === null ? '—' : brl(row.issEstimado)}</td><td className="td-nowrap">{brl(row.taxaAdmin)}</td><td>{row.pdf ? <a className="text-link" href={row.pdf} target="_blank" rel="noreferrer">Abrir</a> : '—'}</td></tr>)}</tbody></Table>
      {!rows.length && <Empty text="Nenhuma nota fiscal no período" />}
    </Panel>}

    {!loading && tab === 'recibos' && <Panel title={`Recibos dos pagamentos · ${list.length}`} action={<div className="admin-row-actions"><button className="admin-button admin-button-small admin-button-primary" disabled={Boolean(exporting) || !docsPage.total} onClick={() => void exportZip('/api/v1/admin/downloads/recibos/zip', 'recibos')}>{exporting === 'recibos-zip' ? 'Gerando o arquivo…' : docsPage.query.trim()?'Baixar filtrados (ZIP)':'Baixar todos (ZIP)'}</button></div>}>
      <p className="admin-muted-note">Período: {periodLabel}. O ZIP respeita a busca em todas as páginas, com até 300 arquivos. O ZIP traz o PDF de cada recibo e uma planilha com a lista.</p>
      <div className="doc-filters"><SearchBox value={docsPage.query} onChange={v=>docsPage.setQuery(v.slice(0,140))} placeholder="Nome, e-mail, código BL ou número" /></div>
      <Table minWidth={900}><thead><tr><th>Recibo</th><th>Participante</th><th>Bolão</th><th>Valor pago</th><th>Pago em</th><th>Arquivo</th></tr></thead><tbody>{docsPage.visible.map((row) => <tr key={row.cotaId}><td data-label="Recibo"><SaleReview row={row} kind="receipt"/><strong>{row.numero}</strong></td><td data-label="Participante"><strong>{row.participante}</strong><small>{row.email}</small></td><td data-label="Bolão"><strong>{poolCode(row.bolaoId)}</strong>{row.modalidade ? `${label(row.modalidade)} #${row.concurso}` : '—'}</td><td data-label="Valor pago">{brl(row.valor)}</td><td data-label="Pago em">{dateTime(row.pagoEm)}</td><td className="td-actions"><DocActions path={`/api/v1/cotas/${row.cotaId}/recibo?formato=pdf`} name={`recibo-${row.numero}.pdf`} onError={setError} /></td></tr>)}</tbody></Table>
      {!list.length && <Empty text="Nenhum recibo no período" />}
      {list.length > 0 && !docsPage.total && <Empty text="Nada encontrado com essa busca" />}
      <Pager page={docsPage.page} pages={docsPage.pages} total={docsPage.total} all={docsPage.all} onPage={docsPage.setPage} />
    </Panel>}

    {!loading && tab === 'arquivos-notas' && <Panel title={`Notas fiscais · ${list.filter((row) => row.status === 'emitida').length} emitidas`} action={<div className="admin-row-actions"><button className="admin-button admin-button-small admin-button-primary" disabled={Boolean(exporting) || !sortedList.some(row=>row.status==='emitida'&&matchesDocument(row,docsPage.query))} onClick={() => void exportZip('/api/v1/admin/downloads/notas/zip', 'notas')}>{exporting === 'notas-zip' ? 'Gerando o arquivo…' : docsPage.query.trim()?'Baixar filtradas (ZIP)':'Baixar todas (ZIP)'}</button></div>}>
      <p className="admin-muted-note">Período: {periodLabel}. O ZIP respeita a busca em todas as páginas, com até 300 arquivos. O ZIP traz o PDF e o XML de cada nota emitida e uma planilha com a lista.</p>
      <div className="doc-filters"><SearchBox value={docsPage.query} onChange={v=>docsPage.setQuery(v.slice(0,140))} placeholder="Nome, e-mail, código BL ou número" /></div>
      <Table minWidth={900}><thead><tr><th>Nº</th><th>Tomador</th><th>Situação</th><th>Valor</th><th>Data</th><th>Arquivos</th></tr></thead><tbody>{docsPage.visible.map((row) => <tr key={row.id}><td data-label="Nº"><strong>{row.numero ?? '—'}</strong></td><td data-label="Tomador"><strong>{row.tomador}</strong><small>{row.codigoBolao}</small><small>{row.email}</small></td><td data-label="Situação"><span className={chip(row.status)}>{label(row.status)}</span></td><td data-label="Valor">{brl(row.valor)}</td><td data-label="Data">{dateTime(row.emitidaEm ?? row.criadoEm)}</td><td className="td-actions">{row.pdfUrl ? <DocActions path={`/api/v1/admin/downloads/notas/${row.id}/arquivo?tipo=pdf`} name={`nota-fiscal-${row.numero ?? row.id.slice(0, 8)}.pdf`} extra={row.xmlUrl ? { label: 'XML', path: `/api/v1/admin/downloads/notas/${row.id}/arquivo?tipo=xml`, name: `nota-fiscal-${row.numero ?? row.id.slice(0, 8)}.xml` } : undefined} onError={setError} /> : <span className="admin-muted-note">sem arquivo</span>}</td></tr>)}</tbody></Table>
      {!list.length && <Empty text="Nenhuma nota no período" />}
      {list.length > 0 && !docsPage.total && <Empty text="Nada encontrado com essa busca" />}
      <Pager page={docsPage.page} pages={docsPage.pages} total={docsPage.total} all={docsPage.all} onPage={docsPage.setPage} />
    </Panel>}

    {!loading && tab === 'boloes' && <Panel title="Resultado por bolão" action={<ExportButtons path="/api/v1/admin/relatorios/boloes" id="controle-cotas" />}>
      <p className="admin-muted-note">O período considera a criação do bolão. A ficha individual inclui toda a participação do bolão escolhido.</p><Table minWidth={1100}><thead><tr><th>Bolão</th><th>Sorteio</th><th>Status</th><th>Cotas pagas</th><th>Aguardando</th><th>Canceladas</th><th>Receita</th><th>Ficha</th></tr></thead><tbody>{list.filter((pool) => !poolStatus || (poolStatus === 'andamento' ? ['rascunho', 'aberto'].includes(pool.status) : !['rascunho', 'aberto'].includes(pool.status))).map((pool) => <tr key={pool.id}><td><a className="bl-pool-code" href={`/admin?view=controle&bolao=${pool.id}`}>{poolCode(pool.id)}</a><strong>{poolName(pool)}</strong><small>{pool.grupo} · {brl(pool.valorCota)}/cota</small></td><td className="td-date">{dateTime(pool.sorteio)}</td><td><span className="status-chip">{label(pool.status)}</span></td><td>{pool.cotasPagas}{pool.totalCotas ? ` / ${pool.totalCotas}` : ' (ilimitadas)'}</td><td>{pool.cotasAguardando}</td><td>{pool.cotasCanceladas}</td><td className="td-nowrap">{brl(pool.receita)}</td><td><ExportButtons path={`/api/v1/admin/relatorios/boloes/${pool.id}`} id={pool.id} /></td></tr>)}</tbody></Table>
      {!list.length && <Empty text="Nenhum bolão no período" />}
    </Panel>}
  </>;
}

/* -------------------------------------------------------------------------- */
/* Ações sobre cotas: baixa manual, cancelamento, venda de balcão             */
/* -------------------------------------------------------------------------- */

const FORMS: Array<[string, string]> = [['pix_direto', 'Pix direto'], ['dinheiro', 'Dinheiro'], ['transferencia', 'Transferência'], ['cartao_maquininha', 'Cartão (maquininha)'], ['outro', 'Outro']];

/** Como devolver o dinheiro: em saldo na carteira do BL (na hora) ou em Pix (você devolve pelo banco). */
/** O erro vem como "o que falta" + "Detalhe técnico: texto da Focus". Mostra o primeiro em destaque e deixa o técnico recolhido. */
function splitNoteError(text: string) {
  const marker = ' Detalhe técnico: ';
  const at = text.indexOf(marker);
  if (at < 0) return { resumo: text, tecnico: '' };
  return { resumo: text.slice(0, at), tecnico: text.slice(at + marker.length) };
}
function NoteError({ text }: { text: string }) {
  const { resumo, tecnico } = splitNoteError(text);
  return <div className="form-error" role="alert"><p style={{ margin: 0 }}>{resumo}</p>{tecnico && <details style={{ marginTop: 8 }}><summary>Texto técnico da Focus</summary><p style={{ margin: '6px 0 0', wordBreak: 'break-word' }}>{tecnico}</p></details>}</div>;
}

export function RefundChoice({ value, onChange }: { value: 'carteira' | 'pix'; onChange: (next: 'carteira' | 'pix') => void }) {
  return <div className="refund-choice" role="radiogroup" aria-label="Como devolver o valor">
    <label><input type="radio" name="refund-to" checked={value === 'carteira'} onChange={() => onChange('carteira')} /><span><strong>Saldo na carteira</strong><small>Cai na hora na carteira do cliente.</small></span></label>
    <label><input type="radio" name="refund-to" checked={value === 'pix'} onChange={() => onChange('pix')} /><span><strong>Pix</strong><small>Você devolve pelo app do banco; aqui só fica o registro.</small></span></label>
  </div>;
}

export function ShareActions({ item, onDone, notify }: { item: Rec; onDone: () => Promise<void> | void; notify: (type: 'success' | 'error', text: string) => void }) {
  const [mode, setMode] = useState<'' | 'baixa' | 'cancelar' | 'estornar'>('');
  const [forma, setForma] = useState('pix_direto');
  const [refundTo, setRefundTo] = useState<'carteira' | 'pix'>('carteira');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const canPay = ['reservada', 'cancelada'].includes(String(item.status)) && item.pagamento?.status !== 'confirmado';
  const canCancel = String(item.status) === 'reservada' || (String(item.status) === 'paga' && item.pagamento?.origem !== 'gateway');
  const canRefund = String(item.status) === 'paga' && item.pagamento?.status === 'confirmado';
  if (!canPay && !canCancel && !canRefund) return <span className="muted">—</span>;

  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      if (mode === 'baixa') await api(`/api/v1/admin/cotas/${item.id}/baixa`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ forma, observacao: text || undefined }) });
      else if (mode === 'estornar') await api(`/api/v1/admin/cotas/${item.id}/estornar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ devolucao: refundTo, resposta: text || undefined }) });
      else await api(`/api/v1/admin/cotas/${item.id}/cancelar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ motivo: text || undefined }) });
      notify('success', mode === 'baixa' ? 'Pagamento registrado e cota confirmada.' : mode === 'estornar' ? (refundTo === 'carteira' ? 'Cota estornada e valor devolvido na carteira do cliente.' : 'Cota estornada. Lembre de devolver o Pix ao cliente pelo banco.') : 'Cota cancelada.');
      setMode(''); setText(''); await onDone();
    } catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Não foi possível concluir.'); }
    finally { setBusy(false); }
  }

  if (!mode) return <div className="admin-row-actions">
    {canPay && <button className="admin-button admin-button-small admin-button-primary" onClick={() => setMode('baixa')}>Dar baixa</button>}
    {canCancel && <button className="admin-button admin-button-small admin-button-ghost" onClick={() => setMode('cancelar')}>Cancelar</button>}
    {canRefund && <button className="admin-button admin-button-small admin-button-ghost" onClick={() => setMode('estornar')}>Estornar</button>}
  </div>;
  return <form onSubmit={submit} className="admin-inline-form" style={{ display: 'grid', gap: 6, minWidth: 220 }}>
    {mode === 'baixa' && <select aria-label="Forma de pagamento" value={forma} onChange={(event) => setForma(event.target.value)}>{FORMS.map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select>}
    {mode === 'estornar' && <RefundChoice value={refundTo} onChange={setRefundTo} />}
    <input aria-label="Observação" placeholder={mode === 'baixa' ? 'Observação (opcional)' : mode === 'estornar' ? 'Mensagem ao cliente (opcional)' : 'Motivo (opcional)'} value={text} maxLength={300} onChange={(event) => setText(event.target.value)} />
    <div className="admin-row-actions"><button className="admin-button admin-button-small admin-button-primary" disabled={busy}>{busy ? 'Salvando…' : mode === 'baixa' ? 'Confirmar recebimento' : mode === 'estornar' ? 'Confirmar estorno' : 'Confirmar cancelamento'}</button><button type="button" className="admin-button admin-button-small admin-button-ghost" onClick={() => setMode('')}>Voltar</button></div>
  </form>;
}

export function ManualSaleForm({ onDone, notify }: { onDone: () => Promise<void> | void; notify: (type: 'success' | 'error', text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [pools, setPools] = useState<Rec[]>([]);
  const [users, setUsers] = useState<Rec[]>([]);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState(true);
  const [contract, setContract] = useState<Rec | null>(null);
  useEffect(() => { if (open) void api('/api/v1/config/mandato').then(setContract).catch(() => setContract(null)); }, [open]);
  useEffect(() => { if (!open) return; void api('/api/v1/admin/boloes?page=1&pageSize=100&status=aberto').then((result) => setPools(result.items ?? [])).catch(() => setPools([])); }, [open]);
  useEffect(() => {
    if (!open || search.trim().length < 2) { setUsers([]); return; }
    const timer = window.setTimeout(() => { void api(`/api/v1/admin/usuarios?page=1&pageSize=20&busca=${encodeURIComponent(search.trim())}`).then((result) => setUsers(result.items ?? [])).catch(() => setUsers([])); }, 300);
    return () => window.clearTimeout(timer);
  }, [open, search]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      await api('/api/v1/admin/cotas/venda-manual', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        bolaoId: String(form.get('bolaoId')), usuarioId: String(form.get('usuarioId')), quantidade: Number(form.get('quantidade')), pago: paid,
        forma: paid ? String(form.get('forma')) : undefined, codigoAfiliado: String(form.get('codigoAfiliado') || '') || undefined,
        termoMandatoHash: contract?.hash, observacao: String(form.get('observacao') || '') || undefined, aceiteTermoConfirmado: form.get('aceite') === 'on',
      }) });
      notify('success', paid ? 'Venda registrada e paga.' : 'Reserva criada. Dê baixa quando o pagamento for recebido.');
      setOpen(false); await onDone();
    } catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Não foi possível registrar a venda.'); }
    finally { setBusy(false); }
  }

  if (!open) return <button className="admin-button admin-button-primary" onClick={() => setOpen(true)}>Registrar venda de balcão</button>;
  return <Panel title="Venda de balcão" action={<button className="admin-button admin-button-small admin-button-ghost" onClick={() => setOpen(false)}>Fechar</button>}>
    <form onSubmit={submit} className="admin-form-grid" style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))' }}>
      <label className="admin-field"><span>Bolão aberto</span><select name="bolaoId" required>{pools.map((pool) => <option key={pool.id} value={pool.id}>{poolCode(pool.id)} · {label(pool.concurso?.modalidade)} {concursoNo(pool.concurso?.numeroConcurso)} — {brl(pool.valorCota)}/cota</option>)}</select></label>
      <label className="admin-field"><span>Buscar participante (nome, CPF ou e-mail)</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Digite ao menos 2 letras" /></label>
      <label className="admin-field"><span>Participante</span><select name="usuarioId" required>{users.map((user) => <option key={user.id} value={user.id}>{user.nome} — {user.email}</option>)}</select></label>
      <label className="admin-field"><span>Quantidade de cotas</span><input name="quantidade" type="number" min={1} defaultValue={1} required /></label>
      <label className="admin-field"><span>Código do afiliado (opcional)</span><input name="codigoAfiliado" maxLength={20} /></label>
      <label className="admin-field"><span>Situação</span><select value={paid ? 'pago' : 'pendente'} onChange={(event) => setPaid(event.target.value === 'pago')}><option value="pago">Já pago</option><option value="pendente">Reservar (pagará depois)</option></select></label>
      {paid && <label className="admin-field"><span>Forma de pagamento</span><select name="forma" defaultValue="pix_direto">{FORMS.map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label>}
      <label className="admin-field"><span>Observação</span><input name="observacao" maxLength={300} /></label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', gridColumn: '1 / -1' }}><input name="aceite" type="checkbox" required /> Atesto que apresentei este contrato ao participante e obtive seu aceite presencial. Este registro identifica minha declaração como operador.</label>
      <details style={{ gridColumn: '1 / -1' }}><summary>Contrato a apresentar ao participante · {contract?.versao}</summary><div className="legal-text">{contract?.texto}</div></details><div style={{ gridColumn: '1 / -1' }}><button className="admin-button admin-button-primary" disabled={busy || !contract?.aprovado}>{busy ? 'Registrando…' : 'Registrar venda'}</button></div>
    </form>
  </Panel>;
}

/* -------------------------------------------------------------------------- */
/* Configuração de pagamentos (Cora) e concurso manual                        */
/* -------------------------------------------------------------------------- */

export function PaymentSettingsPanel({ notify }: { notify: (type: 'success' | 'error', text: string) => void }) {
  const [settings, setSettings] = useState<Rec | null>(null);
  const [busy, setBusy] = useState('');
  useEffect(() => { void api('/api/v1/admin/pagamentos/configuracao').then(setSettings).catch(() => setSettings(null)); }, []);
  async function run(path: string, success: (result: Rec) => string, key: string) {
    setBusy(key);
    try { notify('success', success(await api(path, { method: 'POST' }))); }
    catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Falha na operação.'); }
    finally { setBusy(''); }
  }
  if (!settings) return null;
  return <Panel title="Pagamentos">
    <div className="admin-summary-list">
      <div><span>Pagamentos habilitados</span><strong>{settings.habilitado ? 'Sim' : 'Não'}</strong></div>
      <div><span>Serviço de cobrança</span><strong>{settings.provedor}{settings.ambienteCora ? ` (${settings.ambienteCora === 'production' ? 'produção' : 'teste'})` : ''}</strong></div>
      <div><span>Formas disponíveis</span><strong>{(settings.metodos ?? []).map(label).join(', ') || '—'}</strong></div>
      <div><span>Valor mínimo por cobrança</span><strong>{brl(settings.valorMinimo)}</strong></div>
      <div><span>Boleto: vencimento / antecedência mínima</span><strong>{settings.boletoVencimentoDias} dias / {settings.boletoAntecedenciaMinimaHoras} h antes do corte</strong></div>
      <div><span>Endereço de avisos da Cora</span><strong style={{ wordBreak: 'break-all' }}>{settings.webhookUrl ?? 'Defina PUBLIC_API_URL'}</strong></div>
      {settings.webhookCartaoUrl && <div><span>Endereço de avisos do cartão (Mercado Pago)</span><strong style={{ wordBreak: 'break-all' }}>{settings.webhookCartaoUrl}</strong></div>}
      <div><span>Senha dos avisos</span><strong>{settings.webhookTokenConfigurado ? 'Configurado' : 'Não configurado (recomendado)'}</strong></div>
    </div>
    <div className="admin-row-actions" style={{ marginTop: 12 }}>
      {settings.provedor === 'cora' && <button className="admin-button" disabled={Boolean(busy)} onClick={() => void run('/api/v1/admin/pagamentos/cora/webhooks', (result) => `Avisos da Cora ligados (${(result.resultados ?? []).map((item: Rec) => `${item.trigger}: HTTP ${item.status}`).join(', ')}).`, 'webhook')}>{busy === 'webhook' ? 'Ligando…' : 'Ligar avisos da Cora'}</button>}
      <button className="admin-button admin-button-ghost" disabled={Boolean(busy)} onClick={() => void run('/api/v1/admin/pagamentos/conciliar', (result) => `Conferência: ${result.verificados} verificados, ${result.confirmados} confirmados, ${result.cancelados} cancelados, ${result.erros} erros.`, 'reconcile')}>{busy === 'reconcile' ? 'Conferindo…' : 'Conferir pagamentos agora'}</button>
    </div>
  </Panel>;
}

export function ManualContestForm({ onDone, notify }: { onDone: () => Promise<void> | void; notify: (type: 'success' | 'error', text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      await api('/api/v1/admin/concursos', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ modalidade: String(form.get('modalidade')), numeroConcurso: Number(form.get('numeroConcurso')), dataSorteio: String(form.get('dataSorteio')), ...(String(form.get('horaSorteio') ?? '') ? { horaSorteio: String(form.get('horaSorteio')) } : {}), acumulado: form.get('acumulado') === 'on' }) });
      notify('success', 'Concurso cadastrado.'); setOpen(false); await onDone();
    } catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Não foi possível cadastrar o concurso.'); }
    finally { setBusy(false); }
  }
  if (!open) return <button className="admin-button" onClick={() => setOpen(true)}>Cadastrar concurso manualmente</button>;
  return <Panel title="Novo concurso (manual)" action={<button className="admin-button admin-button-small admin-button-ghost" onClick={() => setOpen(false)}>Fechar</button>}>
    <form onSubmit={submit} style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))' }}>
      <label className="admin-field"><span>Modalidade</span><select name="modalidade" required>{['megasena', 'lotofacil', 'quina', 'lotomania', 'duplasena', 'timemania', 'diadesorte', 'supersete', 'loteca'].map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
      <label className="admin-field"><span>Número do concurso</span><input name="numeroConcurso" type="number" min={1} required /></label>
      <label className="admin-field"><span>Data do sorteio</span><input name="dataSorteio" type="date" required /></label>
      <label className="admin-field"><span>Hora do sorteio (Brasília)</span><input name="horaSorteio" type="time" /><small>Deixe vazio para usar o horário oficial (festas) ou 20:00.</small></label>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input name="acumulado" type="checkbox" /> Acumulado</label>
      <div><button className="admin-button admin-button-primary" disabled={busy}>{busy ? 'Salvando…' : 'Cadastrar concurso'}</button></div>
    </form>
  </Panel>;
}

/* -------------------------------------------------------------------------- */
/* Notas fiscais de serviço (NFS-e pela Cora)                                 */
/* -------------------------------------------------------------------------- */

const MODE_TEXT: Record<string, string> = { off: 'Desligada', manual: 'Manual', auto: 'Automática' };

export function NoteForm({ kind, onSubmit, onCancel, busy }: { kind: 'emitir' | 'manual' | 'cancelar'; onSubmit: (values: Record<string, string>) => void; onCancel: () => void; busy: boolean }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit(Object.fromEntries([...form.entries()].map(([key, value]) => [key, String(value).trim()]).filter(([, value]) => value)));
  }
  return <form onSubmit={submit} className="admin-form-grid" style={{ marginTop: 12 }}>
    {kind === 'emitir' && <AddressFields idPrefix="nota-end" variant="admin" />}
    {kind === 'manual' && <>
      <label className="admin-field"><span>Número da nota</span><input name="numero" required maxLength={40} /></label>
      <label className="admin-field"><span>Link do PDF (opcional)</span><input name="pdfUrl" type="url" placeholder="https://" /></label>
      <label className="admin-field"><span>Observação (opcional)</span><input name="observacao" maxLength={300} /></label>
    </>}
    {kind === 'cancelar' && <label className="admin-field"><span>Motivo do cancelamento</span><input name="motivo" required minLength={3} maxLength={300} /></label>}
    <div className="admin-row-actions" style={{ alignSelf: 'end' }}>
      <button className="admin-button admin-button-primary" disabled={busy}>{busy ? 'Enviando…' : kind === 'emitir' ? 'Salvar endereço e emitir' : kind === 'manual' ? 'Registrar nota' : 'Confirmar cancelamento'}</button>
      <button type="button" className="admin-button admin-button-ghost" onClick={onCancel}>Fechar</button>
    </div>
  </form>;
}

export function InvoicesView({ notify }: { notify: (type: 'success' | 'error', text: string) => void }) {
  const superAdmin = useIsSuperAdmin();
  const [settings, setSettings] = useState<Rec | null>(null);
  const [data, setData] = useState<Rec>({ notas: [], semNota: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState<{ kind: 'emitir' | 'manual' | 'cancelar'; id: string } | null>(null);
  const [viewing, setViewing] = useState<Rec | null>(null);
  const [noteStatus, setNoteStatus] = useState('');
  const [reason, setReason] = useState('');
  const groups = noteGroups(data.notas ?? []);
  const [noteMonth, setNoteMonth] = useState('');
  // Notas organizadas por mês e, dentro do mês, por data (mais recentes primeiro).
  const notesFiltered = (data.notas ?? []).filter((note: Rec) => (!reason || (note.status === 'erro' && noteReason(note.erro) === reason)) && (!noteStatus || note.status === noteStatus) && (!noteMonth || monthKey(note.criadoEm) === noteMonth)).slice().sort((a: Rec, b: Rec) => when(b.criadoEm) - when(a.criadoEm));
  const notesPage = usePagedSearch<Rec>(notesFiltered, noteText, 25);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [config, list] = await Promise.all([api('/api/v1/admin/nfse/configuracao'), api('/api/v1/admin/notas-fiscais')]);
      setSettings(config); setData(list);
    } catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Falha ao carregar as notas fiscais.'); }
    finally { setLoading(false); }
  }, [notify]);
  useEffect(() => { void load(); }, [load]);

  async function run(key: string, path: string, body: unknown, success: (result: Rec) => string) {
    setBusy(key);
    try {
      const result = await api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
      notify('success', success(result)); setForm(null); await load();
    } catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Falha na operação.'); }
    finally { setBusy(''); }
  }
  function submitPaymentForm(kind: 'emitir' | 'manual' | 'cancelar', paymentId: string, values: Record<string, string>) {
    if (kind === 'emitir') return run(`emit-${paymentId}`, `/api/v1/admin/notas-fiscais/pagamento/${paymentId}/emitir`, { endereco: values }, () => `Endereço salvo e nota solicitada à ${settings?.provedor === 'focus' ? 'Focus NFe' : 'Cora'}.`);
    return run(`manual-${paymentId}`, `/api/v1/admin/notas-fiscais/pagamento/${paymentId}/manual`, values, () => 'Nota registrada.');
  }
  /** Abre a nota: atualiza a situação no emissor, abre o PDF quando existe e mostra o resumo da nota aqui mesmo. */
  async function viewNote(note: Rec) {
    setBusy(`view-${note.id}`);
    let current = note;
    if (note.origem !== 'manual' && note.status !== 'cancelada') {
      try { current = { ...note, ...(await api(`/api/v1/admin/notas-fiscais/${note.id}/sincronizar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })) }; }
      catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Não consegui consultar a situação da nota agora.'); }
    }
    setViewing(current);
    if (current.pdfUrl) window.open(current.pdfUrl, '_blank', 'noopener,noreferrer');
    setBusy('');
    void api('/api/v1/admin/notas-fiscais').then(setData).catch(() => undefined);
  }

  const count = (status: string) => (settings?.porStatus ?? []).find((row: Rec) => row.status === status)?.notas ?? 0;
  const off = settings?.modo === 'off';
  const auto = settings?.modo === 'auto';
  const focus = settings?.provedor === 'focus';
  const addressRequired = Boolean(settings?.enderecoObrigatorio);
  const emissor = focus ? 'Focus NFe' : 'Cora';
  const pending = Number(settings?.pagamentosSemNota ?? 0);
  return <>
    <div className="admin-page-heading"><div><h1>Notas fiscais</h1></div>{!loading && settings && <div className="admin-heading-actions">
      {(auto || settings.modo === 'manual') && pending > 0 && <button className="admin-button admin-button-primary" disabled={Boolean(busy)} onClick={() => { if (!window.confirm('Emitir agora as notas dos pagamentos que ainda não têm nota (até 50 por vez)?')) return; void run('pending', '/api/v1/admin/notas-fiscais/emitir-pendentes', {}, (result) => result.candidatos ? `${result.emitidas} nota(s) emitida(s)${result.erros ? `; ${result.erros} com problema${result.primeiroErro ? ` (${result.primeiroErro})` : ''}` : ''}.` : 'Não há pagamentos esperando nota.') }}>{busy === 'pending' ? 'Emitindo…' : `Emitir as pendentes (${pending})`}</button>}
      <button className="admin-button" disabled={Boolean(busy) || off} onClick={() => void run('sync', '/api/v1/admin/nfse/sincronizar', {}, (result) => `Sincronizadas ${result.sincronizacao?.verificadas ?? 0} nota(s); ${result.emissao?.emitidas ?? 0} emitida(s) automaticamente.`)}>{busy === 'sync' ? 'Sincronizando…' : 'Sincronizar'}</button>
      <button className="admin-button admin-button-ghost" disabled={Boolean(busy)} onClick={() => void load()}>Atualizar</button>
      <a className="admin-button admin-button-secondary" href="/admin?view=relatorios&aba=arquivos-notas">Baixar por período</a>
    </div>}</div>
    {loading && <div className="admin-spinner" aria-label="Carregando" />}
    {!loading && settings && <>
      <div className="invoice-strip" aria-label="Como as notas estão configuradas">
        <span className={`invoice-strip-item ${settings.pronto || off ? 'is-ok' : 'is-warn'}`}><small>Emissão</small><strong>{MODE_TEXT[settings.modo] ?? settings.modo}</strong></span>
        <span className="invoice-strip-item"><small>Emissor</small><strong>{emissor} · {['production', 'producao'].includes(settings.ambiente) ? 'Produção' : 'Teste'}</strong></span>
        <span className={`invoice-strip-item ${settings.emailAoCliente ? 'is-ok' : 'is-warn'}`}><small>E-mail ao cliente</small><strong>{settings.emailAoCliente ? 'Ligado' : 'Desligado'}</strong></span>
        {superAdmin && <a className="invoice-strip-link" href="/admin?view=integ-nfse">Configurar em Administração →</a>}
      </div>
      {!settings.pronto && !off && <p className="admin-note is-error" role="alert">{focus ? `Falta configurar: ${(settings.faltando ?? []).join(', ') || 'dados do emissor'}.` : 'Faltam NFSE_ISS_PCT e NFSE_SERVICE_CODE.'}{superAdmin ? ' Veja em Administração → Integrações → Nota fiscal.' : ''}</p>}
      <div className="admin-kpi-grid">
        <Kpi label="A faturar" value={brl(settings.valorServicoSemNota ?? 0)} hint={`${pending} ${pending === 1 ? 'pagamento sem nota' : 'pagamentos sem nota'}`} tone="amber" />
        <Kpi label="Emitidas" value={count('emitida')} tone="green" />
        <Kpi label="Aguardando" value={count('aguardando') + count('aguardando_certificado')} tone="blue" />
        <Kpi label="Com erro" value={count('erro')} tone="rose" />
        <Kpi label="Fora da nota (jogos)" value={brl(settings.valorRegistroSemNota ?? 0)} hint="custo dos jogos não entra" tone="violet" />
      </div>

      {(count('erro') > 0 || groups.length > 0 || reason) && <section className="admin-note is-error" aria-label="Revisão fiscal">
        <strong>Notas para revisar</strong>
        <div className="admin-row-actions" style={{flexWrap:'wrap',marginBlock:8}}>
          {groups.map(([key,n]) => <button type="button" key={key} aria-pressed={reason===key}
            className={'admin-button admin-button-small'+(reason===key?' admin-button-primary':'')}
            onClick={()=>{setNoteStatus('erro');setReason(key);setNoteMonth('');notesPage.setQuery('');notesPage.setPage(1);}}>
            {reasons[key][0]} · {n}
          </button>)}
          <button type="button" className="admin-button admin-button-small" onClick={()=>{
            setReason('');setNoteMonth('');setNoteStatus('');notesPage.setQuery('');notesPage.setPage(1);
          }}>Ver todas as notas</button>
        </div>
        {reason && <p role="status">{reasons[reason as keyof typeof reasons][1]}</p>}
        {count('erro') > groups.reduce((sum,[,n])=>sum+n,0) && <small>A lista carregada cobre apenas parte dos erros.</small>}
      </section>}
      {!(data.semNota ?? []).length ? <p className="admin-note" role="status">{pending ? 'Há pagamentos sem nota. Atualize a lista.' : 'Nenhum pagamento sem nota vinculada.'}</p> : <Panel title={auto ? 'Aguardando emissão automática' : 'Pagamentos confirmados sem nota'}>
        <Table minWidth={1180}><thead><tr><th>Confirmado</th><th>Participante</th><th>Forma</th><th>Pago</th><th>Jogos (fora da nota)</th><th>Serviço (valor da nota)</th><th>ISS estimado</th><th>Endereço</th><th>Ações</th></tr></thead><tbody>{(data.semNota ?? []).map((row: Rec) => <tr key={row.pagamentoId}>
          <td className="td-date">{dateTime(row.confirmadoEm)}</td><td><strong>{row.participante}</strong><small>{row.email}</small></td><td>{label(row.metodo)}</td><td className="td-nowrap">{brl(row.valor)}</td><td className="td-nowrap">{brl(row.valorRegistro)}</td><td><strong>{brl(row.valorServico)}</strong></td><td className="td-nowrap">{settings.aliquotaIssPct ? brl(row.issEstimado) : '—'}</td>
          <td><span className={chip(row.enderecoCompleto || (focus && !addressRequired) ? 'confirmado' : 'pendente')}>{row.enderecoCompleto ? 'completo' : focus && !addressRequired ? 'opcional' : 'faltando'}</span></td>
          <td><div className="admin-row-actions">
            {row.emitivelPelaCora && (row.enderecoCompleto || (focus && !addressRequired)) && <button className="admin-button admin-button-small" disabled={Boolean(busy) || off} onClick={() => void run(`emit-${row.pagamentoId}`, `/api/v1/admin/notas-fiscais/pagamento/${row.pagamentoId}/emitir`, {}, () => `Nota solicitada à ${emissor}.`)}>{busy === `emit-${row.pagamentoId}` ? 'Emitindo…' : `Emitir agora`}</button>}
            {row.emitivelPelaCora && !row.enderecoCompleto && (!focus || addressRequired) && <button className="admin-button admin-button-small" disabled={off} onClick={() => setForm({ kind: 'emitir', id: row.pagamentoId })}>Informar endereço e emitir</button>}
            <button className="admin-button admin-button-small admin-button-ghost" onClick={() => setForm({ kind: 'manual', id: row.pagamentoId })}>{auto ? 'Já emitida fora do sistema' : 'Registrar nota manual'}</button>
          </div>
          {form && form.id === row.pagamentoId && (form.kind === 'emitir' || form.kind === 'manual') && <NoteForm kind={form.kind} busy={busy.endsWith(row.pagamentoId)} onCancel={() => setForm(null)}
            onSubmit={(values) => void submitPaymentForm(form.kind, row.pagamentoId, values)} />}
          </td></tr>)}</tbody></Table>
      </Panel>}

      {viewing && <Panel title={`Nota fiscal${viewing.numero ? ` nº ${viewing.numero}` : ''}`} action={<button className="admin-button admin-button-ghost" onClick={() => setViewing(null)}>Fechar</button>}>
        <div className="admin-summary-list">
          <div><span>Situação</span><strong><span className={chip(viewing.status)}>{label(viewing.status)}</span></strong></div>
          <div><span>Participante</span><strong>{viewing.participante}<small>{viewing.email}</small></strong></div>
          <div><span>Valor da nota (serviço)</span><strong>{brl(viewing.valor)}</strong></div>
          <div><span>Emitida em</span><strong>{viewing.emitidaEm ? dateTime(viewing.emitidaEm) : '—'}</strong></div>
          <div><span>Origem</span><strong>{label(viewing.origem)}</strong></div>
          {viewing.observacao && <div><span>Observação</span><strong>{viewing.observacao}</strong></div>}
        </div>
        {viewing.erro && <><NoteError text={viewing.erro} />{viewing.status==='erro' && <p>{reasons[noteReason(viewing.erro)][1]}</p>}</>}
        {focus && viewing.origem === 'focus' && viewing.referencia && <p className="admin-note">Referência desta nota na Focus: <code>{viewing.referencia}</code>. Quando a Focus recusa o formato antes de enviar ao fisco, a nota não chega a existir lá; o motivo é o texto acima, que veio da própria Focus.</p>}
        <div className="admin-row-actions" style={{ marginTop: 12 }}>
          {viewing.pdfUrl ? <a className="admin-button admin-button-primary" href={viewing.pdfUrl} target="_blank" rel="noreferrer">Abrir a nota (PDF)</a> : <span className="admin-note">{viewing.status === 'emitida' || viewing.status === 'aguardando' ? 'O PDF ainda não foi liberado. Isso leva alguns minutos depois da autorização do fisco; feche e clique em "Ver nota" de novo.' : 'Esta nota não tem PDF.'}</span>}
          {viewing.xmlUrl && <a className="admin-button" href={viewing.xmlUrl} target="_blank" rel="noreferrer">Baixar o XML</a>}
          {focus && viewing.origem === 'focus' && <a className="admin-button admin-button-ghost" href="https://app-v2.focusnfe.com.br/painel_api/requisicoes" target="_blank" rel="noreferrer">Ver na Focus NFe</a>}
        </div>
      </Panel>}

      <Panel title="Notas emitidas e em andamento">
        <div className="doc-filters"><SearchBox value={notesPage.query} onChange={notesPage.setQuery} placeholder="Buscar por nome, e-mail ou número da nota" /><select className="admin-inline-select" value={noteStatus} onChange={(event) => { setNoteStatus(event.target.value); setReason(''); notesPage.setPage(1); }} aria-label="Situação"><option value="">Todas as situações</option><option value="emitida">Emitidas</option><option value="aguardando">Aguardando</option><option value="erro">Com erro</option><option value="cancelada">Canceladas</option></select><select className="admin-inline-select" value={noteMonth} onChange={(event) => { setNoteMonth(event.target.value); notesPage.setPage(1); }} aria-label="Mês"><option value="">Todos os meses</option>{lastMonths().map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select><a className="admin-button admin-button-small admin-button-secondary" href="/admin?view=relatorios&aba=arquivos-notas">Baixar todas de um período (ZIP)</a></div>
        <Table minWidth={1040}><thead><tr><th>Solicitada</th><th>Tomador</th><th>Situação</th><th>Origem</th><th>Nº</th><th>Valor</th><th>Documento</th><th>Ações</th></tr></thead><tbody>{notesPage.visible.map((note: Rec, index: number) => <Fragment key={note.id}>{(index === 0 || monthKey(notesPage.visible[index - 1]?.criadoEm) !== monthKey(note.criadoEm)) && <tr className="report-group-row"><td colSpan={8}><strong>{monthTitle(note.criadoEm)}</strong></td></tr>}<tr>
          <td className="td-nowrap">{dateTime(note.criadoEm)}</td><td><strong>{note.participante}</strong><small>{note.email}</small></td>
          <td><span className={chip(note.status)}>{label(note.status)}</span>{note.erro ? <small>{splitNoteError(note.erro).resumo}{splitNoteError(note.erro).tecnico ? <details><summary>Texto técnico da Focus</summary>{splitNoteError(note.erro).tecnico}</details> : null}</small> : null}</td><td>{label(note.origem)}</td><td>{note.numero ?? '—'}</td><td className="td-nowrap">{brl(note.valor)}</td>
          <td>{note.pdfUrl ? <DocActions path={`/api/v1/admin/downloads/notas/${note.id}/arquivo?tipo=pdf`} name={`nota-fiscal-${note.numero ?? note.id.slice(0, 8)}.pdf`} extra={note.xmlUrl ? { label: 'XML', path: `/api/v1/admin/downloads/notas/${note.id}/arquivo?tipo=xml`, name: `nota-fiscal-${note.numero ?? note.id.slice(0, 8)}.xml` } : undefined} onError={(message) => notify('error', message)} /> : <span className="admin-muted-note">sem arquivo</span>}</td>
          <td><div className="admin-row-actions">
            <button className="admin-button admin-button-small admin-button-primary" disabled={Boolean(busy)} onClick={() => void viewNote(note)}>{busy === `view-${note.id}` ? 'Abrindo…' : 'Ver nota'}</button>
            {note.origem !== 'manual' && note.status !== 'cancelada' && <button className="admin-button admin-button-small" disabled={Boolean(busy)} onClick={() => void run(`sync-${note.id}`, `/api/v1/admin/notas-fiscais/${note.id}/sincronizar`, {}, () => 'Nota atualizada.')}>Atualizar</button>}
            {note.status === 'erro' && note.origem !== 'manual' && <button className="admin-button admin-button-small" disabled={Boolean(busy) || off} onClick={() => void run(`emit-${note.pagamentoId}`, `/api/v1/admin/notas-fiscais/pagamento/${note.pagamentoId}/emitir`, {}, () => `Nova tentativa enviada à ${emissor}.`)}>Tentar de novo</button>}
            {note.status === 'erro' && note.origem !== 'manual' && /endere[cç]o do (participante|tomador)/i.test(note.erro ?? '') && <button className="admin-button admin-button-small admin-button-primary" disabled={off} onClick={() => setForm({ kind: 'emitir', id: note.pagamentoId })}>Informar endereço e tentar de novo</button>}
            {note.status !== 'cancelada' && <button className="admin-button admin-button-small admin-button-ghost" onClick={() => setForm({ kind: 'cancelar', id: note.id })}>Cancelar</button>}
          </div>
          {form && form.kind === 'emitir' && form.id === note.pagamentoId && <NoteForm kind="emitir" busy={busy.endsWith(note.pagamentoId)} onCancel={() => setForm(null)} onSubmit={(values) => void submitPaymentForm('emitir', note.pagamentoId, values)} />}
          {form && form.kind === 'cancelar' && form.id === note.id && <NoteForm kind="cancelar" busy={busy === `cancel-${note.id}`} onCancel={() => setForm(null)} onSubmit={(values) => void run(`cancel-${note.id}`, `/api/v1/admin/notas-fiscais/${note.id}/cancelar`, values, () => 'Nota cancelada.')} />}
          </td></tr></Fragment>)}</tbody></Table>
        {!(data.notas ?? []).length ? <Empty text="Nenhuma nota fiscal registrada ainda" /> : !notesPage.total ? <Empty text="Nenhuma nota com esse filtro" /> : null}
        <Pager page={notesPage.page} pages={notesPage.pages} total={notesPage.total} all={notesPage.all} onPage={notesPage.setPage} />
      </Panel>
    </>}
  </>;
}

/** Testa a conexão com a CAIXA (sem gravar nada) e mostra a causa exata de cada falha. */
export function CaixaDiagnosticsPanel() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<Rec | null>(null);
  async function run() {
    setBusy(true); setError('');
    try {
      const response = await authFetch('/api/v1/admin/concursos/diagnostico');
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(Array.isArray(payload?.message) ? payload.message.join(' ') : payload?.message || 'Falha ao testar a conexão.');
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao testar a conexão.');
    } finally { setBusy(false); }
  }
  const results: Rec[] = data?.resultados ?? [];
  const okCount = results.filter((row) => row.ok).length;
  return <Panel title="Conexão com a CAIXA" action={<button className="admin-button" onClick={run} disabled={busy}>{busy ? 'Testando…' : 'Testar conexão com a CAIXA'}</button>}>
    {error && <div className="admin-toast admin-toast-error" role="alert">{error}</div>}
    {data && <>
      <p style={{ opacity: .75, fontSize: 13 }}>{okCount} de {results.length} modalidades responderam. Tempo limite: {data.timeoutMs} ms. Fontes: {(data.fontes ?? []).map((source: Rec) => `${source.tipo === 'caixa' ? 'CAIXA' : 'Alternativa'} (${source.url})`).join(' · ')}</p>
      <Table minWidth={760}><thead><tr><th>Modalidade</th><th>Situação</th><th>Fonte</th><th>Concurso</th><th>Tempo</th><th>Detalhe</th></tr></thead><tbody>
        {results.map((row) => <tr key={row.modalidade}>
          <td><strong>{row.modalidade}</strong></td>
          <td><span className={row.ok ? 'status-chip status-success' : 'status-chip status-danger'}>{row.ok ? 'OK' : 'Falhou'}</span></td>
          <td>{row.fonte === 'caixa' ? 'CAIXA' : row.fonte === 'fallback' ? 'Alternativa' : '—'}</td>
          <td>{row.numero ? `#${row.numero}${row.proximo ? ` → #${row.proximo}` : ''}` : '—'}</td>
          <td>{row.latenciaMs} ms</td>
          <td style={{ whiteSpace: 'normal', minWidth: 260 }}>{row.ok ? '—' : <><strong>{row.erro}</strong>{row.dica && <small style={{ display: 'block', opacity: .8 }}>{row.dica}</small>}</>}</td>
        </tr>)}
      </tbody></Table>
    </>}
  </Panel>;
}
