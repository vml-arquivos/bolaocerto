'use client';
import Link from 'next/link';
import { useState, useEffect, useCallback, useRef } from 'react';
import { api, dateTime, modalityNames, type Rec } from './admin-ui';
import { useCanOpen } from './staff-gate';
import { poolCode } from '../lib/pool-code';
import { actions, classify } from '../lib/monitor';
import { drawLabel, proofLabel, matchesSheet } from '../lib/pool-sheet';
import css from './monitor.module.css';

const guidance: Record<string, string> = {
  divergencias: 'Confira a cota e o pagamento antes de dar baixa. Verifique o recibo após a confirmação.',
  fiscal: 'Confira a emissão e a resposta da prefeitura antes de tentar emitir novamente.',
  vencidas: 'Verifique se houve pagamento antes de liberar qualquer reserva.',
  jogos: 'Cadastre os jogos e confira as dezenas antes do envio à lotérica.',
  registro: 'Confira o bilhete na lotérica e confirme o registro somente com evidência.',
  prova: 'Anexe o comprovante de aposta e confira se os participantes podem visualizá-lo.',
  hora: 'A data importada indica meia-noite. Confira a hora na fonte oficial antes de ajustar o limite.',
  visibilidade: 'Confira concurso, dezenas e dados pessoais do arquivo antes de autorizar a visualização pelos cotistas.',
  horario: 'Valide data, hora e fuso do concurso. O limite precisa vir antes do sorteio.',
};
const levels = ['Urgente', 'Atenção', 'A fazer'];
const names = { reservas: 'Expiração de reservas', conciliacao: 'Conciliação de pagamentos' };
const states = {
  normal: 'Em dia', aguardando: 'Aguardando primeira execução', falha: 'Falha na execução',
  parcial: 'Execução com erros', atrasada: 'Sem execução recente',
  desativada: 'Desativada', indisponivel: 'Monitor indisponível',
};
type Routine = { id: keyof typeof names; estado: keyof typeof states; intervaloMin: number;
  ultimaExecucao: string | null; ultimoSucesso: string | null; erros: number };
type Data = { rotinas?: Routine[]; atualizadoEm: string; items: Rec[] };

export function PendingView({ compact = false }: { compact?: boolean }) {
  const [mine, setMine] = useState(false);
  const can = useCanOpen();
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(true),
    [error, setError] = useState('');
  const [term, search] = useState(''),
    [scope, setScope] = useState('todos'),
    [category, setCategory] = useState(''),
    [priority, setPriority] = useState(-1);
  const [limit, show] = useState(20);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    setBusy(true);
    try {
      const result = await api<Data>('/api/v1/admin/pendencias', { cache: 'no-store' });
      if (seq.current === n) {
        setData(result);
        setError('');
      }
    } catch {
      if (seq.current === n) setError('Falha ao consultar pendências. Tente atualizar novamente.');
    } finally {
      if (seq.current === n) setBusy(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const check = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const timer = setInterval(check, 300000);
    document.addEventListener('visibilitychange', check);
    return () => {
      seq.current++;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [load]);
  useEffect(() => show(20), [term, scope, category, priority, mine]);
  const reset = () => {
    setMine(false);
    search('');
    setScope('todos');
    setCategory('');
    setPriority(-1);
  };
  const allJobs = (data?.items ?? [])
    .flatMap((p) =>
      classify({ ...p, cotasPagas: p.temVenda ? 1 : 0 }, Date.parse(data!.atualizadoEm)).map((reason) => ({
        ...reason,
        p,
      })),
    )
    .sort(
      (a, b) =>
        Number(b.p.minha === true) - Number(a.p.minha === true) ||
        a.priority - b.priority ||
        Date.parse(a.p.corte) - Date.parse(b.p.corte) ||
        a.p.id.localeCompare(b.p.id),
    );
  const teamUrgent = allJobs.filter(j=>j.priority===0);
  const jobs=allJobs.filter(({p})=>
    (scope==='todos'||(scope==='reais'?!p.teste&&!p.arquivado:scope==='teste'?p.teste:p.arquivado))&&
    matchesSheet(term,[p.id,poolCode(p.id),p.concurso,p.modalidade,modalityNames[p.modalidade]]));
  const own = jobs.filter((j) => j.p.minha);
  const routines = data?.rotinas ?? [];
  const alerts = routines.filter(r => !['normal', 'aguardando'].includes(r.estado));
  const warning = alerts.map(r => names[r.id] + ' · ' + states[r.estado]).join(' / ');
  if (compact) {
    const first = jobs[0];
    if (!first && !error && !warning) return null;
    const urgent = jobs.filter((j) => j.priority === 0).length;
    return (
      <Link href="/admin?view=pendencias" className={css.callout} data-urgent={urgent > 0 || !!warning}>
        <span aria-hidden="true">!</span>
        <div>
          <strong>
            {error
              ? 'Conferir pendências'
              : !first ? 'Verificar rotinas automáticas' : own.length
                ? 'Você tem ' + own.length + ' pendência(s)'
                : 'Pendências da equipe · ' + jobs.length}
          </strong>
          {warning && <small>{warning}</small>}
          {first && (
            <small>
              {poolCode(first.p.id)} · {first.label}
              {own.length ? ' · ' + jobs.length + ' no total' : ''}
              {urgent ? ' · ' + urgent + ' urgente(s) na equipe' : ''}
            </small>
          )}
        </div>
        <b>Ver pendências ›</b>
      </Link>
    );
  }
  const themed = (mine ? own : jobs).filter((j) => !category || j.key === category);
  const visible = themed.filter((j) => priority < 0 || priority === j.priority);
  const canSheet =
    can('controle') && ['relatorios', 'financeiro', 'notas-fiscais', 'comissoes'].some((k) => can(k));
  return (
    <>
      <div className="admin-page-heading">
        <h1>Pendências</h1>
        <button className="admin-button" disabled={busy} onClick={() => void load()}>
          {busy ? 'Atualizando…' : 'Atualizar'}
        </button>
      </div>
      {error && (
        <p role="alert" className={css.problem}>
          {error} {data && 'Exibindo a última consulta.'}
        </p>
      )}
      {routines.length > 0 && (
        <section className={css.panel} aria-label="Rotinas automáticas">
          <h2>Rotinas automáticas</h2>
          {routines.map(r => (
            <div key={r.id} className={alerts.includes(r) ? css.problem : undefined}>
              <strong>{names[r.id]} · {states[r.estado]}</strong>
              <div>Intervalo de {r.intervaloMin} min · Última execução {dateTime(r.ultimaExecucao)}
                {r.erros > 0 && ' · Itens com erro na última execução ' + r.erros}</div>
              <small>Último sucesso {dateTime(r.ultimoSucesso)} (Brasília)</small>
            </div>
          ))}
          {warning && <p role="alert">Acione a equipe técnica para verificar a configuração e os logs da API.
            Confira o pagamento no provedor antes de liberar cotas ou dar baixa.</p>}
        </section>
      )}
      {data && (
        <section className={css.panel} aria-label="Pendências da equipe">
          <h2>O que fazer agora</h2>
          {teamUrgent.length>0&&<button className={css.callout} data-urgent="true" onClick={()=>{reset();setPriority(0)}}>
            <span aria-hidden="true">!</span><div><strong>Urgências da equipe · {teamUrgent.length}</strong>
            <small>{poolCode(teamUrgent[0]!.p.id)} · {teamUrgent[0]!.label}</small></div><b>Ver urgências ›</b>
          </button>}
          <div className={css.bar}>
            <button aria-pressed={!mine} onClick={() => setMine(false)}>
              Toda a equipe <b>{jobs.length}</b>
            </button>
            <button
              aria-pressed={mine}
              onClick={() => {
                setMine(true);
                setPriority(-1);
                setCategory('');
              }}
            >
              Minhas pendências <b>{own.length}</b>
            </button>
          </div>
          <small>Os bolões criados por você aparecem primeiro. A equipe também pode acompanhar e ajudar.</small>
          <p>
            Uma tarefa por assunto e bolão. A lista é recalculada após as correções, a cada 5 minutos ou ao
            atualizar.
          </p>
          <small>Última consulta em {dateTime(data.atualizadoEm)} · Horário de Brasília</small>
          <div className={css.tools}>
            <input
              type="search"
              placeholder="Código BL, concurso ou modalidade"
              aria-label="Buscar bolão"
              value={term}
              onChange={(e) => search(e.target.value)}
            />
            <select aria-label="Cadastros" value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="todos">Todos os bolões</option>
              <option value="reais">Sem testes e arquivados</option>
              <option value="teste">Testes</option>
              <option value="arquivo">Arquivados</option>
            </select>
            <select
              aria-label="Assunto"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setPriority(-1);
              }}
            >
              <option value="">Todos os assuntos ({jobs.length})</option>
              {actions.map(([key, label]) => (
                <option key={key} value={key}>
                  {label} ({jobs.filter((j) => j.key === key).length})
                </option>
              ))}
            </select>
            <button className="admin-button" onClick={reset}>
              Limpar filtros
            </button>
          </div>
          <div className={css.bar}>
            <button aria-pressed={priority === -1} onClick={() => setPriority(-1)}>
              Todas <b>{themed.length}</b>
            </button>
            {levels.map((name, i) => (
              <button key={name} aria-pressed={priority === i} onClick={() => setPriority(priority === i ? -1 : i)}>
                {name} <b>{themed.filter((j) => j.priority === i).length}</b>
              </button>
            ))}
          </div>
          <p role="status">
            {visible.length
              ? visible.length + ' pendência(s) em ' + new Set(visible.map((j) => j.p.id)).size + ' bolão(ões)'
              : 'Nenhuma pendência nesta seleção.'}
          </p>
          {visible.slice(0, limit).map(({ p, key, label, priority: level }) => {
            const target =
              key === 'horario' || key === 'hora'
                ? 'concursos'
                : key === 'fiscal'
                  ? 'notas-fiscais'
                  : key === 'prova' || key === 'visibilidade'
                    ? 'comprovantes'
                    : key === 'registro'
                      ? 'operacao'
                      : key === 'jogos'
                        ? 'jogos'
                        : key === 'divergencias'
                          ? 'recebimentos'
                          : 'cotas';
            const destinations: Record<string, string> = {
              concursos: 'Concursos',
              'notas-fiscais': 'Notas fiscais',
              comprovantes: 'Comprovantes',
              operacao: 'Operação',
              jogos: 'Jogos',
              recebimentos: 'Recebimentos',
              cotas: 'Cotas',
            };
            return (
              <article key={p.id + key} className={css.result}>
                <div>
                  <strong className={css.priority} data-level={level}>
                    {levels[level]}
                  </strong>{' '}
                  <strong>{label}</strong>
                  <small>
                    <b>
                      {p.minha
                        ? 'Sua pendência · Você criou este bolão'
                        : 'Responsável · ' + (p.responsavel || 'Equipe administrativa')}
                    </b>
                  </small>
                  <p>
                    <b>{poolCode(p.id)}</b> · {modalityNames[p.modalidade] ?? p.modalidade} #{p.concurso} ·{' '}
                    {p.status}
                    {p.teste ? ' · Teste' : ''}
                    {p.arquivado ? ' · Arquivado' : ''}
                  </p>
                  <small>
                    Limite {dateTime(p.corte)} · Sorteio {drawLabel(p, dateTime)}
                  </small>
                  {key === 'fiscal' && (
                    <small>
                      {p.notasErro} com erro · {p.semNota} sem nota vinculada
                    </small>
                  )}
                  {['registro','prova','visibilidade'].includes(key) && (
                    <small>
                      {p.jogosCadastrados} jogo(s) · {p.registrado ? 'Registro confirmado' : 'Registro pendente'}
                      {p.temVenda ? ' · Há cotas pagas' : ''}<br />
                      {proofLabel(p)}
                    </small>
                  )}
                  <p>{guidance[key]}</p>
                </div>
                {canSheet && (
                  <Link
                    className="admin-button admin-button-primary"
                    href={'/admin?view=controle&bolao=' + p.id + '&foco=' + key}
                  >
                    Abrir ficha
                  </Link>
                )}
                {can(target) && (
                  <Link className="admin-button" href={'/admin?view=' + target}>
                    {destinations[target]}
                  </Link>
                )}
                {!canSheet && !can(target) && <small>Encaminhe o código BL ao responsável pela área.</small>}
              </article>
            );
          })}
          {visible.length > limit && (
            <button className="admin-button" onClick={() => show(limit + 20)}>
              Mostrar mais ({visible.length - limit})
            </button>
          )}
        </section>
      )}
    </>
  );
}
