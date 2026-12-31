'use client';

import { FinancialReview } from './financial-review';
import { useIsSuperAdmin, useCanOpen } from '../staff-gate';
import { LiveSales } from '../live-sales';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { fetchAdmin, money, SectionHeading, Kpi, Panel } from './shared';

type Kpis = Record<string, string | number | undefined>;
type NfseConfig = { modo?: string; pagamentosSemNota?: number; valorServicoSemNota?: number; valorRegistroSemNota?: number; pronto?: boolean };

/** Painel único do dinheiro: quanto entrou, o que é serviço (base da nota), o que é custo dos jogos e o que falta pagar. */
export function FinanceView() {
  const canOpen=useCanOpen();
  const owner=useIsSuperAdmin();
  const [period, setPeriod] = useState('30d');
  const [kpis, setKpis] = useState<Kpis | null>(null);
  const [nfse, setNfse] = useState<NfseConfig | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let off = false;
    setError('');
    const refresh=()=>Promise.all([canOpen('visao-geral')?fetchAdmin(`/api/v1/admin/dashboard?periodo=${period}`):Promise.resolve(null), fetchAdmin('/api/v1/admin/nfse/configuracao').catch(() => null)])
      .then(([dashboard, config]) => { if (!off) { setError('');setKpis(dashboard?dashboard.kpis as Kpis:null); setNfse(config as NfseConfig | null); } })
      .catch((failure) => { if (!off) setError(failure instanceof Error ? failure.message : 'Não foi possível carregar o painel financeiro.'); });
    void refresh();
    const timer=window.setInterval(()=>{if(!document.hidden)void refresh()},30000);
    return () => { off = true; window.clearInterval(timer); };
  }, [period]);
  const num = (value: unknown) => Number(value ?? 0);
  const platform = num(kpis?.taxasAdministrativas) - num(kpis?.comissoesPendentes) - num(kpis?.comissoesPagas);
  return <>
    <SectionHeading title="Gestão financeira e fiscal" action={<select value={period} onChange={(event) => setPeriod(event.target.value)} aria-label="Período"><option value="hoje">Hoje</option><option value="7d">Últimos 7 dias</option><option value="30d">Últimos 30 dias</option><option value="mes">Este mês</option></select>} />
    <nav className="admin-row-actions" aria-label="Atalhos financeiros">
      {canOpen('cotas')&&<Link className="admin-button admin-button-primary" href="/admin?view=cotas">Central de contas</Link>}
      {canOpen('notas-fiscais')&&<Link className="admin-button" href="/admin?view=notas-fiscais">Notas fiscais</Link>}
      {canOpen('carteira')&&<Link className="admin-button" href="/admin?view=carteira">{canOpen('ver-recebiveis')?'Carteiras e vendas a prazo':'Carteiras'}</Link>}
      {canOpen('relatorios')&&<Link className="admin-button" href="/admin?view=relatorios">Recibos, relatórios e PDFs</Link>}
    </nav>
    {owner && <FinancialReview key={'review-'+period} period={period}/>}
    <LiveSales key={period} period={period}/>
    {error && <div className="form-message form-error" role="alert">{error}</div>}
    {kpis && <>
      <div className="admin-kpi-grid">
        {canOpen('ver-recebiveis')&&kpis.aReceberPrazo!=null&&<><Kpi label="A receber das vendas do período"  value={money(kpis.aReceberPrazo)} tone="blue" />
        <Kpi label="Vendas do período sem dívida a prazo" value={money(num(kpis.arrecadacao)-num(kpis.aReceberPrazo))} tone="green" /></>}
        <Kpi label="Caixa de vendas · total confirmado"  value={money(kpis.arrecadacao)} tone="green" />
        <Kpi label="Custo dos jogos" value={money(kpis.custoJogos)} tone="blue" />
        <Kpi label="Taxa de administração" value={money(kpis.taxasAdministrativas)} tone="violet" />
        <Kpi label="Comissões a pagar" value={money(kpis.comissoesPendentes)} hint={`${money(kpis.comissoesPagas)} já pagas`} tone="amber" />
        <Kpi label="Fica com a plataforma" value={money(platform)} tone="green" />
      </div>
      <div className="admin-dashboard-grid">
        <Panel title="Para fazer agora">
          <div className="admin-summary-list">
            <div><span>Comissões prontas para pagar</span><strong>{money(kpis.comissoesPendentes)}</strong></div>
            <div><span>Pagamentos sem nota fiscal</span><strong>{nfse?.pagamentosSemNota ?? '—'}</strong></div>
            <div><span>Serviço a faturar (só a taxa)</span><strong>{money(nfse?.valorServicoSemNota)}</strong></div>
          </div>
          <div className="admin-row-actions" style={{ marginTop: 12 }}><Link className="admin-button admin-button-small admin-button-ghost" href="/admin?view=repasses">Pagar comissões</Link><Link className="admin-button admin-button-small admin-button-ghost" href="/admin?view=notas-fiscais">Notas fiscais</Link><Link className="admin-button admin-button-small admin-button-ghost" href="/admin?view=recebimentos">Ver recebimentos</Link><Link className="admin-button admin-button-small admin-button-ghost" href="/admin?view=comissoes">Ver comissões</Link></div>
        </Panel>
      </div>
    </>}
  </>;
}
