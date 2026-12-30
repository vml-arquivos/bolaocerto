'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { useCanOpen } from './staff-gate';
import { api, brl, dateTime, modalityNames, type Rec } from './admin-ui';
import { poolCode } from '../lib/pool-code';
import { SaleReview } from './sale-review';
import css from './monitor.module.css';

export function SaleFinder() {
  const can = useCanOpen();
  const [term, setTerm] = useState(''),
    [searched, setSearched] = useState('');
  const [state, setState] = useState<Rec | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const request = useRef(0);
  async function find(value: string, page = 1) {
    const id = ++request.current;
    setSearched(value);
    setBusy(true);
    setError('');
    setState(null);
    try {
      const params = new URLSearchParams({ busca: value, page: String(page), pageSize: '5', ordem: 'recentes' });
      const r = await api('/api/v1/admin/recebimentos?' + params, { cache: 'no-store' });
      if (request.current === id) setState(r);
    } catch (e) {
      if (request.current === id) setError(e instanceof Error ? e.message : 'Falha ao pesquisar.');
    } finally {
      if (request.current === id) setBusy(false);
    }
  }
  function reset() {
    request.current++;
    setState(null);
    setBusy(false);
    setSearched('');
    setTerm('');
    setError('');
  }
  if (!can('recebimentos') && !can('controle')) return null;
  return (
    <section className={css.panel} aria-label="Consulta rápida">
      <h2>Consulta rápida</h2>
      {can('recebimentos') && (
        <>
          <form
            className={css.tools}
            onSubmit={(e) => {
              e.preventDefault();
              if (term.trim().length >= 2) void find(term.trim());
            }}
          >
            <input
              aria-label="Localizar venda"
              type="search"
              placeholder="Comprador, afiliado, código BL, recibo ou transação"
              value={term}
              maxLength={140}
              onChange={(e) => {
                if (!e.target.value) reset();
                else setTerm(e.target.value);
              }}
            />
            <button className="admin-button admin-button-primary" disabled={busy || term.trim().length < 2}>
              {busy ? 'Buscando…' : 'Localizar venda'}
            </button>
            {(term || searched) && (
              <button type="button" className="admin-button" onClick={reset}>
                Limpar
              </button>
            )}
          </form>
          <small>
            Pesquisa de pagamentos em todo o período. Confira o titular e o valor antes de identificar uma venda.
          </small>
          {error && <p role="alert">{error}</p>}
          {state && (
            <div className={css.results}>
              <strong role="status">
                {state.pagination.total} resultado(s) para “{searched}”
              </strong>
              {state.items.map((p: Rec) => (
                <article key={p.id} className={css.result}>
                  <div>
                    <strong>{p.cota.comprador?.nome ?? p.cota.titularNome}</strong>
                    <small>
                      {modalityNames[p.cota.bolao.concurso.modalidade]} #{p.cota.bolao.concurso.numeroConcurso} ·{' '}
                      {poolCode(p.cota.bolaoId)} · {p.cota.quantidade} cota(s)
                    </small>
                    <small>
                      {dateTime(p.criadoEm)} · {p.metodo} · {p.status}
                      {p.status === 'confirmado' ? ' · Recibo BL-' + p.cotaId.slice(0, 8).toUpperCase() : ''}
                    </small>
                  </div>
                  <strong>{brl(p.valorBruto)}</strong>
                  <SaleReview row={p} kind="payment" />
                  {can('controle') && (
                    <Link
                      className="admin-button admin-button-small"
                      href={'/admin?view=controle&bolao=' + p.cota.bolaoId}
                    >
                      Abrir bolão
                    </Link>
                  )}
                </article>
              ))}
              {state.pagination.pages > 1 && (
                <div className={css.bar}>
                  <button
                    disabled={state.pagination.page <= 1}
                    onClick={() => void find(searched, state.pagination.page - 1)}
                  >
                    Anterior
                  </button>
                  {state.pagination.page} de {state.pagination.pages}
                  <button
                    disabled={state.pagination.page >= state.pagination.pages}
                    onClick={() => void find(searched, state.pagination.page + 1)}
                  >
                    Próxima
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
      <div className={css.tools}>
        {can('controle') && (
          <Link href="/admin?view=controle" className="admin-button">
            Conferir pendências por bolão
          </Link>
        )}
        {can('relatorios') && (
          <Link className="admin-button" href="/admin?view=relatorios&aba=recibos">
            Consultar recibos
          </Link>
        )}
      </div>
    </section>
  );
}
