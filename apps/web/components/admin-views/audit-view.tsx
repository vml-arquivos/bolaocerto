'use client';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { fetchAdmin, SectionHeading, Panel, Empty, money, type RecordValue, type PagePayload } from './shared';
import { poolCode } from '../../lib/pool-code';
import styles from './history.module.css';

export const stamp = (v: string) =>
  new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'medium' });
const blank = {
  busca: '',
  pessoa: '',
  pagamento: '',
  de: '',
  ate: '',
  status: '',
  entidade: '',
  origem: '',
  situacao: '',
};
type Filters = typeof blank;
function Snapshot({ row }: { row: RecordValue }) {
  const prev = row.payloadAntes ?? {},
    next = row.payloadDepois ?? {};
  const changes = Object.keys({ ...prev, ...next }).filter(
    (k) => JSON.stringify(prev[k]) !== JSON.stringify(next[k]),
  );
  return (
    <section>
      <p>
        Evento <code>{row.id}</code> · {row.entidade} <code>{row.entidadeId}</code>
      </p>
      {row.atorId && (
        <p>
          Responsável <code>{row.atorId}</code>
        </p>
      )}
      {row.cotaId && (
        <p>
          Cota <code>{row.cotaId}</code> · {row.quantidade} un. · Venda por {row.vendedor ?? 'sem afiliado vinculado'}
        </p>
      )}
      {row.bolaoId && (
        <p>
          Bolão <code>{row.bolaoId}</code>
        </p>
      )}
      {row.pagamentoId && (
        <p>
          Pagamento <code>{row.pagamentoId}</code> · Transação <code>{row.transacao ?? '—'}</code>
        </p>
      )}
      <p>
        {row.payloadAntes && row.payloadDepois ? 'Campos alterados' : 'Campos registrados'} ·{' '}
        {changes.join(', ') || 'Sem diferenças visíveis'}
      </p>
      <div className={styles.split}>
        {['Antes', 'Depois'].map((label, i) => (
          <div key={label}>
            <strong>{label}</strong>
            <pre>{JSON.stringify(i ? row.payloadDepois : row.payloadAntes, null, 2) ?? '—'}</pre>
          </div>
        ))}
      </div>
    </section>
  );
}
export function AuditView() {
  const params = useSearchParams();
  const initial = { ...blank, busca: params.get('registro') ?? '' };
  const [draft, setDraft] = useState(initial),
    [query, setQuery] = useState({ filters: initial, page: 1 });
  const [data, setData] = useState<PagePayload | null>(null),
    [error, setError] = useState('');
  const [previous, setPrevious] = useState<typeof query | null>(null);
  const apply = (filters: Filters, page = 1) => {
    setData(null);
    setError('');
    setDraft(filters);
    setQuery({ filters, page });
  };
  useEffect(() => {
    let active = true;
    const search = new URLSearchParams({ page: String(query.page), pageSize: '25' });
    for (const [key, value] of Object.entries(query.filters)) if (value.trim()) search.set(key, value.trim());
    void fetchAdmin('/api/v1/admin/auditoria?' + search, { cache: 'no-store' })
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [query]);
  const input = (key: keyof Filters, label: string, placeholder = '', type = 'search') => (
    <label className="admin-field">
      {label}
      <input
        type={type}
        maxLength={key === 'entidade' ? 80 : key === 'pagamento' ? 120 : 180}
        placeholder={placeholder}
        value={draft[key]}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <div className={styles.page}>
      <SectionHeading title="Histórico" />
      <Panel
        title="Investigar atividade"
        description="Horário de Brasília · As datas incluem o dia inteiro. Os filtros são combinados."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPrevious(null);
            apply(draft);
          }}
        >
          <div className={styles.grid}>
            {input('busca', 'Buscar nos registros', 'ID, código BL, concurso ou rota')}
            {input('pessoa', 'Pessoa', 'Responsável, comprador, titular ou vendedor')}
            {input('pagamento', 'Pagamento', 'ID, transação, Pix ou provedor')}
            {input('de', 'De', '', 'date')}
            {input('ate', 'Até', '', 'date')}
            {input('entidade', 'Entidade', 'pagamento, cota, bolao…')}
            {input('status', 'Evento', 'criado, confirmado, api.post…')}
            {input('situacao', 'Status no evento', 'pendente, confirmado…')}
            <label className="admin-field">
              Responsável
              <select value={draft.origem} onChange={(e) => setDraft({ ...draft, origem: e.target.value })}>
                <option value="">Todos</option>
                <option value="pessoa">Pessoa identificada</option>
                <option value="sistema">Sistema / sem ator</option>
              </select>
            </label>
          </div>
          <div className={styles.actions}>
            <button className="admin-button admin-button-primary">Pesquisar</button>
            <button
              type="button"
              className="admin-button"
              onClick={() => {
                setPrevious(null);
                apply(blank);
              }}
            >
              Limpar filtros
            </button>
            {previous && (
              <button
                type="button"
                className="admin-button"
                onClick={() => {
                  apply(previous.filters, previous.page);
                  setPrevious(null);
                }}
              >
                Voltar à pesquisa
              </button>
            )}
          </div>
        </form>
      </Panel>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p role="status">Consultando histórico…</p>
      ) : (
        <Panel
          title={(data.pagination?.total ?? 0) + ' eventos'}
          description="Mais recentes primeiro. Vínculos e nomes refletem o cadastro atual. Abra um evento para comparar os dados registrados."
        >
          {!data.items?.length && <Empty title="Nenhum evento encontrado" />}
          {data.items?.map((r) => (
            <article className={styles.event} key={r.id}>
              <details>
                <summary>
                  <time>{stamp(r.criadoEm)}</time> <strong>{r.evento}</strong> ·{' '}
                  {r.autor ?? (r.atorId ? 'Ator sem nome' : 'Sistema / sem ator')}{' '}
                  {r.situacao && <span className="status-chip">{r.situacao}</span>}
                  {r.payloadDepois?.rota && (
                    <div>
                      {r.payloadDepois.rota} · HTTP {r.payloadDepois.codigoHttp}
                    </div>
                  )}
                  <div>
                    {r.comprador ?? r.alvo}{' '}
                    {r.bolaoId && (
                      <b>
                        {poolCode(r.bolaoId)} · {r.modalidade} #{r.concurso}
                      </b>
                    )}{' '}
                    {r.pagamentoId && (
                      <>
                        {' '}
                        · {r.metodo} {money(r.valor)} · Pagamento atual <b>{r.atual}</b>
                      </>
                    )}
                  </div>
                  <small>
                    {r.entidade} · {r.entidadeId} · Ver detalhes
                  </small>
                </summary>
                <Snapshot row={r} />
              </details>
              <button
                type="button"
                className="admin-button admin-button-small"
                onClick={() => {
                  if (!previous) setPrevious(query);
                  apply({ ...blank, busca: r.pagamentoId ?? r.entidadeId });
                }}
              >
                {r.pagamentoId ? 'Histórico do pagamento' : 'Mesmo registro'}
              </button>
            </article>
          ))}
          <div className={styles.actions}>
            <button
              className="admin-button"
              disabled={query.page <= 1}
              onClick={() => apply(query.filters, query.page - 1)}
            >
              Anterior
            </button>{' '}
            Página {query.page} de {data.pagination?.pages || 1}
            <button
              className="admin-button"
              disabled={query.page >= (data.pagination?.pages ?? 0)}
              onClick={() => apply(query.filters, query.page + 1)}
            >
              Próxima
            </button>
          </div>
        </Panel>
      )}
    </div>
  );
}
