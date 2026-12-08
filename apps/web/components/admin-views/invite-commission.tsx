'use client';

import { Fragment, useCallback, useEffect, useState } from 'react';
import { modalityNames } from '../../lib/domain';
import { dateOnly, dateTime, fetchAdmin, money, Empty, Panel, Table } from './shared';
import type { RecordValue } from './shared';

/* Comissão de quem convidou o afiliado: o administrador que fez o convite ou o cadastro recebe um percentual
   sobre a mesma taxa de administração das vendas do afiliado (ex.: 10% para quem convidou, 20% para o afiliado). */

type Notify = (type: 'success' | 'error', text: string) => void;
type Tab = 'pendente' | 'paga' | 'cancelada';
const TABS: ReadonlyArray<readonly [Tab, string]> = [['pendente', 'A pagar'], ['paga', 'Pagas'], ['cancelada', 'Canceladas']];
const pctText = (value: unknown) => `${Number(value ?? 0).toLocaleString('pt-BR')}%`;

function poolLabel(bolao: RecordValue | null | undefined) {
  if (!bolao) return '—';
  const name = modalityNames[bolao.modalidade] ?? bolao.modalidade;
  return `${name} ${bolao.numeroConcurso > 0 ? `#${bolao.numeroConcurso}` : '(a definir)'}`;
}

/** Lista e pagamento das comissões de convite (fica no fim da tela de Comissões). */
export function InviteCommissionsPanel({ notify }: { notify: Notify }) {
  const [tab, setTab] = useState<Tab>('pendente');
  const [data, setData] = useState<RecordValue | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string[]>([]);
  const [pct, setPct] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchAdmin(`/api/v1/admin/comissoes-convite?status=${tab}`);
      setData(result);
      setPct(String(result?.pct ?? 10));
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível carregar as comissões de convite.'); }
    finally { setLoading(false); }
  }, [tab, notify]);
  useEffect(() => { void load(); }, [load]);

  const groups: RecordValue[] = data?.convidadores ?? [];
  const resumo: RecordValue = data?.resumo ?? {};
  const canPay = Boolean(data?.podePagar);

  async function savePct() {
    const value = Number(String(pct).replace(',', '.'));
    if (!Number.isFinite(value) || value < 0 || value > 50) { notify('error', 'Use um percentual de 0 a 50.'); return; }
    setBusy(true);
    try {
      await fetchAdmin('/api/v1/admin/comissoes-convite/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pct: value }) });
      notify('success', `Comissão de convite salva: ${pctText(value)}. Vale para as próximas vendas.`);
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível salvar.'); }
    finally { setBusy(false); }
  }

  async function pay(ids: string[], name: string, total: unknown) {
    if (!ids.length || busy) return;
    if (!window.confirm(`Marcar como paga a comissão de convite de ${name} (${money(total)})? Faça o Pix antes.`)) return;
    setBusy(true);
    try {
      const result = await fetchAdmin('/api/v1/admin/comissoes-convite/pagar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids }) });
      notify('success', `${result?.pagas ?? ids.length} comissão(ões) marcada(s) como paga(s): ${money(result?.total)}.`);
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível marcar como paga.'); }
    finally { setBusy(false); }
  }

  return <Panel
    title="Comissão de quem convidou o afiliado"
    description={`O administrador que convidou ou cadastrou o afiliado ganha ${pctText(data?.pct ?? 10)} da taxa de administração de cada venda dele. Não muda a comissão do afiliado. A conta principal não entra.`}
    action={canPay ? <div className="admin-row-actions"><label className="admin-field" style={{ margin: 0 }}><span>Percentual padrão</span><input type="number" min={0} max={50} step="0.5" inputMode="decimal" value={pct} onChange={(event) => setPct(event.target.value)} style={{ width: 90 }} /></label><button type="button" className="admin-button admin-button-small" disabled={busy} onClick={() => void savePct()}>Salvar</button></div> : undefined}
  >
    <nav className="pool-status-tabs report-tabs comm-tabs" aria-label="Situação das comissões de convite">
      {TABS.map(([key, text]) => <button key={key} type="button" className={`report-tab ${tab === key ? 'is-current' : ''}`} aria-pressed={tab === key} onClick={() => { setTab(key); setOpen([]); }}>
        {text}<span className="comm-tab-total">{money(resumo[key]?.total ?? 0)}</span><span className="pool-tab-count">{resumo[key]?.quantidade ?? 0}</span>
      </button>)}
    </nav>
    {loading ? <div className="admin-loading"><span className="admin-spinner" /><p>Carregando…</p></div> : <>
      <Table minWidth={760}>
        <thead><tr><th>Quem convidou</th><th>Vendas</th><th>Total</th><th>Ações</th></tr></thead>
        <tbody>{groups.map((group) => {
          const isOpen = open.includes(group.usuarioId);
          const items = group.itens as RecordValue[];
          return <Fragment key={group.usuarioId}>
            <tr className={`comm-row${isOpen ? ' is-open' : ''}`}>
              <td data-label="Quem convidou"><strong>{group.nome}</strong><small>{group.chavePix ? `Pix: ${group.chavePix}` : 'sem chave Pix'}</small></td>
              <td data-label="Vendas" className="td-nowrap">{group.quantidade} {group.quantidade === 1 ? 'venda' : 'vendas'}</td>
              <td data-label="Total" className="td-nowrap"><strong className="comm-total">{money(group.total)}</strong></td>
              <td data-label="Ações"><div className="admin-row-actions">
                <button type="button" className="admin-button admin-button-small" aria-expanded={isOpen} onClick={() => setOpen((current) => current.includes(group.usuarioId) ? current.filter((id) => id !== group.usuarioId) : [...current, group.usuarioId])}>{isOpen ? 'Fechar extrato' : 'Ver extrato'}</button>
                {tab === 'pendente' && canPay && <button type="button" className="admin-button admin-button-small admin-button-primary" disabled={busy} onClick={() => void pay(items.map((item) => item.id as string), group.nome, group.total)}>Marcar como paga</button>}
              </div></td>
            </tr>
            {isOpen && <tr className="comm-detail"><td colSpan={4}>
              <div className="admin-table-scroll comm-statement"><table className="admin-table" style={{ minWidth: 760 }}>
                <thead><tr><th>Data da venda</th><th>Afiliado</th><th>Quem comprou</th><th>Bolão</th><th>Base</th><th>%</th><th>Comissão</th><th>{tab === 'paga' ? 'Pago em' : 'Situação'}</th></tr></thead>
                <tbody>{items.map((item) => <tr key={item.id}>
                  <td data-label="Data da venda" className="td-nowrap">{dateTime(item.criadoEm)}</td>
                  <td data-label="Afiliado">{item.afiliado?.nome}<small><code>{item.afiliado?.codigo}</code></small></td>
                  <td data-label="Quem comprou">{item.comprador}<small>{item.cotas} {item.cotas === 1 ? 'cota' : 'cotas'}</small></td>
                  <td data-label="Bolão">{poolLabel(item.bolao)}</td>
                  <td data-label="Base" className="td-nowrap">{money(item.baseCalculo)}</td>
                  <td data-label="%" className="td-nowrap">{pctText(item.percentual)}</td>
                  <td data-label="Comissão" className="td-nowrap"><strong>{money(item.valor)}</strong></td>
                  <td data-label={tab === 'paga' ? 'Pago em' : 'Situação'} className="td-nowrap">{tab === 'paga' ? dateOnly(item.pagoEm) : tab === 'cancelada' ? <small>{item.observacao ?? 'Venda cancelada'}</small> : <span className="status-chip status-warning">A pagar</span>}</td>
                </tr>)}</tbody>
              </table></div>
            </td></tr>}
          </Fragment>;
        })}</tbody>
      </Table>
      {!groups.length && <Empty title={tab === 'pendente' ? 'Nenhuma comissão de convite a pagar' : tab === 'paga' ? 'Nenhuma comissão de convite paga' : 'Nenhuma comissão de convite cancelada'} />}
    </>}
  </Panel>;
}

/** Na ficha do afiliado: quem convidou e o percentual. Só a conta principal muda. */
export function InviterInfo({ affiliateId, convite, notify, onSaved }: { affiliateId: string; convite: RecordValue | null | undefined; notify: Notify; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [config, setConfig] = useState<RecordValue | null>(null);
  const [who, setWho] = useState('');
  const [pct, setPct] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void fetchAdmin('/api/v1/admin/comissoes-convite/config').then(setConfig).catch(() => setConfig(null)); }, []);
  const own = convite?.comissaoConvitePct;
  const effective = own ?? convite?.pctPadrao ?? 10;
  const text = !convite?.convidadoPor ? 'Ninguém (sem comissão de convite)'
    : convite.convidadoPor.contaPrincipal ? `${convite.convidadoPor.nome} (conta principal, sem comissão de convite)`
    : `${convite.convidadoPor.nome} · ${pctText(effective)}${own === null || own === undefined ? ' (padrão)' : ''}`;

  function startEdit() {
    setWho(String(convite?.convidadoPor?.id ?? ''));
    setPct(own === null || own === undefined ? '' : String(Number(own)));
    setEditing(true);
  }
  async function save() {
    const pctValue = pct.trim() === '' ? null : Number(pct.replace(',', '.'));
    if (pctValue !== null && (!Number.isFinite(pctValue) || pctValue < 0 || pctValue > 50)) { notify('error', 'Use um percentual de 0 a 50, ou deixe vazio para usar o padrão.'); return; }
    setBusy(true);
    try {
      await fetchAdmin(`/api/v1/admin/afiliados/${affiliateId}/convite`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ convidadoPorUsuarioId: who || null, comissaoConvitePct: pctValue }) });
      notify('success', 'Quem convidou foi atualizado. Vale para as próximas vendas.');
      setEditing(false);
      onSaved();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível salvar.'); }
    finally { setBusy(false); }
  }

  if (!editing) return <span>{text}{config?.podeAlterar && <> <button type="button" className="admin-link-button" onClick={startEdit}>Alterar</button></>}</span>;
  const admins = (config?.administradores ?? []) as RecordValue[];
  return <div className="admin-row-actions" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
    <label className="admin-field" style={{ margin: 0 }}><span>Quem convidou</span><select value={who} onChange={(event) => setWho(event.target.value)}><option value="">Ninguém</option>{admins.map((admin) => <option key={admin.id} value={admin.id}>{admin.nome}</option>)}</select></label>
    <label className="admin-field" style={{ margin: 0 }}><span>% só deste afiliado</span><input type="number" min={0} max={50} step="0.5" inputMode="decimal" placeholder={`padrão ${pctText(convite?.pctPadrao ?? 10)}`} value={pct} onChange={(event) => setPct(event.target.value)} style={{ width: 120 }} /></label>
    <button type="button" className="admin-button admin-button-small admin-button-primary" disabled={busy} onClick={() => void save()}>Salvar</button>
    <button type="button" className="admin-button admin-button-small admin-button-ghost" disabled={busy} onClick={() => setEditing(false)}>Cancelar</button>
  </div>;
}
