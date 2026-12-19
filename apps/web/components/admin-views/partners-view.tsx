'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ShareMenu } from '../share-menu';
import { AdminDrawer } from '../admin-drawer';
import { dateTime, fetchAdmin, statusClass, statusLabel, SectionHeading, Panel, Empty, Table } from './shared';
import type { AdminCtx, RecordValue } from './shared';

/* Lotéricas parceiras: cadastro, acesso à área da lotérica, jogos enviados e conversa com cada uma. */

type Form = { razaoSocial: string; cnpj: string; codigoCaixa: string; cidade: string; uf: string; telefone: string; email: string; percentualRepasse: string; acessoEmail: string };
const EMPTY: Form = { razaoSocial: '', cnpj: '', codigoCaixa: '', cidade: '', uf: '', telefone: '', email: '', percentualRepasse: '0', acessoEmail: '' };
const SITUATION: Record<string, string> = { a_registrar: 'A registrar', atrasado: 'Prazo passou', comprovante_enviado: 'Comprovante enviado', sem_numeros: 'Números a definir', registrado: 'Registrado' };
const cnpjText = (value: string) => String(value ?? '').replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');

function Conversation({ lottery, onClose, notify, onChanged }: { lottery: RecordValue; onClose: () => void; notify: AdminCtx['notify']; onChanged: () => void }) {
  const [data, setData] = useState<RecordValue | null>(null);
  const [text, setText] = useState('');
  const [poolId, setPoolId] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    try { setData(await fetchAdmin(`/api/v1/admin/lotericas/${lottery.id}/mensagens`)); onChanged(); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível abrir a conversa.'); }
  }, [lottery.id, notify, onChanged]);
  useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 30_000); return () => window.clearInterval(timer); }, [load]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [data]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      await fetchAdmin(`/api/v1/admin/lotericas/${lottery.id}/mensagens`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ texto: text.trim(), bolaoId: poolId || undefined }) });
      setText('');
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível enviar.'); }
    finally { setBusy(false); }
  }

  const items = (data?.items ?? []) as RecordValue[];
  const pools = (data?.jogos ?? []) as RecordValue[];
  return <AdminDrawer title={lottery.razaoSocial} subtitle={`${lottery.cidade}/${lottery.uf}${lottery.acesso ? ` · acesso: ${lottery.acesso.email}` : ' · sem acesso'}`} onClose={onClose}>
    <div className="lot-admin-chat">
      <strong>Jogos enviados</strong>
      {pools.length ? <ul className="ficha-list">{pools.map((pool) => <li key={pool.id}><div><strong>{pool.titulo}</strong><small>prazo {dateTime(pool.prazo)}{pool.vistoEm ? ' · aberto pela lotérica' : ' · ainda não abriu'}</small></div><div className="ficha-right"><span className={pool.situacao === 'registrado' ? 'status-chip status-success' : pool.situacao === 'atrasado' ? 'status-chip status-danger' : 'status-chip status-warning'}>{SITUATION[pool.situacao] ?? pool.situacao}</span></div></li>)}</ul> : <p className="admin-note">Nenhum bolão enviado ainda. Em Bolões, use Mais → Enviar para lotérica.</p>}
      <strong>Conversa</strong>
      <div className="lot-chat-list" aria-live="polite">
        {!data ? <p className="lot-note">Carregando…</p> : items.length === 0 ? <p className="lot-note">Nenhuma mensagem ainda.</p>
          : items.map((item) => <div key={item.id} className={`lot-bubble${item.daEquipe ? ' is-mine' : ''}`}><small>{item.daEquipe ? `Equipe · ${item.autor}` : lottery.razaoSocial} · {dateTime(item.criadoEm)}</small>{item.bolao && <em>{item.bolao.titulo}</em>}<p>{item.texto}</p></div>)}
        <div ref={end} />
      </div>
      <form className="lot-chat-form" onSubmit={(event) => void send(event)}>
        <select value={poolId} onChange={(event) => setPoolId(event.target.value)} aria-label="Sobre qual bolão"><option value="">Assunto geral</option>{pools.map((pool) => <option key={pool.id} value={pool.id}>{pool.titulo}</option>)}</select>
        <textarea rows={3} maxLength={2000} value={text} onChange={(event) => setText(event.target.value)} placeholder="Mensagem para a lotérica" />
        <button className="admin-button admin-button-primary" disabled={busy || !text.trim()}>{busy ? 'Enviando…' : 'Enviar'}</button>
      </form>
    </div>
  </AdminDrawer>;
}

export function PartnersView({ ctx }: { ctx: AdminCtx }) {
  const { notify } = ctx;
  const [items, setItems] = useState<RecordValue[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [chat, setChat] = useState<RecordValue | null>(null);

  const load = useCallback(async () => {
    try { const data = await fetchAdmin('/api/v1/admin/lotericas/painel'); setItems(data.items ?? []); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível carregar as lotéricas.'); setItems([]); }
  }, [notify]);
  useEffect(() => { void load(); }, [load]);

  const set = (key: keyof Form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const openNew = () => { setEditing('nova'); setForm(EMPTY); };
  const openEdit = (item: RecordValue) => { setEditing(item.id); setForm({ razaoSocial: item.razaoSocial ?? '', cnpj: item.cnpj ?? '', codigoCaixa: item.codigoCaixa ?? '', cidade: item.cidade ?? '', uf: item.uf ?? '', telefone: item.telefone ?? '', email: item.email ?? '', percentualRepasse: String(Number(item.percentualRepasse ?? 0)), acessoEmail: item.acesso?.email ?? '' }); };

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const body = { ...form, cnpj: form.cnpj.replace(/\D/g, ''), uf: form.uf.toUpperCase(), percentualRepasse: Number(String(form.percentualRepasse).replace(',', '.')) || 0 };
      if (editing === 'nova') await fetchAdmin('/api/v1/admin/lotericas/cadastro', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      else await fetchAdmin(`/api/v1/admin/lotericas/${editing}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      notify('success', form.acessoEmail ? 'Lotérica salva. A pessoa já pode entrar em /loterica/entrar.' : 'Lotérica salva.');
      setEditing(null);
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível salvar.'); }
    finally { setBusy(false); }
  }

  async function toggle(item: RecordValue) {
    const next = item.statusContrato === 'ativo' ? 'suspenso' : 'ativo';
    if (next === 'suspenso' && !window.confirm(`Suspender ${item.razaoSocial}? A lotérica deixa de entrar na área e de receber jogos.`)) return;
    try {
      await fetchAdmin(`/api/v1/admin/lotericas/${item.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ statusContrato: next }) });
      notify('success', next === 'ativo' ? 'Lotérica reativada.' : 'Lotérica suspensa.');
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível alterar.'); }
  }

  async function copyLink() {
    try { await navigator.clipboard.writeText(`${window.location.origin.replace('//admin.', '//')}/loterica/entrar`); notify('success', 'Link da área da lotérica copiado.'); }
    catch { notify('error', 'Não deu para copiar. O endereço é /loterica/entrar no site.'); }
  }

  return <>
    <SectionHeading title="Lotéricas" action={<div className="admin-row-actions"><button type="button" className="admin-button admin-button-ghost" onClick={() => void copyLink()}>Copiar link da área da lotérica</button><ShareMenu variant="admin" small={false} title="Área da lotérica parceira" text="Entre na área da lotérica parceira do Bolão Livre:" url={typeof window !== 'undefined' ? `${window.location.origin.replace('//admin.', '//')}/loterica/entrar` : '/loterica/entrar'} /><button type="button" className="admin-button admin-button-primary" onClick={openNew}>Nova lotérica</button></div>} />
    {chat && <Conversation key={chat.id} lottery={chat} onClose={() => { setChat(null); void load(); }} notify={notify} onChanged={() => undefined} />}
    {editing && <Panel title={editing === 'nova' ? 'Nova lotérica parceira' : 'Editar lotérica'} description="O acesso é a conta do BL com o e-mail informado. Se a pessoa ainda não tem conta, ela se cadastra no site antes.">
      <form className="admin-form-grid" onSubmit={(event) => void save(event)}>
        <label className="admin-field admin-field-wide"><span>Razão social</span><input required minLength={2} value={form.razaoSocial} onChange={set('razaoSocial')} /></label>
        <label className="admin-field"><span>CNPJ</span><input required inputMode="numeric" value={form.cnpj} onChange={set('cnpj')} /></label>
        <label className="admin-field"><span>Código CAIXA</span><input value={form.codigoCaixa} onChange={set('codigoCaixa')} /></label>
        <label className="admin-field"><span>Cidade</span><input required value={form.cidade} onChange={set('cidade')} /></label>
        <label className="admin-field"><span>UF</span><input required maxLength={2} value={form.uf} onChange={set('uf')} /></label>
        <label className="admin-field"><span>Telefone</span><input inputMode="tel" value={form.telefone} onChange={set('telefone')} /></label>
        <label className="admin-field"><span>E-mail da lotérica</span><input type="email" value={form.email} onChange={set('email')} /></label>
        <label className="admin-field"><span>Repasse (%)</span><input type="number" min={0} max={100} step="0.01" value={form.percentualRepasse} onChange={set('percentualRepasse')} /></label>
        <label className="admin-field admin-field-wide"><span>E-mail de quem acessa a área da lotérica</span><input type="email" value={form.acessoEmail} onChange={set('acessoEmail')} placeholder="Conta já cadastrada no BL" /></label>
        <div className="wizard-actions" style={{ display: 'flex', gap: 8 }}><button className="admin-button admin-button-primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button><button type="button" className="admin-button admin-button-ghost" onClick={() => setEditing(null)}>Cancelar</button></div>
      </form>
    </Panel>}
    <Panel title="Lotéricas parceiras" description="Envie os jogos de um bolão em Bolões → Mais → Enviar para lotérica. A lotérica registra, manda o comprovante e ele vai para cada cotista.">
      {items === null ? <div className="admin-loading"><span className="admin-spinner" /><p>Carregando…</p></div> : <>
        <Table minWidth={980}>
          <thead><tr><th>Lotérica</th><th>Cidade/UF</th><th>Acesso</th><th>Jogos a registrar</th><th>Mensagens</th><th>Status</th><th>Ações</th></tr></thead>
          <tbody>{items.map((item) => <tr key={item.id}>
            <td data-label="Lotérica"><strong>{item.razaoSocial}</strong><small>CNPJ {cnpjText(item.cnpj)}{item.codigoCaixa ? ` · CAIXA ${item.codigoCaixa}` : ''}</small>{item.telefone && <small>{item.telefone}</small>}</td>
            <td data-label="Cidade/UF">{item.cidade}/{item.uf}</td>
            <td data-label="Acesso">{item.acesso ? <><strong>{item.acesso.nome}</strong><small>{item.acesso.email}</small></> : <span className="status-chip status-warning">Sem acesso</span>}</td>
            <td data-label="Jogos a registrar"><strong>{item.aRegistrar}</strong><small>{item.boloes} no total</small></td>
            <td data-label="Mensagens">{item.mensagensNovas > 0 ? <span className="status-chip status-info">{item.mensagensNovas} nova(s)</span> : '—'}</td>
            <td data-label="Status"><span className={statusClass(item.statusContrato)}>{statusLabel(item.statusContrato)}</span></td>
            <td data-label="Ações"><div className="admin-row-actions">
              <button type="button" className="admin-button admin-button-small admin-button-primary" onClick={() => setChat(item)}>Conversa e jogos</button>
              <button type="button" className="admin-button admin-button-small" onClick={() => openEdit(item)}>Editar</button>
              <button type="button" className="admin-button admin-button-small admin-button-ghost" onClick={() => void toggle(item)}>{item.statusContrato === 'ativo' ? 'Suspender' : 'Reativar'}</button>
            </div></td>
          </tr>)}</tbody>
        </Table>
        {!items.length && <Empty title="Nenhuma lotérica parceira" description="Cadastre a primeira em Nova lotérica." />}
      </>}
    </Panel>
  </>;
}
