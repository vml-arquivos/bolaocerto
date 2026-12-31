'use client';
import { SheetActions } from './person-sheet';
import css from './monitor.module.css';
import {actions,classify,encodeSelection,lookupFields,matchesParticipant,moneySum} from '../lib/monitor';
import { SaleReview } from './sale-review';

import { Timeline360 } from './timeline360';
import { PoolOverview } from './pool-overview';
import { drawLabel, matchesSheet } from '../lib/pool-sheet';
import { poolCode } from '../lib/pool-code';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ShareMenu } from './share-menu';
import { api, brl, chip, dateOnly, dateTime, Empty, ExportBar, Kpi, label, modalityNames, Notify, Panel, Progress, Rec, ReleaseBadge, Table } from './admin-ui';
import { AttachmentsPanel } from './admin-attachments';
import { useSearchParams } from 'next/navigation';
import { PersonCard, PersonList } from './admin-views/person-card';
import { AdminDrawer } from './admin-drawer';
import { StatementPanel } from './statement-panel';
import { authFetch } from './admin-ui';
import { FichaEmpty, FichaGrid, FichaHead, FichaSection, FichaStats, InfoList, KYC_TEXT, phoneText } from './admin-views/ficha';

/* -------------------------------------------------------------------------- */
/* CRM de clientes                                                         */
/* -------------------------------------------------------------------------- */

const SEGMENTS: Array<[string, string]> = [['', 'Todos'], ['vip', 'Clientes maiores (VIP)'], ['recorrente', 'Recorrentes'], ['novo', 'Novos'], ['inativo', 'Inativos'], ['inadimplente', 'Com pendência'], ['sem_compra', 'Ainda não compraram']];
const LEVEL_CLASS: Record<string, string> = { diamante: 'status-chip status-info', ouro: 'status-chip status-warning', prata: 'status-chip', bronze: 'status-chip', sem_compra: 'status-chip' };
export const StageChip = ({ etapa, nome }: { etapa: string; nome?: string }) => <span className={`crm-stage is-${etapa}`}>{nome ?? etapa}</span>;

/** Funil de vendas: uma linha por etapa, com a barra de quanto do total está ali e a ação sugerida. */
export function FunnelBoard({ funnel, selected, onSelect }: { funnel?: Rec; selected?: string; onSelect?: (key: string) => void }) {
  const stages: Rec[] = funnel?.etapas ?? [];
  const totals: Rec = funnel?.totais ?? {};
  const max = Math.max(1, ...stages.map((stage) => Number(stage.clientes) || 0));
  if (!funnel) return null;
  return <>
    <div className="admin-kpi-grid admin-kpi-grid-four">
      <Kpi label="Cadastraram" value={totals.cadastrados ?? 0} tone="blue" />
      <Kpi label="Já reservaram" value={totals.jaReservaram ?? 0} hint={`${totals.reservaramPct ?? 0}% dos cadastros`} tone="amber" />
      <Kpi label="Já pagaram" value={totals.jaPagaram ?? 0} hint={`${totals.pagaramPct ?? 0}% dos cadastros`} tone="green" />
      <Kpi label="Pagaram de quem reservou" value={`${totals.pagaramDeReservaramPct ?? 0}%`} tone="violet" />
    </div>
    <div className="crm-funnel">{stages.map((stage) => <button type="button" key={stage.chave} className={`crm-funnel-step ${selected === stage.chave ? 'is-on' : ''}`} onClick={() => onSelect?.(stage.chave)} disabled={!onSelect}>
      <span>{stage.nome}</span><strong>{stage.clientes}</strong>
      <span className="crm-funnel-bar" aria-hidden="true"><i style={{ width: `${Math.round(((Number(stage.clientes) || 0) / max) * 100)}%` }} /></span>
      <small>{stage.acao}</small>
    </button>)}</div>
  </>;
}

const LevelChip = ({ nivel, nome }: { nivel: string; nome?: string }) => <span className={LEVEL_CLASS[nivel] ?? 'status-chip'}>{nome ?? label(nivel)}</span>;

export function CrmView({ notify, onEditUser, refreshKey = 0 }: { notify: Notify; onEditUser?: (id: string) => void; refreshKey?: number }) {
  const [overview, setOverview] = useState<Rec | null>(null);
  const [list, setList] = useState<Rec | null>(null);
  const [segment, setSegment] = useState('');
  const [level, setLevel] = useState('');
  const [stage, setStage] = useState('');
  const [order, setOrder] = useState('nome');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const urlParams = useSearchParams();
  const [affiliate, setAffiliate] = useState(() => urlParams?.get('afiliado') ?? '');
  const [affiliates, setAffiliates] = useState<Rec[]>([]);
  useEffect(() => { const fromUrl = urlParams?.get('afiliado') ?? ''; setAffiliate(fromUrl); setPage(1); }, [urlParams]);
  useEffect(() => {
    void api('/api/v1/admin/afiliados?page=1&pageSize=100&status=aprovado').then((data: Rec) => setAffiliates((data.items ?? []).map((item: Rec) => ({ id: item.id, nome: item.usuario?.nome ?? item.codigoAfiliado, codigo: item.codigoAfiliado })).sort((a: Rec, b: Rec) => String(a.nome).localeCompare(String(b.nome), 'pt-BR')))).catch(() => setAffiliates([]));
  }, []);

  const params = useCallback(() => {
    const entries: Record<string, string> = { ordenar: order };
    if (affiliate) entries.afiliadoId = affiliate;
    if (segment) entries.segmento = segment;
    if (level) entries.nivel = level;
    if (stage) entries.etapa = stage;
    if (term) entries.busca = term;
    return entries;
  }, [segment, level, stage, order, term, affiliate]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const search = new URLSearchParams({ ...params(), pagina: String(page), porPagina: '25' });
      const [summary, rows] = await Promise.all([api('/api/v1/admin/crm/resumo'), api(`/api/v1/admin/crm/apostadores?${search.toString()}`)]);
      setOverview(summary); setList(rows);
    } catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Não foi possível carregar os clientes.'); }
    finally { setLoading(false); }
  }, [params, page, notify]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  const totals = overview?.totais ?? {};
  const criteria = overview?.criterios ?? {};
  const open = (id: string) => setSelected(id);

  const affiliateName = affiliates.find((item) => item.id === affiliate)?.nome;
  return <div className="crm-page">
    <div className="admin-page-heading"><div><h1>Clientes (cotistas)</h1></div></div>

    {selected && <ClientFicha key={selected} id={selected} onClose={() => setSelected(null)} onChanged={() => void load()} notify={notify} onEdit={onEditUser ? (userId) => { setSelected(null); onEditUser(userId); } : undefined} />}

    <div className="admin-kpi-grid">
      <Kpi label="Clientes cadastrados" value={totals.cadastrados ?? 0} hint={`${totals.compradores ?? 0} já compraram`} tone="blue" />
      <Kpi label="Quanto pagaram" value={brl(totals.receitaTotal)} tone="green" />
      <Kpi label="Ticket médio por cliente" value={brl(totals.ticketMedioPorCliente)} tone="violet" />
      <Kpi label="Receita dos VIP" value={brl(totals.receitaVip)} hint={`${totals.participacaoVipPct ?? 0}% da receita`} tone="amber" />
      <Kpi label="Reativar (VIP inativos)" value={(overview?.reativar ?? []).length} tone="rose" />
    </div>

    <Panel title="Funil de vendas">
      <FunnelBoard funnel={overview?.funil} selected={stage} onSelect={(key) => { setStage(key === stage ? '' : key); setPage(1); }} />
    </Panel>

    <Panel title="Níveis de cliente">
      <div className="admin-kpi-grid admin-kpi-grid-four">{(overview?.niveis ?? []).map((tier: Rec) => <Kpi key={tier.nivel} label={tier.nome} value={tier.clientes} hint={`${brl(tier.valor)} investidos`} tone={tier.nivel === 'diamante' ? 'violet' : tier.nivel === 'ouro' ? 'amber' : tier.nivel === 'prata' ? 'blue' : 'green'} />)}</div>
      
    </Panel>

    <div className="admin-two-col">
      <Panel title="Maiores clientes">
        <ol className="crm-rank-list">{(overview?.maioresApostadores ?? []).map((row: Rec, index: number) => <li key={row.id}>
          <span className="crm-rank-pos">{index + 1}</span>
          <div className="crm-rank-who"><button className="admin-link-button" onClick={() => open(row.id)}>{row.nome}</button><small>{row.cotasPagas} {row.cotasPagas === 1 ? 'cota' : 'cotas'} · {row.boloesDistintos} {row.boloesDistintos === 1 ? 'bolão' : 'bolões'} · última compra {dateOnly(row.ultimaCompraEm)}</small></div>
          <div className="crm-rank-value"><strong>{brl(row.totalGasto)}</strong><LevelChip nivel={row.nivel} nome={row.nivelNome} /></div>
        </li>)}</ol>
        {!(overview?.maioresApostadores ?? []).length && <Empty text="Ainda não há compras pagas" />}
      </Panel>
      <Panel title="Para reativar">
        <Table minWidth={420}><thead><tr><th>Cliente</th><th>Nível</th><th>Investido</th><th>Sem comprar</th></tr></thead><tbody>{(overview?.reativar ?? []).map((row: Rec) => <tr key={row.id}><td><button className="admin-link-button" onClick={() => open(row.id)}>{row.nome}</button></td><td>{row.nivelNome}</td><td className="td-nowrap">{brl(row.totalGasto)}</td><td>{row.diasSemComprar} dias</td></tr>)}</tbody></Table>
        {!(overview?.reativar ?? []).length && <Empty text="Nenhum cliente maior inativo" />}
        {(overview?.acompanhamentos ?? []).length > 0 && <><h3 style={{ margin: '18px 0 8px', fontSize: 13 }}>Contatos programados (próximos 7 dias)</h3><Table minWidth={360}><tbody>{overview!.acompanhamentos.map((row: Rec) => <tr key={row.id}><td><button className="admin-link-button" onClick={() => open(row.id)}>{row.nome}</button></td><td className="td-date">{dateTime(row.proximoContatoEm)}</td></tr>)}</tbody></Table></>}
      </Panel>
    </div>

    <Panel title="Todos os clientes" action={<ExportBar path="/api/v1/admin/crm/apostadores" params={params()} id="clientes" onError={(text) => notify('error', text)} />}>
      {affiliate && <p className="admin-help crm-affiliate-note">Clientes de <strong>{affiliateName ?? 'afiliado selecionado'}</strong>: indicados, quem comprou pelo afiliado e quem está nos grupos dele. <button type="button" className="admin-link-button" onClick={() => { setAffiliate(''); setPage(1); }}>Ver todos</button></p>}
      {stage && <p className="admin-help">Filtrando pela etapa do funil. <button type="button" className="admin-link-button" onClick={() => { setStage(''); setPage(1); }}>Limpar filtro</button></p>}
      <div className="admin-chip-row" role="tablist" aria-label="Segmentos">{SEGMENTS.map(([key, title]) => { const count = key ? (overview?.segmentos ?? []).find((item: Rec) => item.chave === key)?.clientes : totals.cadastrados; return <button key={key || 'todos'} role="tab" aria-selected={segment === key} className={`admin-chip-button ${segment === key ? 'is-current' : ''}`} onClick={() => { setSegment(key); setPage(1); }}>{title}<strong>{count ?? 0}</strong></button>; })}</div>
      <form className="admin-toolbar-filters crm-filters" style={{ marginBottom: 14 }} onSubmit={(event: FormEvent) => { event.preventDefault(); setTerm(search.trim()); setPage(1); }}>
        <label className="admin-field crm-filter-search"><span>Buscar</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nome, e-mail, CPF ou etiqueta" /></label>
        <label className="admin-field"><span>Nível</span><select value={level} onChange={(event) => { setLevel(event.target.value); setPage(1); }}><option value="">Todos</option><option value="diamante">Diamante</option><option value="ouro">Ouro</option><option value="prata">Prata</option><option value="bronze">Bronze</option></select></label>
        <label className="admin-field"><span>Afiliado</span><select value={affiliate} onChange={(event) => { setAffiliate(event.target.value); setPage(1); }}><option value="">Todos</option>{affiliates.map((item) => <option key={item.id} value={item.id}>{item.nome}</option>)}{affiliate && !affiliates.some((item) => item.id === affiliate) && <option value={affiliate}>Afiliado selecionado</option>}</select></label>
        <label className="admin-field"><span>Ordenar por</span><select value={order} onChange={(event) => { setOrder(event.target.value); setPage(1); }}><option value="gasto">Maior investimento</option><option value="cotas">Mais cotas</option><option value="boloes">Mais bolões</option><option value="ultima">Compra mais recente</option><option value="nome">Nome (A–Z)</option></select></label>
        <button className="admin-button admin-button-primary" type="submit">Buscar</button>
      </form>
      {loading && <div className="admin-spinner" aria-label="Carregando" />}
      <PersonList label="Clientes">{(list?.items ?? []).map((row: Rec) => <PersonCard
        key={row.id}
        selected={selected === row.id}
        name={row.nome}
        subtitle={<>{row.email}{row.telefone ? ` · ${row.telefone}` : ''}</>}
        status={<StageChip etapa={row.etapa} nome={row.etapaNome} />}
        tags={<><LevelChip nivel={row.nivel} nome={row.nivelNome} />{(row.segmentoNomes ?? []).map((name: string) => <span key={name} className="status-chip">{name}</span>)}{row.afiliadoNome || row.afiliadoOrigem ? <span className="status-chip status-info">Afiliado: {row.afiliadoNome ?? row.afiliadoOrigem}</span> : <span className="status-chip">Sem afiliado</span>}{(row.etiquetas ?? []).length > 0 && <small className="pc-hashtags">#{row.etiquetas.join(' #')}</small>}</>}
        stats={[
          { label: 'Investido', value: brl(row.totalGasto), hint: row.compras ? `ticket ${brl(row.ticketMedio)}` : undefined },
          { label: 'Cotas', value: row.cotasPagas ?? 0, hint: `${row.boloesDistintos ?? 0} ${row.boloesDistintos === 1 ? 'bolão' : 'bolões'}` },
          { label: 'Última compra', value: row.ultimaCompraEm ? dateOnly(row.ultimaCompraEm) : '—', hint: row.ultimaCompraEm ? `há ${row.diasSemComprar} dia(s)` : undefined },
          { label: 'Pendente', value: row.valorPendente > 0 ? brl(row.valorPendente) : '—', hint: row.reservasVencidas > 0 ? `${row.reservasVencidas} vencida(s)` : undefined },
        ]}
        footer={row.proximaAcao ? <small>{row.proximaAcao}</small> : undefined}
        actions={<><button className="admin-button admin-button-small admin-button-ghost" onClick={() => open(row.id)}>Abrir ficha</button>{onEditUser && <button className="admin-button admin-button-small admin-button-ghost" onClick={() => { setSelected(null); onEditUser(row.id); }}>Editar / excluir</button>}</>}
      />)}</PersonList>
      {!loading && !(list?.items ?? []).length && <Empty text="Nenhum cliente encontrado" />}
      {(list?.paginas ?? 1) > 1 && <div className="admin-row-actions" style={{ marginTop: 14 }}><button className="admin-button admin-button-small admin-button-ghost" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>← Anterior</button><span className="admin-help" style={{ margin: 0 }}>Página {list?.pagina} de {list?.paginas} · {list?.total} clientes</span><button className="admin-button admin-button-small admin-button-ghost" disabled={page >= (list?.paginas ?? 1)} onClick={() => setPage((value) => value + 1)}>Próxima →</button></div>}
    </Panel>
  </div>;
}

/** Ficha completa do cliente (cotista). Usada no CRM e em "Equipe e acessos". */
export function ClientFicha({ id, onClose, onChanged, notify, onEdit }: { id: string; onClose: () => void; onChanged: () => void; notify: Notify; onEdit?: (id: string) => void }) {
  const [data, setData] = useState<Rec | null>(null);
  const [note, setNote] = useState('');
  const [tags, setTags] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetLink, setResetLink] = useState('');

  const load = useCallback(async () => {
    try {
      const result = await api(`/api/v1/admin/crm/apostadores/${id}`);
      setData(result); setTags((result.etiquetas ?? []).join(', ')); setNext(result.proximoContatoEm ? String(result.proximoContatoEm).slice(0, 10) : '');
    } catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Não foi possível abrir a ficha.'); onClose(); }
  }, [id, notify, onClose]);
  useEffect(() => { void load(); }, [load]);

  async function saveNote(event: FormEvent) {
    event.preventDefault(); if (note.trim().length < 2) return; setBusy(true);
    try { await api(`/api/v1/admin/crm/apostadores/${id}/notas`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ texto: note }) }); setNote(''); notify('success', 'Nota registrada.'); await load(); }
    catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Não foi possível salvar a nota.'); } finally { setBusy(false); }
  }
  async function generateResetLink() {
    if (!window.confirm('Gerar um link de redefinição de senha para este cliente? O link vale por 1 hora e a ação fica registrada na auditoria.')) return;
    setBusy(true);
    try { const result = await api(`/api/v1/admin/usuarios/${id}/redefinicao-senha`, { method: 'POST' }); setResetLink(String(result.link ?? '')); notify('success', 'Link gerado. Envie ao cliente por um canal seguro.'); }
    catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Não foi possível gerar o link.'); } finally { setBusy(false); }
  }
  async function resetTwoFactor() {
    if (!window.confirm('Desligar a verificação em duas etapas desta conta e encerrar as sessões dela? Use quando a pessoa perdeu o celular e os códigos de recuperação. A ação fica registrada na auditoria.')) return;
    setBusy(true);
    try { await api(`/api/v1/admin/usuarios/${id}/2fa/redefinir`, { method: 'POST' }); notify('success', '2FA desligado. A pessoa já pode entrar só com a senha e ativar de novo.'); }
    catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Não foi possível redefinir o 2FA.'); } finally { setBusy(false); }
  }
  async function saveProfile(event: FormEvent) {
    event.preventDefault(); setBusy(true);
    try {
      await api(`/api/v1/admin/crm/apostadores/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ etiquetas: tags.split(',').map((tag) => tag.trim()).filter(Boolean), proximoContatoEm: next ? new Date(`${next}T12:00:00-03:00`).toISOString() : null }) });
      notify('success', 'Acompanhamento atualizado.'); await load(); onChanged();
    } catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Não foi possível salvar.'); } finally { setBusy(false); }
  }

  if (!data) return <AdminDrawer size="page" title="Abrindo ficha…" onClose={onClose}><div className="admin-spinner" aria-label="Carregando" /></AdminDrawer>;
  const profile = data.perfil ?? {}; const metrics = data.metricas ?? {};
  return <AdminDrawer size="page" title="Ficha do cliente" subtitle={profile.nome} onClose={onClose} actions={onEdit ? <button type="button" className="admin-button admin-button-small admin-button-ghost" onClick={() => onEdit(id)}>Editar conta</button> : undefined}>
    <SheetActions id={id} />
    <div className="ficha">
      <FichaHead
        name={profile.nome ?? 'Cliente'}
        lines={[profile.email, phoneText(profile.telefone), profile.cpf && `CPF ${profile.cpf}`, profile.cidade && `${profile.cidade}${profile.uf ? `/${profile.uf}` : ''}`]}
        chips={<>{metrics.etapa && <StageChip etapa={metrics.etapa} nome={metrics.etapaNome} />}<LevelChip nivel={metrics.nivel ?? 'sem_compra'} nome={metrics.nivelNome} />{(metrics.segmentoNomes ?? []).map((name: string) => <span key={name} className="status-chip">{name}</span>)}{profile.afiliadoOrigem ? <span className="status-chip status-info">Afiliado: {profile.afiliadoOrigem.nome}</span> : <span className="status-chip">Sem afiliado</span>}</>}
      />
      {profile.exclusaoSolicitadaEm && <div className="admin-callout admin-callout-warning"><strong>Pediu a exclusão da conta (LGPD)</strong> em {dateOnly(profile.exclusaoSolicitadaEm)}. Cotas em andamento e dados fiscais precisam ser mantidos pelo prazo legal.</div>}
      <FichaStats items={[
        { label: 'Total investido', value: brl(metrics.totalGasto), hint: `${metrics.compras ?? 0} compra(s) · ticket ${brl(metrics.ticketMedio)}`, tone: 'green' },
        { label: 'Cotas pagas', value: metrics.cotasPagas ?? 0, hint: `${metrics.boloesDistintos ?? 0} bolão(ões)` },
        { label: 'Última compra', value: metrics.ultimaCompraEm ? dateOnly(metrics.ultimaCompraEm) : '—', hint: metrics.diasSemComprar != null ? `há ${metrics.diasSemComprar} dia(s)` : 'nunca comprou' },
        { label: 'Pendente', value: brl(metrics.valorPendente), hint: `${metrics.cotasPendentes ?? 0} cota(s) aguardando`, tone: Number(metrics.valorPendente) > 0 ? 'amber' : undefined },
        { label: 'Prêmios', value: brl(metrics.premiosGanhos ?? 0), tone: Number(metrics.premiosGanhos) > 0 ? 'green' : undefined },
      ]} />
      <FichaGrid>
        <div className="ficha-col">
          <FichaSection title="Dados">
            <InfoList rows={[
              ['Nome', profile.nome], ['CPF', profile.cpf], ['E-mail', profile.email], ['Celular', phoneText(profile.telefone)],
              ['Cidade', profile.cidade ? `${profile.cidade}${profile.uf ? `/${profile.uf}` : ''}` : null], ['Cadastro', dateOnly(profile.cadastradoEm)],
              ['Indicado por', profile.afiliadoOrigem ? `${profile.afiliadoOrigem.nome} (${profile.afiliadoOrigem.codigo})` : 'Cadastro direto'], ['Verificação', KYC_TEXT[profile.statusKyc] ?? label(profile.statusKyc)],
            ]} />
            {metrics.proximaAcao && <p className="admin-help" style={{ margin: '12px 0 0' }}><strong>Próximo passo:</strong> {metrics.proximaAcao}</p>}
          </FichaSection>
          <FichaSection title="Acompanhamento">
            <form onSubmit={saveProfile} className="ficha-form">
              <label className="admin-field"><span>Etiquetas</span><input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="vip, prefere mega" /></label>
              <label className="admin-field"><span>Próximo contato</span><input type="date" value={next} onChange={(event) => setNext(event.target.value)} /></label>
              <div><button className="admin-button admin-button-primary admin-button-small" disabled={busy}>Salvar</button></div>
            </form>
          </FichaSection>
          <FichaSection title="Notas">
            <form onSubmit={saveNote} style={{ display: 'grid', gap: 8 }}>
              <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Escreva uma nota" aria-label="Nova nota" />
              <div><button className="admin-button admin-button-small" disabled={busy || note.trim().length < 2}>Registrar nota</button></div>
            </form>
            {(data.notas ?? []).map((item: Rec) => <div className="admin-note" key={item.id}>{item.texto}<small>{item.autor} · {dateTime(item.criadoEm)}</small></div>)}
          </FichaSection>
          <FichaSection title="Acesso">
            <div className="ficha-actions"><button type="button" className="admin-button admin-button-small admin-button-ghost" disabled={busy} onClick={() => void generateResetLink()}>Link para nova senha</button><button type="button" className="admin-button admin-button-small admin-button-ghost" disabled={busy} onClick={() => void resetTwoFactor()}>Redefinir 2FA</button></div>
            {resetLink && <div className="admin-callout" style={{ marginTop: 10 }}><strong>Link (vale 1 hora, uso único):</strong><input readOnly value={resetLink} onFocus={(event) => event.currentTarget.select()} style={{ width: '100%', marginTop: 6 }} aria-label="Link de redefinição" /><button type="button" className="admin-button admin-button-small" style={{ marginTop: 8 }} onClick={() => void navigator.clipboard?.writeText(resetLink).then(() => notify('success', 'Link copiado.')).catch(() => undefined)}>Copiar link</button><span style={{ marginLeft: 8 }}><ShareMenu variant="admin" label="Enviar ao titular" title="Redefinir a senha do Bolão Livre" text="Use este link pessoal (vale 1 hora, uso único) para criar uma nova senha no Bolão Livre. Não repasse a ninguém:" url={resetLink} /></span></div>}
          </FichaSection>
        </div>
        <div className="ficha-col">
          <FichaSection title="Participações">
            {(data.historico ?? []).length ? <ul className="ficha-list">{(data.historico ?? []).map((row: Rec) => <li key={row.id}>
              <div><strong>{modalityNames[row.modalidade] ?? row.modalidade} #{row.concurso}</strong><small>{dateTime(row.criadoEm)} · {row.quantidade} {row.quantidade === 1 ? 'cota' : 'cotas'}</small></div>
              <div className="ficha-right"><SaleReview kind="share" row={{...row,comprador:{nome:profile.nome,email:profile.email}}}/><strong>{brl(row.valor)}</strong><span className={chip(row.status)}>{label(row.status)}</span></div>
            </li>)}</ul> : <FichaEmpty text="Nenhuma participação ainda." />}
          </FichaSection>
          <FichaSection title="Modalidades preferidas">
            {(data.modalidadesPreferidas ?? []).length ? <ul className="ficha-list">{(data.modalidadesPreferidas ?? []).map((row: Rec) => <li key={row.modalidade}><div><strong>{modalityNames[row.modalidade] ?? row.modalidade}</strong><small>{row.cotas} {row.cotas === 1 ? 'cota' : 'cotas'}</small></div><div className="ficha-right"><strong>{brl(row.valor)}</strong></div></li>)}</ul> : <FichaEmpty text="Sem compras pagas." />}
          </FichaSection>
        </div>
      </FichaGrid>
      <StatementPanel endpoint={`/api/v1/admin/relatorios/extrato-cliente/${id}`} fetcher={authFetch} title="Extrato do cliente" />
    </div>
  </AdminDrawer>;
}

/* -------------------------------------------------------------------------- */
/* Controle de cotas por bolão                                                */
/* -------------------------------------------------------------------------- */

const FILTERS: Array<[string, string]> = [['todos', 'Todas'], ['pagas', 'Pagas'], ['aguardando', 'Aguardando pagamento'], ['canceladas', 'Canceladas'],['divergencias','Divergências'],['fiscal','Notas a conferir'],['vencidas','Reservas vencidas'],['transferencia','Transferências incompletas']];

export function PoolControlView({ notify }: { notify: Notify }) {
  const [term,setTerm]=useState('');
  const requestedShare=useSearchParams().get('cota');
  const requested=useSearchParams().get('bolao');
  const requestedFocus=useSearchParams().get('foco');
  const [pools,setPools]=useState<Rec[]>([]);
  const [loading,setLoading]=useState(true);
  const [selected,setSelected]=useState<string|null>(null);
  const [focus,setFocus]=useState('todos');
  const [only,setOnly]=useState('');
  const [group,setGroup]=useState('');
  const [order,setOrder]=useState('prioridade');
  const [error,setError]=useState('');
  const [stamp,setStamp]=useState(0);
  const seq=useRef(0);
  const open=(id:string,key='todos')=>{setFocus(key);setSelected(id)};
  const closePool=useCallback(()=>{setSelected(null);setFocus('todos')},[]);
  useEffect(()=>{if(requested&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requested)){
    setFocus(actions.find(([key])=>key===requestedFocus)?.[0]??'todos');setSelected(requested)
  }},[requested,requestedFocus,requestedShare]);
  const load=useCallback(async()=>{
    const id=++seq.current;
    setLoading(true);
    try{
      const result=await api<Rec[]>('/api/v1/admin/relatorios/boloes?monitor=1');
      if(id!==seq.current)return;
      setPools(result);setStamp(Date.now());setError('');
    }catch(e){if(id===seq.current)setError('Falha ao atualizar. '+(e instanceof Error?e.message:''))}
    finally{if(id===seq.current)setLoading(false)}
  },[]);
  useEffect(()=>{void load();return ()=>{seq.current++}},[load]);
  const filtered=pools.filter(p=>matchesSheet(term,[p.id,poolCode(p.id),p.grupo,p.concurso,modalityNames[p.modalidade],p.modalidade])&&(!group||(group==='ativos'?['aberto','fechado','rascunho'].includes(p.status)&&!p.arquivado&&!p.teste:group==='teste'?p.teste:group==='arquivo'?p.arquivado:p.status===group)));
  const marked=filtered.map(pool=>({pool,reasons:classify(pool,stamp)}));
  const count=(key:string)=>marked.filter(x=>x.reasons.some(r=>r.key===key)).length;
  const chosen=marked.filter(x=>!only||(only==='critico'?x.reasons.some(r=>r.priority===0):x.reasons.some(r=>r.key===only)));
  if(order==='prioridade')chosen.sort((a,b)=>(a.reasons[0]?.priority??3)-(b.reasons[0]?.priority??3)||Date.parse(a.pool.corte)-Date.parse(b.pool.corte));
  if(order==='sorteio')chosen.sort((a,b)=>Date.parse(a.pool.sorteio)-Date.parse(b.pool.sorteio));
  if(order==='receita')chosen.sort((a,b)=>Number(b.pool.receita)-Number(a.pool.receita));
  const visible=chosen.map(x=>x.pool);
  const selection=encodeSelection(visible.map(p=>p.id));
  const totals={pagas:moneySum(visible,'cotasPagas'),aguardando:moneySum(visible,'cotasAguardando'),receita:moneySum(visible,'receita'),aReceber:moneySum(visible,'aReceber')};
  return <>
    <div className="admin-page-heading"><div><h1>Acompanhar bolão</h1></div><button className="admin-button" disabled={loading} onClick={()=>void load()}>{loading?'Atualizando…':'Atualizar'}</button></div>
    {selected&&<PoolDetail key={selected+(requestedShare??'')} initialShare={selected===requested?requestedShare:null} initialFocus={focus} id={selected} onClose={closePool} onChanged={load} notify={notify}/>}
    {error&&<p role="alert" className={css.problem}>{error} {stamp?'Exibindo a última consulta.':''}</p>}
    <section className={css.panel} aria-label="Prioridades dos bolões">
    <h2>O que precisa de atenção</h2>
    <p>Selecione um tema para filtrar. Clique no aviso de um bolão para conferir a ficha. Um bolão pode ter vários avisos.</p>
    <div className={css.tools}>
      <input type="search" aria-label="Localizar bolão por código BL, modalidade, concurso ou grupo" placeholder="Código BL, modalidade, concurso ou grupo" value={term} onChange={e=>setTerm(e.target.value)}/>
      <select aria-label="Situação do bolão" value={group} onChange={e=>setGroup(e.target.value)}><option value="">Todas as situações</option><option value="ativos">Em andamento sem testes e arquivados</option>{['rascunho','aberto','fechado','registrado','apurado','cancelado','teste','arquivo'].map(x=><option key={x} value={x}>{x==='arquivo'?'Arquivados':x[0]!.toUpperCase()+x.slice(1)}</option>)}</select>
      <select aria-label="Ordenar bolões" value={order} onChange={e=>setOrder(e.target.value)}><option value="prioridade">Prioridade e prazo</option><option value="sorteio">Data do sorteio (crescente)</option><option value="receita">Maior receita</option><option value="cadastro">Cadastro recente</option></select>
      <button className="admin-button" onClick={()=>{setOnly('');setTerm('');setGroup('');setOrder('prioridade')}}>Limpar filtros</button>
    </div>
    <div className={css.bar}>
      <button aria-pressed={!only} onClick={()=>setOnly('')}>Todos <b>{filtered.length}</b></button>
      <button aria-pressed={only==='critico'} onClick={()=>setOnly(only==='critico'?'':'critico')}>Urgentes <b>{marked.filter(x=>x.reasons.some(r=>r.priority===0)).length}</b></button>
      {actions.map(([key,title])=><button key={key} aria-pressed={only===key} onClick={()=>setOnly(only===key?'':key)}>{title} <b>{count(key)}</b></button>)}
    </div>
    <small aria-live="polite">{visible.length} de {pools.length} bolões carregados · Indicadores e exportação da seleção acompanham o filtro. {stamp?'Atualizado em '+dateTime(new Date(stamp).toISOString()):''}</small>
    {pools.length===300&&<p>Exibindo os 300 cadastros mais recentes.</p>}
    {pools.length===300&&!loading&&!error&&<details><summary>Relatório geral sem filtros (até 3.000 bolões)</summary><ExportBar path="/api/v1/admin/relatorios/boloes" id="controle-geral" onError={text=>notify('error',text)}/></details>}
    </section>
    <div className="admin-kpi-grid admin-kpi-grid-four">
      <Kpi label="Bolões" value={visible.length} tone="blue" />
      <Kpi label="Cotas pagas" value={totals.pagas} hint={`${totals.aguardando} aguardando pagamento`} tone="green" />
      <Kpi label="Receita paga" value={brl(totals.receita)} tone="violet" />
      <Kpi label="A receber" value={brl(totals.aReceber)} tone="amber" />
    </div>
    <Panel title="Bolões e ocupação das cotas" action={selection&&!loading&&!error?<ExportBar path="/api/v1/admin/relatorios/boloes" params={{selecao:selection}} id="controle-cotas" onError={text=>notify('error',text)}/>:undefined}>
    {loading&&<div className="admin-spinner" aria-label="Carregando"/>}
      <Table minWidth={1200}><thead><tr><th>Bolão</th><th>Sorteio</th><th>Situação</th><th>Ocupação</th><th>Pagas</th><th>Aguardando</th><th>Livres</th><th>Participantes</th><th>A receber</th><th>Receita</th><th></th></tr></thead><tbody>{chosen.map(({pool,reasons}) => <tr key={pool.id}><td><button className="admin-button admin-button-small" onClick={()=>open(pool.id)}>{poolCode(pool.id)}</button>{pool.teste&&<small>Teste</small>}{pool.arquivado&&<small>Arquivado</small>}<strong>{modalityNames[pool.modalidade] ?? pool.modalidade} #{pool.concurso}</strong><small>{pool.grupo} · {brl(pool.valorCota)}/cota</small></td><td className="td-date">{drawLabel(pool,dateTime)}<small>Limite {dateTime(pool.corte)}</small></td><td><span className={chip(pool.status)}>{label(pool.status)}</span> <ReleaseBadge release={pool.gatilhoLiberacao === null ? null : { condicional: true, liberado: pool.liberado, gatilho: pool.gatilhoLiberacao }} />{reasons.map(r=><button key={r.key} className={css.issue} data-level={r.priority} onClick={()=>open(pool.id,r.key)}>{r.label} ›</button>)}</td><td style={{ minWidth: 130 }}>{pool.percentualVendido === null ? 'Ilimitadas' : <><Progress value={pool.percentualVendido} tone={pool.percentualVendido >= 100 ? 'green' : 'blue'} /><small>{pool.percentualVendido}% de {pool.totalCotas}</small></>}</td><td><strong>{pool.cotasPagas}</strong></td><td>{pool.cotasAguardando}</td><td>{pool.cotasLivres === null ? '∞' : pool.cotasLivres}</td><td>{pool.participantes}</td><td className="td-nowrap">{brl(pool.aReceber)}</td><td><strong>{brl(pool.receita)}</strong>{pool.divergencias>0&&<small className={css.problem}>Confirmado {brl(pool.confirmadoCentavos/100)}</small>}</td><td><button className="admin-button admin-button-small" onClick={() => open(pool.id)}>Abrir</button></td></tr>)}</tbody></Table>
      {!loading && !error && !visible.length && <Empty text={pools.length ? "Nenhum bolão encontrado com esta busca" : "Nenhum bolão cadastrado"} />}
    </Panel>
  </>;
}

export function PoolDetail({ id, onClose, onChanged, notify, onRegister,initialShare,initialFocus='todos' }: { initialShare?:string|null; initialFocus?:string; onRegister?: () => void; id: string; onClose: () => void; onChanged: () => void; notify: Notify }) {
  const [data, setData] = useState<Rec | null>(null);
  const attachmentCount = useRef<number | null>(null);
  const [person, setPerson] = useState(initialShare&&/^[a-f0-9-]{36}$/i.test(initialShare)?initialShare:'');
  const [filter, setFilter] = useState(()=>FILTERS.some(([k])=>k===initialFocus)?initialFocus:'todos');
  const ready=!!data;
  useEffect(()=>{
    if(!ready)return;
    if(initialFocus==='todos'){if(initialShare)document.getElementById('bl-participants')?.focus();return;}
    const anchor=['prova','visibilidade','registro'].includes(initialFocus)?'bl-files':initialFocus==='jogos'?'bl-games':['fiscal','divergencias','vencidas','transferencia'].includes(initialFocus)?'bl-participants':'bl-issues';
    const node=document.getElementById(anchor);
    if(anchor==='bl-games'&&node?.parentElement instanceof HTMLDetailsElement)node.parentElement.open=true;
    node?.focus();
  },[ready,initialFocus,initialShare]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setData(await api(`/api/v1/admin/relatorios/boloes/${id}`)); }
    catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Não foi possível abrir o bolão.'); onClose(); }
  }, [id, notify, onClose]);
  useEffect(() => { void load(); }, [load]);

  const refreshProof = useCallback((count: number) => {
    const before = attachmentCount.current;
    attachmentCount.current = count;
    if (before !== null && before !== count) { void load(); onChanged(); }
  }, [load, onChanged]);

  async function release() {
    if (!window.confirm('Liberar as cotas deste bolão agora, mesmo sem o prêmio ter atingido o gatilho?')) return;
    setBusy(true);
    try { await api(`/api/v1/admin/boloes/${id}/liberar`, { method: 'POST' }); notify('success', 'Cotas liberadas para venda.'); await load(); onChanged(); }
    catch (failure) { notify('error', failure instanceof Error ? failure.message : 'Não foi possível liberar.'); } finally { setBusy(false); }
  }

  if (!data) return <AdminDrawer size="page" title="Abrindo bolão…" onClose={onClose}><div className="admin-spinner" aria-label="Carregando" /></AdminDrawer>;
  const summary = data.resumo ?? {}; const gate = data.liberacao ?? {};
  const rows: Rec[] = (data.linhas ?? []).filter((row: Rec) => {
    return matchesSheet(person,lookupFields(row))&&matchesParticipant(row,filter);
  });
  return <AdminDrawer size="page" title={`${poolCode(id)} · ${modalityNames[summary.modalidade] ?? summary.modalidade} · concurso ${summary.concurso}`} subtitle={`${summary.grupo} · sorteio ${drawLabel(summary,dateTime)} · cota ${brl(summary.valorCota)} · taxa de administração ${summary.taxaAdministracaoPct}%`} onClose={onClose} actions={<ExportBar path={`/api/v1/admin/relatorios/boloes/${id}`} id={`bolao-${poolCode(id)}`} small={false} onError={(text) => notify('error', text)} />}>
    <div className="admin-row-actions">
      <button type="button" className="admin-button admin-button-small" onClick={() => void load()}>Atualizar ficha</button>
      {onRegister && <button type="button" className="admin-button admin-button-small" onClick={onRegister}>Abrir registro</button>}
      <button type="button" className="admin-button admin-button-small" onClick={() => document.getElementById('bl-participants')?.focus()}>Compradores</button>
      <button type="button" className="admin-button admin-button-small" onClick={() => document.getElementById('bl-files')?.focus()}>Comprovantes</button>
    </div>
    {gate.condicional && <div className={`admin-toast ${gate.liberado ? 'admin-toast-success' : 'admin-toast-error'}`} role="status" style={{ position: 'static', marginBottom: 14 }}><strong>{gate.liberado ? 'Cotas liberadas' : 'Bolão condicional: cotas bloqueadas'}</strong> — {gate.mensagem} {!gate.liberado && <><Progress value={gate.progressoPct} tone="amber" /><button className="admin-button admin-button-small" style={{ marginTop: 8 }} disabled={busy} onClick={() => void release()}>Liberar cotas agora (manual)</button></>}</div>}
    <div className="admin-kpi-grid">
      <Kpi label="Cotas pagas" value={summary.cotasPagas ?? 0} hint={summary.totalCotas ? `de ${summary.totalCotas} · ${summary.percentualVendido ?? 0}% vendido` : 'cotas ilimitadas'} tone="green" />
      <Kpi label="Aguardando pagamento" value={summary.cotasAguardando ?? 0} hint={summary.cotasLivres == null ? '' : `${summary.cotasLivres} cota(s) livres`} tone="amber" />
      <Kpi label="Participantes (pagos)" value={summary.participantesPagos ?? 0} tone="blue" />
      <Kpi label="Receita bruta" value={brl(summary.receitaBruta)} hint={`jogos ${brl(summary.custoJogos)} · taxa ${brl(summary.taxaAdministracao)}`} tone="violet" />
      <Kpi label="Fica com a plataforma" value={brl(Number(summary.taxaAdministracao ?? 0) - Number(summary.comissoes ?? 0))} hint={`comissões de afiliados ${brl(summary.comissoes)}`} tone="rose" />
    </div>
    <Timeline360 data={data}/>
    <PoolOverview data={data} id={id} />
    <h3 className="admin-subtitle" id="bl-participants" tabIndex={-1}>Compradores e titulares</h3>
    <label className="admin-field"><span>Buscar por comprador, titular, CPF, contato, afiliado, recibo ou transação</span>
      <input type="search" value={person} onChange={e => setPerson(e.target.value)} />
    </label>
    <div className={css.bar}><button onClick={()=>{setPerson('');setFilter('todos')}}>Limpar filtros</button>
    <small aria-live="polite">{rows.length} de {data.linhas?.length ?? 0} registros · Confirmado na seleção {brl(moneySum(rows.filter(r=>r.statusPagamento==='confirmado'),'valorTotal'))} · A exportação da ficha inclui todo o bolão.</small></div>
    <div className="admin-chip-row" role="tablist" aria-label="Filtro de participantes">{FILTERS.map(([key, title]) => <button key={key} role="tab" aria-selected={filter === key} className={`admin-chip-button ${filter === key ? 'is-current' : ''}`} onClick={() => setFilter(key)}>{title} · {(data.linhas??[]).filter((r:Rec)=>matchesParticipant(r,key)&&matchesSheet(person,lookupFields(r))).length}</button>)}</div>
    <Table minWidth={1100}><thead><tr><th>Comprador / titular</th><th>CPF do titular</th><th>Contato do comprador</th><th>Cotas</th><th>Valor</th><th>Cota</th><th>Pagamento</th><th>Forma</th><th>Pago em</th><th>Afiliado</th><th>Comissão</th><th>Nota fiscal</th></tr></thead><tbody>{rows.map((row, index) => <tr key={index}><td>{row.divergencia&&<span className={css.problem}>{row.divergencia} · Valor na cota {row.valorPagoCota==null?'não informado':brl(row.valorPagoCota)}</span>}<a className="admin-button admin-button-small" href={`/admin?view=cotas&busca=${row.cotaId}`}>Gerir cota</a><SaleReview row={row}/><strong>{row.comprador || row.participante}</strong>{row.comprador && row.participante !== row.comprador && <small>Titular · {row.participante}</small>}</td><td>{row.cpf}</td><td>{row.telefone ?? '—'}<small>{row.email}</small></td><td>{row.quantidade}</td><td className="td-nowrap">{brl(row.valorTotal)}</td><td><span className={chip(row.statusCota)}>{label(row.statusCota)}</span></td><td><span className={chip(row.statusPagamento)}>{label(row.statusPagamento)}</span></td><td>{label(row.metodo)}</td><td className="td-date">{dateTime(row.pagoEm)}</td><td>{row.afiliadoNome || row.afiliado || '—'}</td><td>{row.comissao == null ? '—' : brl(row.comissao)}<small>{label(row.statusComissao)}</small></td><td>{label(row.notaStatus)}{row.notaNumero && <small>Nº {row.notaNumero}</small>}</td></tr>)}</tbody></Table>
    {!rows.length && <Empty text="Nenhum participante neste filtro" />}
    <h3 className="admin-subtitle" id="bl-files" tabIndex={-1}>Comprovantes e jogos registrados</h3>
    <AttachmentsPanel poolId={id} notify={notify} onChange={refreshProof} />
    
  </AdminDrawer>;
}
