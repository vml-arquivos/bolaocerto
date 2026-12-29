'use client';
import { useState, useEffect } from 'react';
import { ReviewDialog } from './review-dialog';
import css from './review.module.css';
import { formatBRL } from '../lib/format';
import { Pager, SearchBox, usePagedSearch } from './doc-actions';
type Format = 'pdf' | 'xlsx' | 'csv';
type Column = { key: string; header: string; type?: string };
type Row = Record<string, unknown>;
type Metric = { label: string; value: string };
type Preview = {
  title: string;
  filters: string[];
  kpis?: Metric[];
  sections: { title: string; description?: string; columns: Column[]; rows: Row[]; kpis?: Metric[] }[];
};
const names = { pdf: 'PDF', xlsx: 'Planilha Excel', csv: 'CSV' };
const cell = (v: unknown, c: Column) => {
  if (v == null || v === '') return '—';
  if (c.type === 'money' && typeof v === 'number') return formatBRL(v);
  if (c.type === 'date' && Number.isFinite(Date.parse(String(v))))
    return new Date(String(v)).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  return String(v);
};
function ReviewTable({ data }: { data: Preview }) {
  const [idx, setIdx] = useState(0);
  const section = data.sections[idx];
  return (
    <>
      <h3>{data.title}</h3>
      <p>{data.filters.join(' · ') || 'Sem filtros adicionais'}</p>
      {data.sections.length > 1 && (
        <div className={css.bar}>
          <label>
            Seção{' '}
            <select value={idx} onChange={(e) => setIdx(Number(e.target.value))}>
              {data.sections.map((s, i) => (
                <option key={i} value={i}>
                  {s.title} ({s.rows.length})
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {section && <Section key={idx} section={section} metrics={data.kpis} />}
    </>
  );
}
function Section({ section, metrics }: { section: Preview['sections'][number]; metrics?: Metric[] }) {
  const { columns, rows } = section;
  const page = usePagedSearch(rows, (r) => columns.map((c) => cell(r[c.key], c)).join(' '), 25);
  return (
    <>
      <dl className={css.fields}>
        {[...(metrics ?? []), ...(section.kpis ?? [])].map((m, i) => (
          <div key={i}>
            <dt>{m.label}</dt>
            <dd>{m.value}</dd>
          </div>
        ))}
      </dl>
      <strong>
        {section.title} · {rows.length} linhas
      </strong>
      <p>{section.description}</p>
      <SearchBox
        value={page.query}
        onChange={page.setQuery}
        placeholder="Localizar na prévia (sem alterar o arquivo)"
      />
      <div className={css.scroll} tabIndex={0}>
        <table>
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th key={i}>{c.header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {page.visible.map((r, i) => (
              <tr key={i}>
                {columns.map((c, j) => (
                  <td key={j}>{cell(r[c.key], c)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!page.total && <p>Nenhuma linha encontrada.</p>}
      </div>
      <Pager {...page} onPage={page.setPage} />
    </>
  );
}
export function ReportReview({
  downloadError,
  url,
  fetcher,
  download,
  busy,
  close,
}: {
  downloadError?:string;
  url: string;
  fetcher: (path: string) => Promise<Response>;
  download: (f: Format) => Promise<void>;
  busy: boolean;
  close: () => void;
}) {
  const [format, setFormat] = useState<Format>('pdf'),
    [data, setData] = useState<Preview | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    const path = new URL(url, location.origin);
    path.searchParams.set('formato', format);
    path.searchParams.set('previa', '1');
    void fetcher(path.pathname + path.search)
      .then(async (res) => {
        const d = await res.json();
        if (!res.ok || !d.preview) throw new Error(d.message || 'Não foi possível carregar a prévia.');
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [url, format, fetcher]);
  return (
    <ReviewDialog title="Conferir antes de gerar" close={close}>
      <div className={css.bar}>
        {(Object.keys(names) as Format[]).map((f) => (
          <button
            type="button"
            key={f}
            className="admin-button"
            disabled={busy}
            aria-pressed={format === f}
            onClick={() => {
              if (f !== format) {
                setData(null);
                setFormat(f);
              }
            }}
          >
            {names[f]}
          </button>
        ))}
        <button
          type="button"
          className="admin-button admin-button-primary"
          disabled={!data || busy}
          onClick={() => void download(format)}
        >
          {busy ? 'Gerando…' : 'Gerar e baixar ' + names[format]}
        </button>
      </div>
      <small>
        Prévia dos dados. A diagramação final pode variar. O arquivo consulta novamente os mesmos filtros ao gerar.
      </small>
      {downloadError&&<p role="alert">{downloadError}</p>}
      {error ? (
        <p role="alert">{error}</p>
      ) : data ? (
        <ReviewTable data={data} />
      ) : (
        <p role="status">Conferindo dados…</p>
      )}
    </ReviewDialog>
  );
}
