'use client';
import { NavIcon } from './admin-nav-icons';
import { inPreview, previewNotice, previewTab } from '../lib/panel-preview';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { authenticatedFetch } from '../lib/client-api';
import { ThemeToggle } from './theme-toggle';

/* Área da lotérica parceira: jogos para registrar, envio do comprovante (vai sozinho para cada cotista),
   conclusão do registro e conversa com a equipe do BL. */

type Game = { ordem: number; numeros: number[]; dezenas: number; custo: string };
type Pool = {
  id: string; titulo: string; dataSorteio: string; prazo: string; status: string; situacao: 'registrado' | 'sem_numeros' | 'comprovante_enviado' | 'atrasado' | 'a_registrar';
  jogos: Game[]; custoJogos: string; totalCotas: number | null; cotasPagas: number; reservasAbertas: number;
  comprovantes: Array<{ id: string; tipo: string; nome: string; criadoEm: string }>; codigoBilhete: string | null; registradoEm: string | null; podeConcluir: boolean;
};
type Me = { id: string; razaoSocial: string; codigoCaixa: string | null; cidade: string; uf: string; pendentes: number; mensagensNaoLidas: number };
type Message = { id: string; texto: string; daEquipe: boolean; autor: string; criadoEm: string; bolao: { id: string; titulo: string } | null };
type Tab = 'jogos' | 'registrados' | 'mensagens';

const TABS: ReadonlyArray<readonly [Tab, string]> = [['jogos', 'Para registrar'], ['registrados', 'Registrados'], ['mensagens', 'Mensagens']];
const SITUATION: Record<Pool['situacao'], [string, string]> = {
  a_registrar: ['A registrar', 'status-chip status-warning'],
  atrasado: ['Prazo passou', 'status-chip status-danger'],
  comprovante_enviado: ['Comprovante enviado', 'status-chip status-info'],
  sem_numeros: ['Números a definir', 'status-chip'],
  registrado: ['Registrado', 'status-chip status-success'],
};

const two = (n: number) => String(n).padStart(2, '0');
const when = (value?: string | null) => (value ? new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const drawWhen = (value?: string | null) => when(value).replace(/00:00$/, 'hora a confirmar');
const money = (value: string | number) => Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const gamesText = (pool: Pool) => pool.jogos.map((game) => `Jogo ${game.ordem}: ${game.numeros.map(two).join(' ')}`).join('\n');

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await authenticatedFetch(path, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(Array.isArray(payload?.message) ? payload.message.join(' ') : payload?.message || 'Não foi possível concluir.') as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return payload as T;
}

function hoursLeft(prazo: string) { return (new Date(prazo).getTime() - Date.now()) / 3_600_000; }

function printPool(pool: Pool, lottery: Me | null) {
  const win = window.open('', '_blank', 'width=720,height=900');
  if (!win) return;
  const rows = pool.jogos.map((game) => `<tr><td>${game.ordem}</td><td style="font-family:monospace;font-size:16px;letter-spacing:1px">${game.numeros.map(two).join(' ')}</td><td>${game.dezenas}</td></tr>`).join('');
  const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));
  win.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(pool.titulo)}</title><style>body{font-family:Arial,sans-serif;padding:24px;color:#111}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:8px;text-align:left}h1{font-size:20px;margin:0 0 4px}p{margin:2px 0}</style></head><body><h1>${esc(pool.titulo)}</h1><p>${esc(lottery?.razaoSocial ?? '')}</p><p>Prazo para registrar: <strong>${esc(when(pool.prazo))}</strong> · Sorteio: ${esc(drawWhen(pool.dataSorteio))}</p><p>${pool.jogos.length} jogo(s) · cotas pagas: ${pool.cotasPagas}${pool.totalCotas ? ` de ${pool.totalCotas}` : ''}</p><br><table><thead><tr><th>Jogo</th><th>Números</th><th>Qtd.</th></tr></thead><tbody>${rows}</tbody></table></body></html>`);
  win.document.close();
  win.focus();
  win.print();
}

function PoolCard({ pool, lottery, onChanged, onTalk, notify }: { pool: Pool; lottery: Me | null; onChanged: () => Promise<void>; onTalk: (pool: Pool) => void; notify: (ok: boolean, text: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<'comprovante_aposta' | 'jogos_registrados'>('comprovante_aposta');
  const [code, setCode] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [label, chip] = SITUATION[pool.situacao];
  const left = hoursLeft(pool.prazo);
  const urgent = pool.situacao !== 'registrado' && left < 3;
  const registered = pool.situacao === 'registrado';

  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file) { notify(false, 'Escolha a foto ou o PDF do comprovante.'); return; }
    setBusy(true);
    try {
      const body = new FormData();
      body.append('arquivo', file);
      body.append('tipo', kind);
      await api(`/api/v1/loterica/jogos/${pool.id}/comprovante`, { method: 'POST', body });
      notify(true, 'Comprovante enviado. Ele já foi para o bolão e para cada cotista.');
      setFile(null); if (input.current) input.current.value = '';
      await onChanged();
    } catch (error) { notify(false, error instanceof Error ? error.message : 'Não foi possível enviar.'); }
    finally { setBusy(false); }
  }

  async function finish() {
    if (!confirm) { notify(false, 'Marque a confirmação de que registrou exatamente estes jogos.'); return; }
    setBusy(true);
    try {
      await api(`/api/v1/loterica/jogos/${pool.id}/registrar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirmo: true, codigoBilhete: code.trim() || undefined }) });
      notify(true, 'Registro concluído. Obrigado!');
      await onChanged();
    } catch (error) { notify(false, error instanceof Error ? error.message : 'Não foi possível concluir.'); }
    finally { setBusy(false); }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(gamesText(pool)); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { notify(false, 'Não deu para copiar. Use Imprimir.'); }
  }

  return <article className={`lot-card${urgent ? ' is-urgent' : ''}`}>
    <header className="lot-card-head">
      <div><h2>{pool.titulo}</h2><small>Sorteio {drawWhen(pool.dataSorteio)}</small></div>
      <span className={chip}>{label}</span>
    </header>
    <div className="lot-facts">
      <div><span>Prazo para registrar</span><strong className={urgent ? 'lot-danger' : undefined}>{when(pool.prazo)}</strong>{!registered && left > 0 && left < 24 && <small>faltam {left < 1 ? `${Math.max(1, Math.round(left * 60))} min` : `${Math.floor(left)} h`}</small>}</div>
      <div><span>Jogos</span><strong>{pool.jogos.length}</strong>{Number(pool.custoJogos) > 0 && <small>{money(pool.custoJogos)} na CAIXA</small>}</div>
      <div><span>Cotas pagas</span><strong>{pool.cotasPagas}{pool.totalCotas ? ` de ${pool.totalCotas}` : ''}</strong>{pool.reservasAbertas > 0 && <small>{pool.reservasAbertas} aguardando pagamento</small>}</div>
      {registered && <div><span>Registrado em</span><strong>{when(pool.registradoEm)}</strong>{pool.codigoBilhete && <small>bilhete {pool.codigoBilhete}</small>}</div>}
    </div>

    {pool.situacao === 'sem_numeros'
      ? <p className="lot-note">A equipe do BL ainda vai definir os números deste bolão. Você recebe um aviso quando estiver pronto.</p>
      : <div className="lot-games">
        <ol>{pool.jogos.map((game) => <li key={game.ordem}><span className="lot-game-n">Jogo {game.ordem}</span><span className="lot-numbers">{game.numeros.map((n) => <b key={n}>{two(n)}</b>)}</span></li>)}</ol>
        <div className="lot-row"><button type="button" className="button button-secondary" onClick={() => void copy()}>{copied ? 'Copiado!' : 'Copiar números'}</button><button type="button" className="button button-secondary" onClick={() => printPool(pool, lottery)}>Imprimir</button><button type="button" className="button button-ghost" onClick={() => onTalk(pool)}>Falar com a equipe</button></div>
      </div>}

    {pool.comprovantes.length > 0 && <div className="lot-files"><span>Comprovantes enviados</span><ul>{pool.comprovantes.map((item) => <li key={item.id}><a href={`/api/v1/anexos/${item.id}/arquivo`} target="_blank" rel="noopener noreferrer">{item.nome}</a><small>{when(item.criadoEm)}</small></li>)}</ul></div>}

    {!registered && pool.situacao !== 'sem_numeros' && <form className="lot-upload" onSubmit={(event) => void upload(event)}>
      <strong>1. Enviar o comprovante</strong>
      <p>Tire a foto do bilhete ou envie o PDF. Ele vai direto para o bolão e para cada pessoa que comprou cota.</p>
      <div className="lot-row">
        <select value={kind} onChange={(event) => setKind(event.target.value === 'jogos_registrados' ? 'jogos_registrados' : 'comprovante_aposta')} aria-label="Tipo do arquivo"><option value="comprovante_aposta">Comprovante do jogo</option><option value="jogos_registrados">Lista de jogos registrados</option></select>
        <input ref={input} type="file" accept="image/*,application/pdf" onChange={(event) => setFile(event.target.files?.[0] ?? null)} aria-label="Arquivo do comprovante" />
        <button className="button button-primary" disabled={busy || !file}>{busy ? 'Enviando…' : 'Enviar comprovante'}</button>
      </div>
    </form>}

    {!registered && pool.situacao !== 'sem_numeros' && <div className="lot-finish">
      <strong>2. Concluir o registro</strong>
      {pool.comprovantes.length === 0 ? <p>Envie o comprovante primeiro.</p> : <>
        <label className="lot-field"><span>Número do bilhete (se tiver)</span><input value={code} maxLength={80} onChange={(event) => setCode(event.target.value)} placeholder="Opcional" /></label>
        <label className="lot-check"><input type="checkbox" checked={confirm} onChange={(event) => setConfirm(event.target.checked)} /> Registrei exatamente estes {pool.jogos.length} jogo(s) na CAIXA.</label>
        <button type="button" className="button button-primary" disabled={busy || !pool.podeConcluir} onClick={() => void finish()}>{busy ? 'Aguarde…' : 'Concluir registro'}</button>
        {!pool.podeConcluir && <small>A venda deste bolão ainda não foi aberta. A equipe conclui o registro depois.</small>}
      </>}
    </div>}
  </article>;
}

function Messages({ pools, preset, onRead, notify }: { pools: Pool[]; preset: Pool | null; onRead: () => void; notify: (ok: boolean, text: string) => void }) {
  const [items, setItems] = useState<Message[] | null>(null);
  const [text, setText] = useState('');
  const [poolId, setPoolId] = useState(preset?.id ?? '');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    try { const data = await api<{ items: Message[] }>('/api/v1/loterica/mensagens'); setItems(data.items); if (!inPreview()) onRead(); }
    catch (error) { notify(false, error instanceof Error ? error.message : 'Não foi possível abrir as mensagens.'); }
  }, [notify, onRead]);
  useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 30_000); return () => window.clearInterval(timer); }, [load]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [items]);
  useEffect(() => { if (preset) setPoolId(preset.id); }, [preset]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      await api('/api/v1/loterica/mensagens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ texto: text.trim(), bolaoId: poolId || undefined }) });
      setText('');
      await load();
    } catch (error) { notify(false, error instanceof Error ? error.message : 'Não foi possível enviar.'); }
    finally { setBusy(false); }
  }

  return <section className="lot-chat">
    <div className="lot-chat-list" aria-live="polite">
      {items === null ? <p className="lot-note">Carregando…</p> : items.length === 0 ? <p className="lot-note">Nenhuma mensagem ainda. Escreva para a equipe do BL quando precisar.</p>
        : items.map((item) => <div key={item.id} className={`lot-bubble${item.daEquipe ? '' : ' is-mine'}`}>
          <small>{item.daEquipe ? `Equipe BL · ${item.autor}` : 'Você'} · {when(item.criadoEm)}</small>
          {item.bolao && <em>{item.bolao.titulo}</em>}
          <p>{item.texto}</p>
        </div>)}
      <div ref={end} />
    </div>
    <form className="lot-chat-form" onSubmit={(event) => void send(event)}>
      <select value={poolId} onChange={(event) => setPoolId(event.target.value)} aria-label="Sobre qual bolão"><option value="">Assunto geral</option>{pools.map((pool) => <option key={pool.id} value={pool.id}>{pool.titulo}</option>)}</select>
      <textarea rows={3} maxLength={2000} value={text} onChange={(event) => setText(event.target.value)} placeholder="Escreva sua mensagem" />
      <button className="button button-primary" disabled={busy || !text.trim()}>{busy ? 'Enviando…' : 'Enviar'}</button>
    </form>
  </section>;
}

async function logout() { if(inPreview()) { previewNotice(); return; }
  await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => undefined);
  window.location.href = '/loterica/entrar';
}

export function LotteryArea() {
  const params = useSearchParams();
  const router = useRouter();
  const tab: Tab = params.get('aba') === 'registrados' ? 'registrados' : params.get('aba') === 'mensagens' ? 'mensagens' : 'jogos';
  const [me, setMe] = useState<Me | null>(null);
  const [blocked, setBlocked] = useState('');
  const [pending, setPending] = useState<Pool[] | null>(null);
  const [done, setDone] = useState<Pool[] | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [talk, setTalk] = useState<Pool | null>(null);

  const notify = useCallback((ok: boolean, text: string) => { setToast({ ok, text }); window.setTimeout(() => setToast(null), 6000); }, []);
  const loadMe = useCallback(async () => {
    try { setMe(await api<Me>('/api/v1/loterica/me')); }
    catch (error) {
      const status = (error as { status?: number }).status;
      if (status === 401) { window.location.href = '/loterica/entrar'; return; }
      setBlocked(error instanceof Error ? error.message : 'Acesso indisponível.');
    }
  }, []);
  const loadPools = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([api<{ items: Pool[] }>('/api/v1/loterica/jogos?situacao=pendentes'), api<{ items: Pool[] }>('/api/v1/loterica/jogos?situacao=registrados')]);
      setPending(a.items); setDone(b.items);
    } catch (error) { if ((error as { status?: number }).status !== 403) notify(false, error instanceof Error ? error.message : 'Não foi possível carregar os jogos.'); }
  }, [notify]);
  const refresh = useCallback(async () => { await Promise.all([loadMe(), loadPools()]); }, [loadMe, loadPools]);
  useEffect(() => { void refresh(); const timer = window.setInterval(() => void refresh(), 60_000); return () => window.clearInterval(timer); }, [refresh]);

  const go = (next: Tab) => router.push(previewTab(next === 'jogos' ? '/loterica' : `/loterica?aba=${next}`));
  const openTalk = (pool: Pool) => { setTalk(pool); go('mensagens'); };
  const allPools = useMemo(() => [...(pending ?? []), ...(done ?? [])], [pending, done]);
  const markRead = useCallback(() => setMe((current) => (current ? { ...current, mensagensNaoLidas: 0 } : current)), []);

  if (blocked) return <div className="lot-blocked"><h1>Área da lotérica</h1><p>{blocked}</p><div className="lot-row"><button type="button" className="button button-primary" onClick={() => void logout()}>Entrar com outra conta</button><Link className="button button-secondary" href="/">Ir para o site</Link></div></div>;

  return <div className="aff-app lot-app">
    <header className="aff-topbar">
      <Link className="aff-brand" href="/loterica" aria-label="BL Lotérica, início"><span className="aff-brand-mark"><img src="/brand/bl-app-icon.png" alt="" aria-hidden="true" /></span><span><strong>BL Lotérica</strong><small>{me?.razaoSocial ?? 'Carregando…'}</small></span></Link>
      <nav className="aff-tabs lot-tabs" aria-label="Menu da lotérica">{TABS.map(([key, label]) => <Link key={key} href={key === 'jogos' ? '/loterica' : `/loterica?aba=${key}`} aria-current={tab === key ? 'page' : undefined}>{label}{key === 'jogos' && me?.pendentes ? <span className="lot-badge">{me.pendentes}</span> : null}{key === 'mensagens' && me?.mensagensNaoLidas ? <span className="lot-badge">{me.mensagensNaoLidas}</span> : null}</Link>)}</nav>
      <div className="aff-actions"><ThemeToggle /><button type="button" className="aff-logout lot-logout" onClick={() => void logout()}>Sair</button></div>
    </header>
    <main className="aff-main lot-main" id="loterica-main">
      {toast && <div className={`form-message ${toast.ok ? 'form-success' : 'form-error'}`} role="status">{toast.text}</div>}
      {tab === 'jogos' && <>
        <div className="lot-heading"><h1>Jogos para registrar</h1><p>Registre na CAIXA, envie o comprovante e conclua. Cada cotista recebe o comprovante na hora.</p></div>
        {pending === null ? <p className="lot-note">Carregando…</p> : pending.length === 0 ? <div className="lot-empty"><strong>Nenhum jogo para registrar agora.</strong><p>Quando a equipe do BL enviar um bolão, ele aparece aqui e você recebe um aviso.</p></div>
          : <div className="lot-list">{pending.map((pool) => <PoolCard key={pool.id} pool={pool} lottery={me} onChanged={refresh} onTalk={openTalk} notify={notify} />)}</div>}
      </>}
      {tab === 'registrados' && <>
        <div className="lot-heading"><h1>Registrados</h1><p>Bolões registrados nos últimos 60 dias.</p></div>
        {done === null ? <p className="lot-note">Carregando…</p> : done.length === 0 ? <div className="lot-empty"><strong>Nenhum registro ainda.</strong></div>
          : <div className="lot-list">{done.map((pool) => <PoolCard key={pool.id} pool={pool} lottery={me} onChanged={refresh} onTalk={openTalk} notify={notify} />)}</div>}
      </>}
      {tab === 'mensagens' && <>
        <div className="lot-heading"><h1>Mensagens</h1><p>Conversa com a equipe do BL.</p></div>
        <Messages pools={allPools} preset={talk} onRead={markRead} notify={notify} />
      </>}
    </main>
    <nav className="aff-bottomnav lot-bottomnav" aria-label="Navegação da lotérica">{TABS.map(([key, label]) => <Link key={key} href={key === 'jogos' ? '/loterica' : `/loterica?aba=${key}`} aria-current={tab === key ? 'page' : undefined}><span aria-hidden="true"><NavIcon name={key}/></span>{label}</Link>)}<button type="button" onClick={() => void logout()}><span aria-hidden="true"><NavIcon name="sair"/></span>Sair</button></nav>
  </div>;
}
