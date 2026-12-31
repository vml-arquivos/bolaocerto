'use client';

import {SaleFinder} from '../sale-finder';
import Link from 'next/link';
import { LiveSales } from '../live-sales';
import { RankingTop } from '../ranking-top';
import { AdminPoolResults } from '../admin-pool-results';
import { DashboardInsights } from '../admin-dashboard-insights';
import { modalityNames } from '../../lib/domain';
import { money, dateTime, SectionHeading, Kpi, Panel, Empty } from './shared';
import type { AdminCtx } from './shared';

export function DashboardView({ ctx }: { ctx: AdminCtx }) {
  const { kpis, dashboard, period, setPeriod, busy, syncContests } = ctx;
  return <>
    <SectionHeading title="Resumo" action={<div className="admin-heading-actions"><select value={period} onChange={(event) => setPeriod(event.target.value)} aria-label="Período"><option value="hoje">Hoje</option><option value="7d">Últimos 7 dias</option><option value="30d">Últimos 30 dias</option><option value="mes">Este mês</option></select><button className="admin-button admin-button-primary" onClick={syncContests} disabled={busy}>Atualizar sorteios</button></div>} />
    <LiveSales key={period} period={period}/>
    <SaleFinder />
    <div className="admin-kpi-grid"><Kpi label="Usuários" value={kpis.usuarios ?? 0} /><Kpi label="Bolões abertos" value={kpis.boloesAbertos ?? 0} hint={`${kpis.boloesFechados ?? 0} fechados`} tone="violet" /><Kpi label="Cotas confirmadas" value={kpis.unidadesPagas ?? kpis.cotasPagas ?? 0} hint={`${kpis.unidadesReservadas ?? kpis.cotasReservadas ?? 0} reservadas`} tone="green" /><Kpi label="Vendas do período" value={money(kpis.arrecadacao)} tone="amber" /><Kpi label="Comissões pendentes" value={money(kpis.comissoesPendentes)} hint={`${kpis.afiliadosAtivos ?? 0} afiliados ativos`} tone="rose" /></div>
    <Panel title="Gráficos e indicadores" description="Vendas, origem, funil de pagamento, modalidades, bolões e horários do período escolhido no topo." className="admin-panel-insights"><DashboardInsights period={period} /></Panel>
    <Panel title="Resultado dos bolões sorteados" description="Números sorteados pela CAIXA e os jogos de cada bolão com X em cada número acertado." action={<Link href="/admin?view=boloes" className="admin-text-link">Ver bolões</Link>} className="admin-panel-results"><AdminPoolResults limit={4} /></Panel>
    <div className="admin-dashboard-grid admin-dashboard-grid-even">
      <Panel title="Ranking de vendas dos afiliados"><RankingTop source="admin" title="Quem mais vendeu" /></Panel>
      <Panel title="Fecham em breve" action={<Link href="/admin?view=operacao" className="admin-text-link">Ver todos</Link>}><div className="admin-list">{(dashboard?.proximosCutoffs ?? []).length ? dashboard!.proximosCutoffs!.map((row) => <div className="admin-list-row" key={row.id}><div><strong>{modalityNames[row.modalidade] ?? row.modalidade} · concurso {row.concurso}</strong><span>{row.cotas ?? 0} cotas registradas</span></div><time>{dateTime(row.cutoffAt)}</time></div>) : <Empty title="Nada por enquanto" />}</div></Panel>
    </div>
    <div className="admin-dashboard-grid admin-dashboard-grid-three"><Panel title="Seus bolões"><div className="admin-summary-list"><div><span>Rascunhos</span><strong>{kpis.boloesRascunho ?? 0}</strong></div><div><span>Abertos</span><strong>{kpis.boloesAbertos ?? 0}</strong></div><div><span>Apostados</span><strong>{kpis.boloesRegistrados ?? 0}</strong></div><div><span>Apurados</span><strong>{kpis.boloesApurados ?? 0}</strong></div></div></Panel><Panel title="Cotas"><div className="admin-summary-list"><div><span>Disponíveis</span><strong>{kpis.cotasDisponiveis ?? 0}</strong></div><div><span>Reservadas</span><strong>{kpis.unidadesReservadas ?? kpis.cotasReservadas ?? 0}</strong></div><div><span>Pagas</span><strong>{kpis.unidadesPagas ?? kpis.cotasPagas ?? 0}</strong></div><div><span>Premiadas</span><strong>{kpis.unidadesPremiadas ?? kpis.cotasPremiadas ?? 0}</strong></div></div></Panel><Panel title="Em dinheiro"><div className="admin-summary-list"><div><span>Gasto nas apostas</span><strong>{money(kpis.custoJogos)}</strong></div><div><span>Sua taxa</span><strong>{money(kpis.taxasAdministrativas)}</strong></div><div><span>Comissões pagas</span><strong>{money(kpis.comissoesPagas)}</strong></div><div><span>Para fazer</span><strong>{kpis.filaOperacional ?? 0}</strong></div></div></Panel></div>
  </>;
}
