'use client';

import { useCanOpen, useIsSuperAdmin } from './staff-gate';
import { OwnerOperations } from './owner-operations';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api, dateTime, Kpi, Notify, Panel, Rec, Table, Empty } from './admin-ui';

const cents = (value: unknown) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value ?? 0) / 100);

/** Carteira dos clientes: cashback de indicação, créditos/reembolsos em crédito e o que há em aberto. */
export function WalletAdminView({ notify }: { notify: Notify }) {
  const [data, setData] = useState<Rec | null>(null);
  const [pct, setPct] = useState('');
  const owner=useIsSuperAdmin();
  const viewer=useCanOpen()('ver-recebiveis');
  const [panel,setPanel]=useState<'adjust'|'report'|'pending'|null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');

  const load = useCallback(async (emailFilter = '') => {
    try {
      const result = await api(`/api/v1/admin/carteira${emailFilter ? `?email=${encodeURIComponent(emailFilter)}` : ''}`);
      setData(result); setPct(String(result.cashbackPct ?? 0).replace('.', ','));
    } catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Não foi possível abrir a carteira.'); }
  }, [notify]);
  useEffect(() => { void load(); }, [load]);

  async function saveCashback(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      const value = Number(pct.replace(',', '.'));
      if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error('Informe um percentual entre 0 e 100.');
      await api('/api/v1/admin/carteira/cashback', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ percentual: value }) });
      notify('success', value > 0 ? `Cashback de indicação ligado em ${value}% da taxa de administração.` : 'Cashback de indicação desligado.'); await load(filter);
    } catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Não foi possível salvar.'); } finally { setBusy(false); }
  }

  return <>
    {!owner&&viewer&&<button className="admin-button" onClick={()=>setPanel('pending')}>Vendas a receber</button>}
    {(owner||viewer&&panel==='pending')&&panel&&<OwnerOperations reportOnly={panel!=='adjust'} pendingOnly={panel==='pending'} onClose={()=>setPanel(null)} onChanged={()=>void load(filter.trim())}/>}
    <div className="admin-page-heading"><div><h1>Carteira dos clientes</h1></div></div>
    <div className="admin-kpi-grid">
      {viewer&&data?.saldoEmAbertoCentavos!=null&&<Kpi label="Saldo total dos clientes" value={cents(data.saldoEmAbertoCentavos)} tone="violet" />}
      <Kpi label="Cashback de indicação" value={`${String(data?.cashbackPct ?? 0).replace('.', ',')}%`} tone={Number(data?.cashbackPct) > 0 ? 'green' : 'amber'} />
    </div>
    <div className="admin-two-col">
      <Panel title="Cashback de indicação">
        <form className="admin-form-grid" onSubmit={saveCashback}>
          <label className="admin-field"><span>Percentual da taxa (%)</span><input inputMode="decimal" value={pct} onChange={(event) => setPct(event.target.value)} required /></label>
          <button className="admin-button admin-button-primary" disabled={busy}>Salvar cashback</button>
        </form>
      </Panel>
      {owner && <Panel title="Gestão privada">
        <p>Ajuste o saldo interno, confira cortesias e registre o recebimento de vendas a prazo.</p>
        <div className="admin-row-actions">
          <button type="button" className="admin-button admin-button-primary" onClick={()=>setPanel('adjust')}>Ajustar carteira</button>
          <button type="button" className="admin-button" onClick={()=>setPanel('pending')}>A receber · quitar</button>
          <button type="button" className="admin-button" onClick={()=>setPanel('report')}>Relatório privado</button>
        </div>
      </Panel>}
    </div>
    <Panel title="Movimentos recentes" action={<form className="admin-row-actions" onSubmit={(event: FormEvent) => { event.preventDefault(); void load(filter.trim()); }}><input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="E-mail do cliente" aria-label="Filtrar por e-mail" /><button className="admin-button admin-button-small admin-button-ghost" type="submit">Filtrar</button></form>}>
      <Table minWidth={640}><thead><tr><th>Quando</th><th>Cliente</th><th>Tipo</th><th>Valor</th><th>Motivo</th></tr></thead><tbody>{(data?.recentes ?? []).map((row: Rec) => <tr key={row.id}><td className="td-date">{dateTime(row.em)}</td><td><strong>{row.cliente}</strong><small>{row.email}</small></td><td>{row.nome}</td><td><strong>{cents(row.valorCentavos)}</strong></td><td>{row.descricao ?? '—'}</td></tr>)}</tbody></Table>
      {!(data?.recentes ?? []).length && <Empty text="Nenhum movimento ainda" />}
    </Panel>
    {(data?.porTipo ?? []).length > 0 && <Panel title="Totais por tipo"><Table minWidth={420}><thead><tr><th>Tipo</th><th>Movimentos</th><th>Total</th></tr></thead><tbody>{data!.porTipo.map((row: Rec) => <tr key={row.tipo}><td>{row.nome}</td><td>{row.movimentos}</td><td>{cents(row.totalCentavos)}</td></tr>)}</tbody></Table></Panel>}
  </>;
}
