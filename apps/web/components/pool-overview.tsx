'use client';

import {compareNumbers} from '../lib/monitor';
import css from './monitor.module.css';
import { useState } from 'react';
import { brl, dateTime, label, type Rec } from './admin-ui';
import { checkTicket, drawLabel, proofLabel, sheetIssues } from '../lib/pool-sheet';

export function PoolOverview({ data, id }: { data: Rec; id: string }) {
  const s = data.resumo ?? {};
  const games: Rec[] = data.jogos ?? [];
  const issues = sheetIssues(s, data.linhas ?? [], games.length, Date.now());
  const [number, setNumber] = useState('');
  const digits = (game: Rec) => String(game.dezenas).trim().split(/\s+/);
  const match = (v: string) => number !== '' && Number(v) === Number(number);
  const [drawIndex,setDrawIndex]=useState(0);
  const [bestOnly,setBestOnly]=useState(false);
  const draws=[s.resultado?.numerosSorteados,s.resultado?.numerosSegundoSorteio];
  const allowed=['megasena','lotofacil','quina','lotomania','duplasena','timemania','diadesorte'].includes(s.modalidade);
  const draw=allowed?draws[drawIndex]:null;
  const analyzed=games.map(game=>({game,hits:compareNumbers(digits(game),draw)}));
  const best=analyzed.reduce((max,g)=>Math.max(max,g.hits?.size??-1),-1);
  const visible=analyzed.filter(({game,hits})=>(!number||digits(game).some(match))&&(!bestOnly||best<0||hits?.size===best));
  const [ticket, setTicket] = useState('');
  const review = ticket.trim() ? checkTicket(ticket, games) : null;
  const known = games.length > 0 && games.every(game => Number(game.custo) > 0);
  const total = games.reduce((sum, game) => sum + Math.round(Number(game.custo) * 100), 0);
  const info = [
    ['Situação', label(s.status)], ['Cadastro', dateTime(s.criadoEm)],
    ['Início de venda', s.inicio ? dateTime(s.inicio) : 'Sem início programado'],
    ['Fim programado', s.fim ? dateTime(s.fim) : 'Limite do concurso'],
    ['Limite do concurso', dateTime(s.corte)], ['Sorteio', drawLabel(s, dateTime)],
    ['Envio à lotérica', dateTime(s.enviadoEm)], ['Visto pela lotérica', dateTime(s.vistoEm)],
    ['Registro', s.registradoEm ? dateTime(s.registradoEm) : s.registrado == null ? '—' : s.registrado ? 'Confirmado' : 'Sem confirmação'],
    ['Comprovantes de aposta', proofLabel(s)],
    ['Apuração', dateTime(s.apuradoEm)], ['Prêmio total', s.premio == null ? '—' : brl(s.premio)],
  ];
  return <section id="bl-issues" tabIndex={-1} className="bl-sheet" aria-label="Gestão do bolão">
    <div className="bl-sheet-line">
      <strong>{s.nomeEspecial || 'Acompanhamento'}{s.teste ? ' · Teste' : ''}{s.arquivadoEm ? ' · Arquivado' : ''}</strong>
      <small>ID completo · {id}</small>
    </div>
    {issues.length > 0 && <div className="bl-sheet-alert">
      <strong>Pontos de atenção</strong>
      <ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul>
    </div>}
    <dl>{info.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
    {s.regras && <p><strong>Regras de venda</strong> · {s.regras}</p>}
    {[s.resultado?.numerosSorteados, s.resultado?.numerosSegundoSorteio].map((draw: number[] | undefined, i) =>
      draw?.length ? <p key={i}><strong>{i + 1}º sorteio</strong> · {draw.map(n => String(n).padStart(2,'0')).join(' · ')}</p> : null)}
    {allowed && games.length > 0 && <details>
      <summary>Conferir dezenas do bilhete com os jogos cadastrados</summary>
      <p>Confira a modalidade e o concurso #{s.concurso}. Cole apenas as dezenas, um jogo por linha. A ordem das dezenas é livre. A conferência fica nesta tela e não confirma o registro da aposta.</p>
      <label>Dezenas do bilhete
        <textarea rows={4} spellCheck={false} autoComplete="off" value={ticket}
          style={{display:'block',width:'100%',boxSizing:'border-box',fontSize:16,padding:10}}
          placeholder="Ex. 01 02 03 04 05 06" onChange={e=>setTicket(e.target.value)} />
      </label>
      {review && <div role="status">
        <strong>{review.matched} de {games.length} jogos encontrados</strong>
        {review.invalid.length > 0 && <p>Formato inválido ou dezena repetida nas linhas {review.invalid.slice(0,20).join(', ')}.</p>}
        {review.extra.length > 0 && <p>Linhas sem correspondência ou em excesso ({review.extra.length}) · {review.extra.slice(0,20).join(', ')}</p>}
        {review.missing.length > 0 && <p>Jogos ainda não encontrados ({review.missing.length}) · {review.missing.slice(0,20).join(', ')}</p>}
        {!review.invalid.length && !review.extra.length && !review.missing.length && <p>Todas as combinações coincidem. Confira também o comprovante e a data.</p>}
        {Math.max(review.extra.length,review.invalid.length,review.missing.length)>20 && <small>Exibindo os primeiros 20 itens de cada lista.</small>}
      </div>}
      <button type="button" className="admin-button admin-button-small" onClick={()=>setTicket('')}>Limpar conferência</button>
    </details>}
    <details open={games.length <= 10}>
      <summary id="bl-games" tabIndex={0}>Jogos e números ({games.length}){known && ' · Custo cadastrado ' + brl(total / 100)}</summary>
      {games.length > 0 ? <>
        <div className="bl-sheet-line">
          <label>Localizar dezena <input inputMode="numeric" maxLength={2} value={number} placeholder="Ex. 07" onChange={e => setNumber(e.target.value.replace(/\D/g, ''))} /></label>
          <small aria-live="polite">{visible.length} de {games.length} jogos</small>
        </div>
        {allowed&&draws.some(d=>compareNumbers([],d)!=null)&&<div className={css.bar}>
          {draws.map((d,i)=>compareNumbers([],d)&&<button key={i} aria-pressed={drawIndex===i} onClick={()=>{setDrawIndex(i);setBestOnly(false)}}>Conferir {i+1}º sorteio</button>)}
          {best>=0&&<><button aria-pressed={bestOnly} onClick={()=>setBestOnly(b=>!b)}>{bestOnly?'Mostrar todos':'Maior acerto'} · {best}</button>
          <small>Verde indica coincidência com o {drawIndex+1}º sorteio. A conferência de dezenas não confirma prêmio.</small></>}
        </div>}
        {visible.map(({game,hits}) => <div className="bl-sheet-game" key={game.ordem}>
          <strong>Jogo {String(game.ordem).padStart(3, '0')}</strong>
          <div>{digits(game).map((n,i) => <span title={hits?.has(Number(n))?'Dezena sorteada':undefined} aria-label={hits?.has(Number(n))?n+' sorteada':n} style={hits?.has(Number(n))?{background:'#116347',color:'white'}:match(n)?{background:'#fff0ac',color:'#41310a'}:undefined} className={match(n) ? 'bl-found' : ''} key={i}>{n}</span>)}</div>
          <small>{hits&&<strong>{hits.size} acerto(s) · </strong>}{digits(game).length} números · {Number(game.custo) > 0 ? brl(game.custo) : 'Custo não informado'}</small>
        </div>)}
      </> : <p>Nenhum jogo cadastrado.{s.quantidadeJogosPrevista && ` Previsão de ${s.quantidadeJogosPrevista} jogo(s) com ${s.dezenasPrevistas} números.`}</p>}
    </details>
  </section>;
}
