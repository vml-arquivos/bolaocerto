import { poolCode } from '../lib/pool-code';
import { canPurchase, saleRuleState, withinSaleWindow } from '../lib/pool-availability';
import Link from 'next/link';
import { ShareMenu } from './share-menu';
import type { CSSProperties } from 'react';
import { modalityNames, money, PublicPool, shortDate } from '../lib/domain';
import { lotteryVisual } from '../lib/lottery-config';
import { ReleaseMeter } from './release-meter';
import { poolGamesInfo } from '../lib/pool-games-info';
import { concursoNo, contestLabel, festaPrefix } from '../lib/contest';

export function PoolCard({ pool, now }: { pool: PublicPool; now: number }) {
  const unlimited = pool.cotasIlimitadas || pool.cotasDisponiveis === null;
  const sold = unlimited ? 0 : Math.max((pool.totalCotas ?? 0) - (pool.cotasDisponiveis ?? 0), 0);
  const progress = unlimited ? 0 : Math.min(100, Math.round((sold / Math.max(pool.totalCotas ?? 1, 1)) * 100));
  const visual = lotteryVisual(pool.concurso?.modalidade);
  const locked = withinSaleWindow(pool, now) && Boolean(pool.liberacao?.condicional && !pool.liberacao.liberado);
  const isOpen = canPurchase(pool, now);
  const ruleState = saleRuleState(pool, now);
  const games = poolGamesInfo(pool);
  const progressState = unlimited ? '' : progress >= 100 ? 'is-full' : progress >= 85 ? 'is-high' : progress >= 40 ? 'is-mid' : 'is-low';
  return <article className="pool-card" data-modality={pool.concurso?.modalidade ?? undefined} style={{ '--pool-accent': visual.caixa ?? visual.accent, '--pool-soft': visual.soft } as CSSProperties}>
    <div className="pool-art"><img src={visual.art} alt="" loading="lazy" /><div className="pool-art-shade" /><div className="pool-art-copy"><span>{visual.eyebrow}</span><strong>{modalityNames[pool.concurso?.modalidade ?? ''] ?? visual.name}</strong></div><span className={`pool-status ${isOpen ? 'is-open' : 'is-closed'}`}>{isOpen ? 'Cotas abertas' : locked ? 'Aguardando prêmio' : withinSaleWindow(pool, now) && ruleState === 'em_breve' ? 'Venda em breve' : 'Encerrado'}</span></div>
    <div className="pool-card-body"><div className="pool-heading"><div><p className="overline">{pool.grupo?.nome ?? 'Bolão BL'} · {poolCode(pool.id)}</p><h3>{pool.grupo?.descricao || contestLabel(pool.concurso)}</h3></div></div>
      {Number(pool.concurso?.valorEstimadoPremio ?? 0) > 0 && <div className="pool-prize"><span>Prêmio estimado</span><strong>{money(pool.concurso?.valorEstimadoPremio)}</strong><small>{pool.concurso?.acumulado ? 'Acumulado para o próximo concurso' : 'Atualizado pelo concurso oficial'}</small></div>}
      <div className="pool-meta"><span>{festaPrefix(pool.concurso)}Concurso <strong>{concursoNo(pool.concurso?.numeroConcurso)}</strong></span><span>Sorteio <strong>{shortDate(pool.concurso?.dataSorteio)}</strong></span></div>
      {games && <div className="pool-games-info" aria-label={`Este bolão tem ${games.texto}`}><span className="pgi-item"><b>{games.jogos}</b> {games.jogos === 1 ? 'jogo' : 'jogos'}</span><span className="pgi-sep" aria-hidden="true" /><span className="pgi-item">{games.numeros}</span></div>}
      {pool.liberacao?.condicional && <ReleaseMeter release={pool.liberacao} compact />}
      <div className={`progress-block ${progressState}`}><div className="progress-head"><span>{unlimited ? 'Disponibilidade ilimitada' : `${progress}% preenchido`}</span><strong>{unlimited ? 'Cotas livres' : `${pool.cotasDisponiveis} cotas livres`}</strong></div>{unlimited ? <div className="unlimited-badge">Reservas sob demanda</div> : <div className="progress" aria-label={`${progress}% das cotas preenchidas`}><i style={{ width: `${progress}%` }} /></div>}</div>
      <div className="pool-bottom"><div className="pool-price"><small>Valor por cota</small><strong>{money(pool.valorCota)}</strong></div><Link className={`button ${isOpen ? 'button-primary' : 'button-disabled'}`} aria-disabled={!isOpen} href={`/boloes/${pool.id}`}>{isOpen ? 'Ver bolão' : locked || (withinSaleWindow(pool, now) && ruleState === 'em_breve') ? 'Ver condição' : 'Consultar'} <span aria-hidden="true">→</span></Link></div>
      <div className="pool-share"><ShareMenu title={`Bolão ${modalityNames[pool.concurso?.modalidade ?? ''] ?? visual.name}${pool.concurso?.numeroConcurso ? ` · concurso ${concursoNo(pool.concurso.numeroConcurso)}` : ''}`} text={`Bolão ${modalityNames[pool.concurso?.modalidade ?? ''] ?? visual.name}, sorteio ${shortDate(pool.concurso?.dataSorteio)}. Cota de ${money(pool.valorCota)}. Participe pelo Bolão Livre:`} url={`/boloes/${pool.id}`} /></div>
    </div>
  </article>;
}
