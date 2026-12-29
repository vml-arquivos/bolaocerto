'use client';
import {ReportReview} from './report-review';

import { useCallback, useEffect, useState } from 'react';
import { PERIOD_OPTIONS, periodRange } from '../lib/periods';
import { formatBRL as money } from '../lib/format';
import { PdfPreview } from './pdf-preview';

type Column = { key: string; header: string; type?: 'money' | 'date' | 'int' | 'text' };
type Statement = { titulo: string; resumo: Record<string, number>; colunas: Column[]; linhas: Array<Record<string, unknown>>; total: number };

const SITUATIONS: Array<[string, string]> = [['', 'Todas as situações'], ['confirmado', 'Pagas'], ['pendente', 'Aguardando pagamento'], ['falhou', 'Não pagas'], ['estornado', 'Devolvidas']];
const SUMMARY: Record<string, [string, 'money' | 'int']> = {
  vendas: ['Vendas pagas', 'int'], compras: ['Compras pagas', 'int'], cotas: ['Cotas', 'int'], clientes: ['Clientes', 'int'], boloes: ['Bolões', 'int'],
  valorVendido: ['Valor vendido', 'money'], valorPago: ['Total pago', 'money'],
  comissaoTotal: ['Comissão total', 'money'], comissaoAPagar: ['Comissão a receber', 'money'], comissaoPaga: ['Comissão recebida', 'money'],
  aguardando: ['Aguardando pagamento', 'int'], notasEmitidas: ['Notas emitidas', 'int'],
};

const dateText = (value: unknown, withTime: boolean) => {
  if (!value) return '—';
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) });
};
const cell = (column: Column, value: unknown) => {
  if (value === null || value === undefined || value === '') return '—';
  if (column.type === 'money') return money(Number(value));
  if (column.type === 'date') return dateText(value, column.key === 'criadoEm' || column.key === 'pagoEm');
  return String(value);
};

/**
 * Extrato com filtro por período e situação, para ver na tela, imprimir e baixar em PDF, planilha (Excel) ou CSV.
 * `fetcher` faz o pedido com a sessão de quem está usando (painel da equipe ou do afiliado).
 */
export function StatementPanel({ endpoint, fetcher, title = 'Extrato', variant = 'admin' }: { endpoint: string; fetcher: (path: string) => Promise<Response>; title?: string; variant?: 'admin' | 'affiliate' }) {
  const [period, setPeriod] = useState('mes');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [situation, setSituation] = useState('');
  const [data, setData] = useState<Statement | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [review,setReview]=useState(false);
  const [preview, setPreview] = useState(false);

  const params = useCallback((formato?: string) => {
    const query = new URLSearchParams();
    const range = periodRange(period, from, to);
    if (range.de) query.set('de', range.de);
    if (range.ate) query.set('ate', range.ate);
    if (situation) query.set('statusPagamento', situation);
    if (formato) query.set('formato', formato);
    const text = query.toString();
    return `${endpoint}${text ? `?${text}` : ''}`;
  }, [endpoint, period, from, to, situation]);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await fetcher(params());
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(Array.isArray(body?.message) ? body.message.join(' ') : body?.message || 'Não foi possível carregar o extrato.');
      setData(body as Statement);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Não foi possível carregar o extrato.'); }
    finally { setLoading(false); }
  }, [fetcher, params]);
  useEffect(() => { if (period !== 'datas' || from || to) void load(); }, [load, period, from, to]);

  async function fileBlob(formato: string): Promise<{ blob: Blob; name: string }> {
    const response = await fetcher(params(formato));
    if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body?.message || 'Não foi possível gerar o arquivo.'); }
    const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? `extrato.${formato}`;
    return { blob: await response.blob(), name };
  }
  async function download(formato: 'pdf' | 'xlsx' | 'csv') {
    setBusy(formato); setError('');
    try {
      const { blob, name } = await fileBlob(formato);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = name; document.body.appendChild(anchor); anchor.click(); anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Não foi possível gerar o arquivo.'); }
    finally { setBusy(''); }
  }

  const button = variant === 'admin' ? 'admin-button admin-button-small' : 'button button-small';
  const field = variant === 'admin' ? undefined : 'statement-field';
  const summary = data ? Object.entries(data.resumo).filter(([key]) => SUMMARY[key]) : [];
  return <section className={variant === 'admin' ? 'statement-panel' : 'affiliate-table-card statement-panel'}>
    {review&&<ReportReview downloadError={error} url={params()} busy={!!busy} download={download} fetcher={fetcher} close={()=>setReview(false)}/>}
    {preview && <PdfPreview title={title} filename="extrato.pdf" load={async () => (await fileBlob('pdf')).blob} onClose={() => setPreview(false)} />}
    <div className="statement-head">
      <strong>{title}</strong>
      <div className="statement-filters">
        <select className={field} value={period} onChange={(event) => setPeriod(event.target.value)} aria-label="Período">{PERIOD_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        {period === 'datas' && <><input className={field} type="date" value={from} onChange={(event) => setFrom(event.target.value)} aria-label="De" /><input className={field} type="date" value={to} onChange={(event) => setTo(event.target.value)} aria-label="Até" /></>}
        <select className={field} value={situation} onChange={(event) => setSituation(event.target.value)} aria-label="Situação">{SITUATIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      </div>
      <div className="statement-actions">
        <button type="button" className={`${button}${variant === 'admin' ? ' admin-button-primary' : ''}`} disabled={!data || loading} onClick={() => setPreview(true)}>Ver e imprimir</button>
        <button type="button" className={button} disabled={loading||!!busy} onClick={()=>setReview(true)}>Conferir dados</button>
        <button type="button" className={button} disabled={Boolean(busy)} onClick={() => void download('pdf')}>{busy === 'pdf' ? 'Gerando…' : 'PDF'}</button>
        <button type="button" className={button} disabled={Boolean(busy)} onClick={() => void download('xlsx')}>{busy === 'xlsx' ? 'Gerando…' : 'Planilha (Excel)'}</button>
        <button type="button" className={button} disabled={Boolean(busy)} onClick={() => void download('csv')}>{busy === 'csv' ? 'Gerando…' : 'CSV'}</button>
      </div>
    </div>
    {error && <p className="form-message form-error" role="alert">{error}</p>}
    {loading && !data && <p className="muted" role="status">Carregando…</p>}
    {data && <>
      {summary.length > 0 && <dl className="statement-summary">{summary.map(([key, value]) => <div key={key}><dt>{SUMMARY[key]![0]}</dt><dd>{SUMMARY[key]![1] === 'money' ? money(Number(value)) : value}</dd></div>)}</dl>}
      {data.linhas.length === 0 ? <p className="muted">Nada neste período.</p> : <div className="statement-table"><table>
        <thead><tr>{data.colunas.map((column) => <th key={column.key} className={column.type === 'money' || column.type === 'int' ? 'is-number' : undefined}>{column.header}</th>)}</tr></thead>
        <tbody>{data.linhas.map((row, index) => <tr key={index}>{data.colunas.map((column) => <td key={column.key} data-label={column.header} className={column.type === 'money' || column.type === 'int' ? 'is-number' : undefined}>{cell(column, row[column.key])}</td>)}</tr>)}</tbody>
      </table></div>}
      {data.total >= 500 && <p className="muted">Mostrando as 500 mais recentes. O PDF e a planilha trazem todas.</p>}
    </>}
  </section>;
}
