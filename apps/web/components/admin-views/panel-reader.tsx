'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { SectionHeading, Panel, fetchAdmin, money, type RecordValue } from './shared';
import { startViewAs } from '../../lib/view-as';
import { poolCode } from '../../lib/pool-code';
import { stamp } from './audit-view';
import styles from './history.module.css';

const areas = [
  ['conta', 'Minha conta'],
  ['cliente', 'Cliente · Cotas'],
  ['afiliado', 'Afiliado · Vendas'],
  ['comissoes', 'Comissões'],
  ['carteira', 'Carteira'],
  ['contratos', 'Contratos'],
  ['grupos', 'Grupos'],
  ['boloes', 'Bolões criados'],
  ['loterica', 'Lotérica'],
  ['equipe', 'Administração e operação'],
] as const;
function useRead(url: string) {
  const [result, set] = useState<{ url: string; data?: RecordValue; error?: string }>({ url: '' });
  useEffect(() => {
    let active = true;
    if (url)
      void fetchAdmin(url, { cache: 'no-store' })
        .then((data) => {
          if (active) set({ url, data });
        })
        .catch((e) => {
          if (active) set({ url, error: e.message });
        });
    return () => {
      active = false;
    };
  }, [url]);
  return result.url === url ? result : { url };
}
function PanelContent({ id, mode }: { id: string; mode: string }) {
  const [page, setPage] = useState(1);
  const { data, error } = useRead(
    '/api/v1/admin/paineis/' + id + '?modalidade=' + mode + '&pageSize=10&page=' + page,
  );
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Abrindo painel…</p>;
  const u = data.user;
  return (
    <Panel title={u.nome} description={u.email + ' · ' + u.papel + ' · Consulta registrada no histórico'}>
      <p>
        Cadastro em {stamp(u.criadoEm)} · Verificação {u.statusKyc} · {u._count.cotasCompradas} registros de cotas
      </p>
      {u.afiliado && (
        <p>
          Afiliado {u.afiliado.codigoAfiliado} · {u.afiliado.statusAprovacao}
        </p>
      )}
      {u.lotericasOperadas.map((l: RecordValue) => (
        <p key={l.id}>
          {l.razaoSocial} · {l.statusContrato}
        </p>
      ))}
      <div className={styles.actions}>
        <Link className="admin-button" href={'/admin?view=auditoria&registro=' + id}>
          Histórico da conta
        </Link>
        {['cotista','afiliado'].includes(u.papel) && (
          <a className="admin-button admin-button-primary" href={'/admin/espelho/conta/'+id} target="_blank" rel="noopener noreferrer">Ver como cotista</a>
        )}
        {u.papel==='afiliado' && u.afiliado && (
          <a className="admin-button admin-button-primary" href={'/admin/espelho/afiliado/'+id} target="_blank" rel="noopener noreferrer">Ver como afiliado</a>
        )}
        {u.lotericasOperadas.filter((l: RecordValue)=>l.statusContrato==='ativo').length>1 && <p>Operador com mais de uma lotérica ativa. Confira os vínculos para liberar a supervisão.</p>}
        {u.lotericasOperadas.filter((l: RecordValue)=>l.statusContrato==='ativo').length===1 && (
          <a className="admin-button admin-button-primary" href={'/admin/espelho/loterica/'+id} target="_blank" rel="noopener noreferrer">Ver como lotérica</a>
        )}
        {mode === 'equipe' && (
          <button className="admin-button admin-button-primary" onClick={() => startViewAs(id)}>
            Ver painel da equipe em leitura
          </button>
        )}
      </div>
      {!['conta', 'equipe'].includes(mode) && !data.items.length && <p>Sem registros para esta área.</p>}
      {data.items.map((r: RecordValue) => {
        if (['comissoes', 'contratos', 'carteira', 'grupos'].includes(mode))
          return (
            <article className={styles.event} key={r.id}>
              <time>{stamp(r.criadoEm)}</time>
              <strong>{r.grupo?.nome ?? r.titulo ?? r.tipo ?? 'Comissão'}</strong> ·{' '}
              {r.status ?? r.grupo?.tipo ?? r.descricao}
              {mode === 'carteira' && <p>{money(r.valorCentavos / 100)}</p>}
              {mode === 'comissoes' && (
                <p>
                  {money(r.valor)} · Cota {r.cotaId}
                </p>
              )}
              {r.assinadoEm && <p>Assinado em {stamp(r.assinadoEm)}</p>}
              {r.pagoEm && <p>Pago em {stamp(r.pagoEm)}</p>}
            </article>
          );
        const pool = r.bolao ?? r;
        return (
          <article className={styles.event} key={r.id}>
            <strong>
              {poolCode(pool.id)} · {pool.concurso.modalidade} #{pool.concurso.numeroConcurso}
            </strong>{' '}
            · {pool.status}
            {r.bolao ? (
              <>
                <p>
                  {stamp(r.criadoEm)} · {r.comprador.nome} · {r.quantidade} cota(s) · {r.status}
                </p>
                {r.pagamento ? (
                  <p>
                    {r.pagamento.metodo} · {money(r.pagamento.valorBruto)} · {r.pagamento.status}{' '}
                    {r.pagamento.confirmadoEm && stamp(r.pagamento.confirmadoEm)}
                  </p>
                ) : (
                  <p>Sem pagamento vinculado</p>
                )}
                {mode === 'afiliado' && r.comissao && (
                  <p>
                    Comissão {money(r.comissao.valor)} · {r.comissao.status}
                  </p>
                )}
              </>
            ) : (
              <p>
                {r.cotasVendidas} de {r.totalCotas ?? 'ilimitadas'} cotas{' '}
                {r.lotericaEnviadoEm && ' · Enviado em ' + stamp(r.lotericaEnviadoEm)}
              </p>
            )}
            <details>
              <summary>Jogos e números ({pool.jogos.length})</summary>
              {pool.jogos.map((g: RecordValue) => (
                <p key={g.ordem}>
                  Jogo {g.ordem} · {g.numeros.map((n: number) => String(n).padStart(2, '0')).join(' ')} · {g.status}
                </p>
              ))}
            </details>
            <Link href={'/admin?view=auditoria&registro=' + (r.pagamento?.id ?? r.id)}>Consultar histórico</Link>
          </article>
        );
      })}
      {(page > 1 || data.more) && (
        <div className={styles.actions}>
          <button className="admin-button" disabled={page === 1} onClick={() => setPage(page - 1)}>
            Anterior
          </button>
          {page}
          <button className="admin-button" disabled={!data.more} onClick={() => setPage(page + 1)}>
            Próxima
          </button>
        </div>
      )}
    </Panel>
  );
}

export function PanelReader() {
  const [mode, setMode] = useState('conta'),
    [name, setName] = useState(''),
    [search, setSearch] = useState(''),
    [page, setPage] = useState(1),
    [id, setId] = useState('');
  const lottery = mode === 'loterica';
  const params = new URLSearchParams({ page: String(page), pageSize: '15' });
  if (search) params.set('busca', search);
  if (mode === 'afiliado' || mode === 'comissoes') params.set('papel', 'afiliado');
  if (mode === 'equipe') params.set('papel', 'equipe');
  const { data, error } = useRead('/api/v1/admin/' + (lottery ? 'lotericas' : 'usuarios') + '?' + params);
  const reset = (p = 1) => {
    setId('');
    setPage(p);
  };
  return (
    <div className={styles.page}>
      <SectionHeading title="Visualizar painéis" />
      <Panel
        title="Consultar como super admin"
        description="Escolha a conta e clique em Ver como para abrir o painel original em outra aba por 10 minutos. A consulta é somente leitura e fica registrada no histórico."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(name.trim());
            reset();
          }}
        >
          <div className={styles.grid}>
            <label className="admin-field">
              Área
              <select
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value);
                  reset();
                  setSearch('');
                  setName('');
                }}
              >
                {areas.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-field">
              {lottery ? 'Razão social ou CNPJ' : 'Nome ou e-mail'}
              <input type="search" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
          </div>
          <div className={styles.actions}>
            <button className="admin-button">Buscar</button>
            {data && (
              <>
                <button className="admin-button" type="button" disabled={page === 1} onClick={() => reset(page - 1)}>
                  Anterior
                </button>
                {page} de {data.pagination.pages || 1}
                <button
                  className="admin-button"
                  type="button"
                  disabled={page >= data.pagination.pages}
                  onClick={() => reset(page + 1)}
                >
                  Próxima
                </button>
              </>
            )}
          </div>
        </form>
        {error ? (
          <p role="alert">{error}</p>
        ) : !data ? (
          <p role="status">Carregando…</p>
        ) : (
          <label className="admin-field">
            Selecionar {lottery ? 'lotérica' : 'conta'}
            <select value={id} onChange={(e) => setId(e.target.value)}>
              <option value="">{data.items.length ? 'Escolha para visualizar' : 'Nenhum resultado'}</option>
              {data.items.map((r: RecordValue) => (
                <option
                  key={r.id}
                  value={lottery ? (r.usuarioOperacionalId ?? '') : r.id}
                  disabled={lottery && !r.usuarioOperacionalId}
                >
                  {lottery
                    ? r.razaoSocial + (r.usuarioOperacionalId ? '' : ' · sem operador')
                    : r.nome + ' · ' + r.email + ' · ' + r.papel}
                </option>
              ))}
            </select>
          </label>
        )}
      </Panel>
      {id && <PanelContent key={mode + id} id={id} mode={mode} />}
    </div>
  );
}
