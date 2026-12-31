'use client';
import { OwnerOperations } from './owner-operations';
import { Desk } from './desk';
import { NoticeDelay } from './notice-delay';
import { noticeMarker } from '../lib/notice-delay';
import Link from 'next/link';
import { useState, useEffect, useCallback, useRef } from 'react';
import { api, dateTime, modalityNames, type Rec } from './admin-ui';
import { useCanOpen, useStaffId } from './staff-gate';
import { poolCode } from '../lib/pool-code';
import { actions, classify } from '../lib/monitor';
import { drawLabel, proofLabel, matchesSheet } from '../lib/pool-sheet';
import { answerQuestion } from '../lib/ops-assistant';
import css from './monitor.module.css';

const guidance: Record<string, string> = {
  ocupacao: 'Confira o contador do bolão com a soma das cotas pagas e reservadas.',
  capacidade: 'Revise a lotação e as reservas antes de aceitar novas vendas.',
  transferencia: 'Confira no histórico a autoria, o motivo e a situação anterior da transferência.',
  rateio: 'Compare o prêmio apurado com as parcelas das cotas antes de liberar valores.',
  duplicidade: 'Confira as referências com o provedor antes de qualquer estorno.',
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

function byCutoff(a: Rec, b: Rec) {
  const time = (value: unknown) => {
    const ms = Date.parse(String(value));
    return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
  };
  return time(a.corte) - time(b.corte);
}

export function PendingView({ compact = false, assistant=false }: { compact?: boolean;assistant?:boolean }) {
  const [question,ask]=useState(''),[submitted,submit]=useState('');
  const [order, setOrder] = useState('owner');
  const firstTask = useRef<HTMLElement>(null);
  const [mine, setMine] = useState(false);
  const can = useCanOpen();
  const owner = useStaffId();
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
  useEffect(() => show(20), [term, scope, category, priority, mine, order]);
  const reset = () => {
    setOrder('owner');
    setMine(false);
    search('');
    setScope('todos');
    setCategory('');
    setPriority(-1);
  };
  const [showDebt,setShowDebt]=useState(false);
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
    (/^#\d+$/.test(term.trim()) ? String(p.concurso)===term.trim().slice(1) :
      matchesSheet(term,[p.id,poolCode(p.id),p.concurso,p.modalidade,modalityNames[p.modalidade]])));
  const own = jobs.filter((j) => j.p.minha);
  const routines = data?.rotinas ?? [];
  const alerts = routines.filter(r => !['normal', 'aguardando'].includes(r.estado));
  const warning = alerts.map(r => names[r.id] + ' · ' + states[r.estado]).join(' / ');
  if (compact) {
    const first = jobs[0];
    const desk=assistant?<Desk key={owner} tasks={allJobs.map(t=>({...t,p:{...t.p,id:t.p.id}}))} tips={guidance} ready={!!data&&!error} warning={warning||error}/>:null;
    if (!first && !error && !warning) return desk;
    const urgent = jobs.filter((j) => j.priority === 0).length;
    const important = noticeMarker([warning, error, ...teamUrgent.map(j => j.p.id + ':' + j.key + ':' + Boolean(j.p.minha))]);
    return (
      <><NoticeDelay group="staff" owner={owner} marker={important} urgent={urgent > 0 || !!warning}>
      <Link href="/admin?view=pendencias"  className={css.callout} data-urgent={urgent > 0 || !!warning}>
        <span aria-hidden="true">!</span>
        <div>
          <strong>
            {error
              ? 'Conferir pendências'
              : !first ? 'Verificar rotinas automáticas' : own.length
                ? 'Você tem ' + own.length + (own.length === 1 ? ' pendência' : ' pendências')
                : 'Pendências da equipe · ' + jobs.length}
          </strong>
          {warning && <small>{warning}</small>}
          {first && (
            <small>
              {poolCode(first.p.id)} · {first.label}
              {own.length ? ' · ' + jobs.length + ' no total' : ''}
              {urgent ? ' · ' + urgent + (urgent === 1 ? ' urgente na equipe' : ' urgentes na equipe') : ''}
            </small>
          )}
        </div>
        <b>Ver pendências ›</b>
      </Link>
      </NoticeDelay>{desk}</>
    );
  }
  const affected=new Set(jobs.map(j=>j.p.id)).size;
  const critical=new Set(jobs.filter(j=>j.priority===0).map(j=>j.p.id));
  const response=submitted?answerQuestion(allJobs,submitted):null;
  const themed = (mine ? own : jobs).filter((j) => !category || j.key === category);
  const visible = themed.filter((j) => priority < 0 || priority === j.priority);
  // Sort only the filtered copy. The dashboard and assistant keep their original order.
  if (order === 'priority') visible.sort((a,b) => a.priority - b.priority || byCutoff(a.p,b.p));
  if (order === 'cutoff') visible.sort((a,b) => byCutoff(a.p,b.p) || a.priority - b.priority);
  const poolCount = new Set(visible.map(j => j.p.id)).size;
  const routineRows = routines.map(r => (
    <div key={r.id} className={alerts.includes(r) ? css.problem : undefined}>
      <strong>{names[r.id]} · {states[r.estado]}</strong>
      <div>A cada {r.intervaloMin} min · Última execução {dateTime(r.ultimaExecucao)}
        {r.erros > 0 && ' · Itens com erro na última execução ' + r.erros}</div>
      <small>Último sucesso {dateTime(r.ultimoSucesso)} (Brasília)</small>
    </div>
  ));
  const canSheet =
    can('controle') && ['relatorios', 'financeiro', 'notas-fiscais', 'comissoes'].some((k) => can(k));
  return (
    <>
      <div className="admin-page-heading">
        <h1>Pendências</h1>
        {can('ver-recebiveis')&&<><button className="admin-button" onClick={()=>setShowDebt(true)}>Vendas a receber</button>{showDebt&&<OwnerOperations reportOnly pendingOnly onClose={()=>setShowDebt(false)} onChanged={()=>void load()}/>}</>}
        <button className="admin-button" disabled={busy} onClick={() => void load()}>
          {busy ? 'Atualizando…' : 'Atualizar'}
        </button>
      </div>
      {error && (
        <p role="alert" className={css.problem}>
          {error} {data && 'Exibindo a última consulta.'}
        </p>
      )}
      {data&&<section className={css.panel} aria-label="Central de inconsistências">
        <h2>Central de inconsistências</h2>
        <p>Equipe · {affected} {affected===1?'bolão com pendências':'bolões com pendências'} · {critical.size} {critical.size===1?'crítico':'críticos'}. Considera apenas a busca e o tipo de cadastro.</p>
        <div className={css.bar}>
          <button type="button" onClick={()=>{setMine(false);setCategory('');setPriority(0)}}>{critical.size===1?'Ver crítico':'Ver críticos'} · {critical.size}</button>
          {actions.filter(([k])=>['ocupacao','capacidade','rateio','transferencia','duplicidade','divergencias','registro','visibilidade'].includes(k)).map(([k,title])=>{
            const count=jobs.filter(j=>j.key===k).length;
            return count>0?<button key={k} type="button" aria-pressed={category===k} onClick={()=>{setMine(false);setCategory(category===k?'':k);setPriority(-1)}}>{title} · {count}</button>:null
          })}
          <button type="button" onClick={reset}>Todas as pendências</button>
        </div>
      </section>}
      {routines.length > 0 && (
        <section className={css.panel} aria-label="Rotinas automáticas">
          {routines.every(r => r.estado === 'normal' && !r.erros) ? (
            <details className={css.fold}>
              <summary>Rotinas automáticas · Em dia</summary>
              {routineRows}
            </details>
          ) : <><h2>Rotinas automáticas</h2>{routineRows}</>}
          {warning && <p role="alert">Acione a equipe técnica para verificar a configuração e os logs da API.
            Confira o pagamento no provedor antes de liberar cotas ou dar baixa.</p>}
        </section>
      )}
      {data && (
        <section className={css.panel} aria-label="Pendências da equipe">
          <h2>Fila de tarefas</h2>
          <details style={{marginBlock:12}}>
            <summary style={{cursor:'pointer'}}><strong>Assistente de pendências</strong> · Consultar por assunto ou concurso</summary>
            <p>Consulte um assunto por vez. A busca inclui toda a equipe, testes e arquivados, sem alterar os filtros.</p>
            <form className={css.tools} onSubmit={e=>{e.preventDefault();submit(question.trim())}}>
              <input type="search" aria-label="Perguntar sobre pendências" placeholder="Quais as pendências do concurso 3100?" maxLength={120} value={question} onChange={e=>{ask(e.target.value);submit('')}}/>
              <button className="admin-button" disabled={!question.trim()}>Consultar</button>
            </form>
            <div className={css.bar}>{['O que é urgente?','Minhas pendências','Comprovantes restritos','Conflitos de horários','Sem registro'].map(q=>
              <button type="button" key={q} onClick={()=>{ask(q);submit(q)}}>{q}</button>)}</div>
            {submitted && !response && <p role="status">Escolha uma sugestão ou informe o número do concurso.</p>}
            {response && <div className={css.panel} role="status">
              <small>{response.query.mine?'Minhas':'Equipe'} · {response.query.urgent?'Urgentes':'Todas as prioridades'} · {actions.find(([k])=>k===response.query.key)?.[1]??'Todos os assuntos'}{response.query.contest?' · Concurso '+response.query.contest:''}</small>
              <p><strong>{response.found.length} {response.found.length===1?'tarefa':'tarefas'} em {response.pools} {response.pools===1?'bolão':'bolões'}</strong> · {response.paid} com cotas pagas · {dateTime(data?.atualizadoEm)}</p>
              {response.found.slice(0,5).map(({p,key,label})=><article key={p.id+key} className={css.result}>
                <div><strong>{poolCode(p.id)} · #{p.concurso} · {label}</strong>
                <small>{p.responsavel}{p.teste?' · Teste':''}{p.arquivado?' · Arquivado':''}</small>
                <p>{key==='registro' && (p.provas>0 || p.comprovanteExterno)
                    ? 'Já existe comprovante. Compare o concurso e as dezenas com o bilhete antes de confirmar o registro.'
                    : guidance[key]}</p></div>
                {canSheet&&<Link className="admin-button" href={'/admin?view=controle&bolao='+p.id+'&foco='+key}>Ver ficha</Link>}
              </article>)}
              {response.found.length>5&&<small>Exibindo as cinco primeiras tarefas por prioridade e presença de cotas pagas.</small>}
              {response.found.length>0&&<div className={css.bar}><button type="button" onClick={()=>{
                reset();setMine(response.query.mine);setPriority(response.query.urgent?0:-1);setCategory(response.query.key);
                search(response.query.contest?'#'+response.query.contest:'');
                submit('');ask('');
              }}>Aplicar à lista</button></div>}
            </div>}
          </details>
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
          <small>Consulta de {dateTime(data.atualizadoEm)} (Brasília) · Atualização a cada 5 min</small>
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
          <div className={css.tools}>
            <select aria-label="Ordenar tarefas" value={order} onChange={e => setOrder(e.target.value)}>
              <option value="owner">Minhas primeiro</option>
              <option value="priority">Maior prioridade</option>
              <option value="cutoff">Menor prazo do bolão</option>
            </select>
            <p role="status">
              {visible.length
                ? visible.length + (visible.length === 1 ? ' tarefa em ' : ' tarefas em ') + poolCount + (poolCount === 1 ? ' bolão' : ' bolões')
                : 'Nenhuma pendência nesta seleção.'}
            </p>
            {visible.length > 0 && <button type="button" className="admin-button" onClick={() => {
              firstTask.current?.focus({preventScroll:true});
              firstTask.current?.scrollIntoView({block:'start'});
            }}>Ir à primeira tarefa</button>}
          </div>
          {visible.slice(0, limit).map(({ p, key, label, priority: level }, index) => {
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
              <article key={p.id + key} className={css.result} tabIndex={-1} ref={index === 0 ? firstTask : undefined} aria-label={label + " · " + poolCode(p.id)}>
                <div>
                  <strong className={css.priority} data-level={level}>
                    {levels[level]}
                  </strong>{' '}
                  <strong>{label}</strong>
                  <small>
                    <b>
                      {p.minha
                        ? 'Responsável · Você'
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
                    Venda até {dateTime(p.corte)} · Sorteio {drawLabel(p, dateTime)} (Brasília)
                    {p.conflitoCadastro && p.corteConfigurado && <><br/>Limite cadastrado · {dateTime(p.corteConfigurado)}</>}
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
                  <p>{key==='registro' && (p.provas>0 || p.comprovanteExterno)
                    ? 'Já existe comprovante. Compare o concurso e as dezenas com o bilhete antes de confirmar o registro.'
                    : guidance[key]}</p>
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
