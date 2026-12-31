'use client';
import { useRef, useState } from 'react';
import { api, modalityNames } from './admin-ui';
import { SheetActions } from './person-sheet';
import { DocActions } from './doc-actions';
import { poolCode } from '../lib/pool-code';
import { matchesSheet } from '../lib/pool-sheet';
import styles from './control360.module.css';

type Hit = {
  kind: string;
  title: string;
  pool?: string;
  share?: string;
  user?: string;
  record?: string;
  file?: string;
};
type ResponseData = { results: Hit[]; limited: boolean };
type Operational = {
  items: { id: string; concurso: number; modalidade: string; teste: boolean; arquivado: boolean }[];
};
export function UniversalSearch({ full, canSheet }: { full: boolean; canSheet: boolean }) {
  const [term, set] = useState(''),
    [error, fail] = useState(''),
    [busy, load] = useState(false);
  const [data, show] = useState<ResponseData | null>(null);
  const seq = useRef(0);
  function reset() {
    seq.current++;
    show(null);
    fail('');
    set('');
    load(false);
  }
  const [page, setPage] = useState(1);
  async function run(next = 1) {
    const q = term.trim(),
      token = ++seq.current;
    show(null);
    fail('');
    load(true);
    try {
      let result: ResponseData;
      if (full) {
        result = await api<ResponseData>('/api/v1/admin/pendencias/busca', {
          method: 'POST',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ termo: q, pagina: next }),
        });
      } else {
        const { items } = await api<Operational>('/api/v1/admin/pendencias', { cache: 'no-store' });
        const found = items.filter((p) =>
          /^#?\d+$/.test(q)
            ? Number(q.replace('#', '')) === p.concurso
            : matchesSheet(q, [poolCode(p.id), p.id, p.modalidade, modalityNames[p.modalidade]]),
        );
        result = {
          limited: found.length > next * 40,
          results: found.slice((next - 1) * 40, next * 40).map((p) => ({
            kind: 'Bolões',
            pool: p.id,
            title:
              poolCode(p.id) +
              ' · ' +
              (modalityNames[p.modalidade] ?? p.modalidade) +
              ' #' +
              p.concurso +
              (p.teste ? ' · Teste' : '') +
              (p.arquivado ? ' · Arquivado' : ''),
          })),
        };
      }
      if (seq.current === token) {
        setPage(next);
        show(result);
      }
    } catch (e) {
      if (seq.current === token) fail(e instanceof Error ? e.message : 'Consulta indisponível.');
    } finally {
      if (seq.current === token) load(false);
    }
  }
  return (
    <details
      className={styles.box}
      onToggle={(e) => {
        if (!e.currentTarget.open) reset();
      }}
    >
      <summary>
        {full
          ? 'Busca universal'
          : 'Localizar bolão'}
      </summary>
      <p>
        {full
          ? 'Pessoas, bolões, cotas, pagamentos e documentos. Até 12 por categoria e página.'
          : 'Código BL, modalidade ou concurso. Até 40 por página, sem dados pessoais.'}
      </p>
      {full && <details><summary>O que posso buscar?</summary>
        <p>Nome, telefone, CPF, e-mail, afiliado, lotérica, código BL, concurso, cota, recibo, ID de pagamento, transação Pix, arquivo ou evento.</p>
      </details>}
      <form
        className={styles.row}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && term.trim().length >= 3) void run();
        }}
      >
        <input
          type="search"
          aria-label="Pesquisar no painel"
          autoComplete="off"
          placeholder="Ex. #3100 ou código BL"
          value={term}
          minLength={3}
          maxLength={110}
          onChange={(e) => {
            reset();
            set(e.target.value);
          }}
        />
        <button className="admin-button admin-button-primary" disabled={busy || term.trim().length < 3}>
          {busy ? 'Buscando…' : 'Pesquisar no painel'}
        </button>
        <button type="button" className="admin-button" onClick={reset}>
          Limpar
        </button>
      </form>
      {error && (
        <p role="alert" className={styles.problem}>
          {error}
        </p>
      )}
      {data && (
        <>
          <p role="status">
            {data.results.length
              ? data.results.length===1 ? '1 resultado exibido' : data.results.length + ' resultados exibidos'
              : 'Nenhum resultado. Revise o termo ou o identificador.'}{' '}
            Página {page}
          </p>
          {(page > 1 || data.limited) && (
            <div className={styles.row}>
              <button
                type="button"
                className="admin-button"
                disabled={page === 1}
                onClick={() => void run(page - 1)}
              >
                Anterior
              </button>
              <button
                type="button"
                className="admin-button"
                disabled={!data.limited}
                onClick={() => void run(page + 1)}
              >
                Próxima
              </button>
            </div>
          )}
          <div className={styles.list}>
            {Array.from(new Set(data.results.map((r) => r.kind))).map((kind) => (
              <section key={kind}>
                <h3>{kind}</h3>
                {data.results
                  .filter((r) => r.kind === kind)
                  .map((r, i) => (
                    <div className={styles.item} key={i}>
                      <span>{r.title}</span>
                      {r.pool && canSheet && (
                        <a
                          href={
                            '/admin?view=controle&bolao=' +
                            r.pool +
                            (r.share ? '&cota=' + r.share : '') +
                            (r.file ? '&foco=prova' : '')
                          }
                        >
                          {r.share ? 'Localizar cota' : 'Abrir bolão'}
                        </a>
                      )}
                      {full && r.user && <SheetActions id={r.user} />}
                      {full && r.file && (
                        <DocActions
                          name="anexo"
                          path={'/api/v1/anexos/' + r.file + '/arquivo'}
                          share={false}
                        />
                      )}
                      {full && r.record && (
                        <a href={'/admin?view=auditoria&registro=' + r.record}>Histórico</a>
                      )}
                    </div>
                  ))}
              </section>
            ))}
          </div>
        </>
      )}
    </details>
  );
}
