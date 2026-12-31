'use client';
import Link from 'next/link';
import { useState } from 'react';
import { brl, dateTime, type Rec } from './admin-ui';
import { classify, integrityLevel } from '../lib/monitor';
import styles from './control360.module.css';
export function Timeline360({ data }: { data: Rec }) {
  const [limit, more] = useState(25);
  const t = data.timeline,
    s = data.resumo;
  if (!t || !s) return null;
  const rows: Rec[] = data.linhas ?? [];
  const confirmed = rows.filter((r) => r.statusPagamento === 'confirmado');
  const reasons = classify(
    {
      ...s,
      ...t.flags,
      jogosCadastrados: data.jogos?.length ?? 0,
      provas: s.comprovantes,
      divergencias: rows.filter((r) => r.divergencia).length,
      vencidas: rows.filter((r) => r.statusCota === 'reservada (vencida)').length,
      notasErro: rows.filter((r) => r.notaStatus === 'erro').length,
      semNota: confirmed.filter((r) => !r.notaStatus).length,
    },
    Date.parse(t.atualizadoEm),
  );
  const events: { date: string; title: string; target: string }[] = [];
  function add(date: string, title: string, target = 'bl-issues') {
    if (date && Number.isFinite(Date.parse(date))) events.push({ date, title, target });
  }
  add(s.criadoEm, 'Bolão criado · ' + t.responsavel);
  for (const stage of t.etapas?.items ?? []) add(stage.date, stage.title + ' · ' + stage.actor);
  add(t.aprovadoEm, 'Aprovação registrada');
  add(t.liberadoEm, 'Liberação registrada');
  const games: string[] = (t.jogosEm ?? []).filter(Boolean).sort();
  if (games.length) add(games[0]!, 'Primeiro jogo cadastrado', 'bl-games');
  if (games.length > 1 && games.at(-1) !== games[0]) add(games.at(-1)!, 'Último jogo cadastrado', 'bl-games');
  add(s.enviadoEm, 'Envio à lotérica', 'bl-files');
  add(s.vistoEm, 'Visto pela lotérica', 'bl-files');
  add(s.registradoEm, 'Registro confirmado', 'bl-files');
  for (const d of t.anexosEm) add(d, 'Comprovante anexado', 'bl-files');
  add(s.resultado?.apuradoEm, 'Resultado do concurso disponível');
  add(s.apuradoEm, 'Bolão apurado');
  add(s.arquivadoEm, 'Bolão arquivado');
  for (const r of rows) {
    const receipt = 'BL-' + String(r.cotaId).slice(0, 8).toUpperCase();
    add(r.criadoEm, receipt + ' · Cota criada · ' + r.quantidade + ' un.', 'bl-participants');
    if (r.pagoEm)
      add(
        r.pagoEm,
        receipt + ' · Confirmação de pagamento · ' + brl(r.valorTotal) + ' · Atual ' + r.statusPagamento,
        'bl-participants',
      );
  }
  events.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  function jump(target: string) {
    const el = document.getElementById(target);
    if (el?.parentElement instanceof HTMLDetailsElement) el.parentElement.open = true;
    el?.focus();
    el?.scrollIntoView({ block: 'center' });
  }
  return (
    <section className={styles.box} aria-label="Controle 360°" id="bl-control" tabIndex={-1}>
      <div className={styles.row}>
        <h2>Controle 360°</h2>
        <span className={styles.level} data-level={reasons[0]?.priority}>
          {integrityLevel(reasons)} · {reasons.length} alerta(s)
        </span>
      </div>
      <p>
        Responsável · {t.responsavel} · Atualizado em {dateTime(t.atualizadoEm)} · Brasília
      </p>
      {reasons.map((r) => (
        <div className={styles.item} key={r.key}>
          <span>{r.label}</span>
          <button
            type="button"
            className="admin-button"
            onClick={() =>
              jump(
                ['prova', 'visibilidade', 'registro'].includes(r.key)
                  ? 'bl-files'
                  : r.key === 'jogos'
                    ? 'bl-games'
                    : ['hora', 'horario'].includes(r.key)
                      ? 'bl-issues'
                      : 'bl-participants',
              )
            }
          >
            Conferir
          </button>
        </div>
      ))}
      <p>
        Contador {t.contador} · Pagas {s.cotasPagas} · Reservadas {s.cotasAguardando} · Cobranças confirmadas{' '}
        {confirmed.length}
      </p>
      <p>
        {s.inicio && <>Início · {dateTime(s.inicio)} · </>}Venda até {dateTime(s.corte)} (Brasília)
        {s.conflitoCadastro && s.corteConfigurado && <> · Limite cadastrado {dateTime(s.corteConfigurado)}</>}
      </p>
      <p>
        Registro ·{' '}
        {s.registrado
          ? s.registradoEm
            ? dateTime(s.registradoEm)
            : 'Situação registrada, sem horário individual'
          : 'Sem confirmação'}{' '}
        · Comprovantes internos visíveis {s.comprovantesVisiveis} de {s.comprovantes}
      </p>
      <p>
        Rateio ·{' '}
        {s.premio == null
          ? 'Sem valor apurado'
          : brl(t.rateioCentavos / 100) +
            ' atribuídos às cotas de ' +
            brl(s.premio) +
            ' apurados. A atribuição não comprova pagamento.'}
      </p>
      <details>
        <summary>Linha do tempo · {events.length} eventos datados</summary>
        <p>
          Mais recentes primeiro. {t.etapas?.partial ? 'Até 100 mudanças operacionais. ' : ''} Apenas
          registros com data. Prazos previstos e a geração de um relatório não comprovam execução ou entrega.
        </p>
        <ol className={styles.timeline}>
          {events.slice(0, limit).map((e, i) => (
            <li key={i}>
              <small>{dateTime(e.date)}</small>
              <div className={styles.row}>
                {e.title}
                <button type="button" className="admin-button" onClick={() => jump(e.target)}>
                  Ver etapa
                </button>
              </div>
            </li>
          ))}
        </ol>
        {events.length > limit && (
          <button className="admin-button" onClick={() => more(limit + 25)}>
            Mostrar mais 25
          </button>
        )}
      </details>
      {t.eventos && (
        <details>
          <summary>Histórico de autoria · SuperAdmin</summary>
          <p>
            Eventos do bolão, cotas e pagamentos.{' '}
            {t.eventos.partial
              ? 'Seleção parcial de até 100 eventos e 5.000 identificadores vinculados. Consulte Histórico para ampliar.'
              : ''}
          </p>
          <div className={styles.list}>
            {!t.eventos.items.length && 'Sem eventos vinculados.'}
            {t.eventos.items.map((e: Rec, i: number) => (
              <div className={styles.item} key={i}>
                <span>
                  {e.event}
                  <small>
                    {dateTime(e.date)} · {e.actor}
                  </small>
                </span>
                <Link href={'/admin?view=auditoria&registro=' + e.record}>Histórico do registro</Link>
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
