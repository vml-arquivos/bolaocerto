'use client';

import { useState } from 'react';
import { brl, dateTime, label, type Rec } from './admin-ui';
import { sheetIssues } from '../lib/pool-sheet';

export function PoolOverview({ data, id }: { data: Rec; id: string }) {
  const s = data.resumo ?? {};
  const games: Rec[] = data.jogos ?? [];
  const issues = sheetIssues(s, data.linhas ?? [], games.length, Date.now());
  const [number, setNumber] = useState('');
  const digits = (game: Rec) => String(game.dezenas).trim().split(/\s+/);
  const match = (v: string) => number !== '' && Number(v) === Number(number);
  const visible = games.filter(game => !number || digits(game).some(match));
  const known = games.length > 0 && games.every(game => Number(game.custo) > 0);
  const total = games.reduce((sum, game) => sum + Math.round(Number(game.custo) * 100), 0);
  const info = [
    ['Situação', label(s.status)], ['Cadastro', dateTime(s.criadoEm)],
    ['Início de venda', s.inicio ? dateTime(s.inicio) : 'Sem início programado'],
    ['Fim programado', s.fim ? dateTime(s.fim) : 'Limite do concurso'],
    ['Limite do concurso', dateTime(s.corte)], ['Sorteio', dateTime(s.sorteio)],
    ['Envio à lotérica', dateTime(s.enviadoEm)], ['Visto pela lotérica', dateTime(s.vistoEm)],
    ['Registro', s.registradoEm ? dateTime(s.registradoEm) : s.registrado == null ? '—' : s.registrado ? 'Confirmado' : 'Sem confirmação'],
    ['Comprovantes de aposta', String(s.comprovantes ?? '—') + (s.comprovanteExterno ? ' e link cadastrado' : '')],
    ['Apuração', dateTime(s.apuradoEm)], ['Prêmio total', s.premio == null ? '—' : brl(s.premio)],
  ];
  return <section className="bl-sheet" aria-label="Gestão do bolão">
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
    <details open={games.length <= 10}>
      <summary>Jogos e números ({games.length}){known && ' · Custo cadastrado ' + brl(total / 100)}</summary>
      {games.length > 0 ? <>
        <div className="bl-sheet-line">
          <label>Localizar dezena <input inputMode="numeric" maxLength={2} value={number} placeholder="Ex. 07" onChange={e => setNumber(e.target.value.replace(/\D/g, ''))} /></label>
          <small aria-live="polite">{visible.length} de {games.length} jogos</small>
        </div>
        {visible.map(game => <div className="bl-sheet-game" key={game.ordem}>
          <strong>Jogo {String(game.ordem).padStart(3, '0')}</strong>
          <div>{digits(game).map((n,i) => <span className={match(n) ? 'bl-found' : ''} key={i}>{n}</span>)}</div>
          <small>{digits(game).length} números · {Number(game.custo) > 0 ? brl(game.custo) : 'Custo não informado'}</small>
        </div>)}
      </> : <p>Nenhum jogo cadastrado.{s.quantidadeJogosPrevista && ` Previsão de ${s.quantidadeJogosPrevista} jogo(s) com ${s.dezenasPrevistas} números.`}</p>}
    </details>
  </section>;
}
