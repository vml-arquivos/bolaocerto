'use client';
import { NoticeDelay } from './notice-delay';
import { noticeMarker } from '../lib/notice-delay';
import { inPreview, previewNotice } from '../lib/panel-preview';
import { missingProfile } from '../lib/profile-tasks';
import taskStyle from './monitor.module.css';
import { poolCode } from '../lib/pool-code';
import { OfficialResult } from './official-result';
import { WhatsappJoin } from './community-link';
import { TestimonialForm } from './testimonials';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { modalityNames, money, shortDate } from '../lib/domain';
import { authenticatedFetch } from '../lib/client-api';
import { PaymentInstructions, PaymentView } from './payment-instructions';
import { ReceiptPanel } from './receipt-panel';
import { DocActions, loadDocumentFile } from './doc-actions';
import { ShareMenu } from './share-menu';
import { PushToggle } from './push-toggle';
import { ModalityAlertsCard } from './modality-alerts-card';
import { ProfilePanel } from './profile-panel';
import { AddressFields, readAddress } from './address-fields';
import { NotificationsCard, PasswordCard, PrivacyCard, ReceiptsCard, ResponsiblePlayCard, TwoFactorCard } from './account-extras';
import { concursoNo } from '../lib/contest';
import { brl, ReferralTab, WalletData, WalletTab } from './account-wallet';

type User = { id: string; nome: string; email: string; papel: string; statusKyc: string };
type Share = {
  id: string; bolaoId: string; titularNome: string; status: string; quantidade: number; valorPago: string | null; valorTotal?: string;
  comprovanteIndividualUrl: string | null; valorPremio?: string | null; faixaPremio?: string | null; expiraReservaEm?: string | null; criadoEm?: string; origemVenda?: string;
  bolao?: { id: string; status: string; grupo: string; valorCota: string; modalidade: string; numeroConcurso: number; dataSorteio: string; teveGanhador: boolean; jogos: Array<{ ordem: number; numeros: number[] }>; resultado?: { numerosSorteados: number[]; numerosSegundoSorteio: number[] } | null };
  pagamento?: (PaymentView & { id: string; notaFiscal?: { status: string; numero: string | null; pdfUrl: string | null } | null }) | null;
  cancelamento?: { tipo: 'reserva' | 'pedido' | 'nenhum'; pode: boolean; ate: string | null; motivoBloqueio: string | null; pedido: { status: string; devolucao: string | null; resposta: string | null; criadoEm: string } | null };
};
type Perfil = { telefone: string | null; chavePix: string | null };
type Address = { cep: string | null; logradouro: string | null; numero: string | null; complemento: string | null; bairro: string | null; cidade: string | null; uf: string | null; completo: boolean; nfseAtiva: boolean; obrigatorio?: boolean };
const NOTE_TEXT: Record<string, string> = { aguardando: 'em processamento', aguardando_certificado: 'em processamento', emitida: 'emitida', erro: 'em análise' };

const PAID = ['paga', 'registrada', 'apurada', 'premiada'];
const STATUS_TEXT: Record<string, string> = { reservada: 'Aguardando pagamento', paga: 'Paga', registrada: 'Registrada na loteria', apurada: 'Apurada', premiada: 'Premiada', cancelada: 'Cancelada', estornada: 'Estornada' };


const TONE: Record<string, string> = { reservada: 'warn', paga: 'ok', registrada: 'ok', apurada: 'ok', premiada: 'gold', cancelada: 'muted', estornada: 'muted' };

function ShareCard({ share, onPaid }: { share: Share; onPaid: () => void }) {
  const firstNumbers = share.bolao?.resultado?.numerosSorteados ?? [];
  const secondNumbers = share.bolao?.resultado?.numerosSegundoSorteio ?? [];
  const draws = secondNumbers.length ? [firstNumbers, secondNumbers] : [firstNumbers];
  const [showPayment, setShowPayment] = useState(false);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const expired = share.status === 'reservada' && share.expiraReservaEm ? new Date(share.expiraReservaEm) < new Date() : false;
  const pending = share.status === 'reservada' && !expired && share.pagamento && share.pagamento.status === 'pendente';
  const title = share.bolao ? `${modalityNames[share.bolao.modalidade] ?? share.bolao.modalidade} · concurso ${concursoNo(share.bolao.numeroConcurso)}` : `Bolão ${share.bolaoId.slice(0, 8)}`;
  const debt=share.origemVenda==='a_prazo';
  const label = debt?'Confirmada · crédito BL':share.origemVenda==='cortesia' && share.status==='paga' ? 'Confirmada sem cobrança' : expired ? 'Reserva expirada' : STATUS_TEXT[share.status] ?? share.status;
  const cancel = share.cancelamento;
  const request = cancel?.pedido ?? null;
  async function call(path: string, options: RequestInit, success: string) {
    setBusy(true); setMessage(null);
    try {
      const response = await authenticatedFetch(path, options);
      if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(Array.isArray(body?.message) ? body.message.join(' ') : body?.message || 'Não foi possível concluir. Tente de novo.'); }
      setMessage({ ok: true, text: success }); setAsking(false); setReason(''); onPaid();
    } catch (failure) { setMessage({ ok: false, text: failure instanceof Error ? failure.message : 'Não foi possível concluir.' }); }
    finally { setBusy(false); }
  }
  function cancelReservation() {
    if (!window.confirm('Cancelar esta compra? Nada será cobrado e a cota volta para o bolão.')) return;
    void call(`/api/v1/cotas/${share.id}/cancelar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }, 'Compra cancelada.');
  }
  function requestCancellation() {
    void call(`/api/v1/cotas/${share.id}/pedido-cancelamento`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ motivo: reason.trim() || undefined }) }, 'Pedido enviado. Você recebe a resposta aqui e por e-mail.');
  }
  function withdrawRequest() {
    void call(`/api/v1/cotas/${share.id}/pedido-cancelamento`, { method: 'DELETE' }, 'Pedido retirado.');
  }
  const canCancelReservation = share.status === 'reservada' && !expired && cancel?.tipo === 'reserva' && cancel.pode;
  const canAsk = share.status === 'paga' && cancel?.tipo === 'pedido' && cancel.pode && (!request || request.status !== 'pendente');
  const waiting = share.status === 'paga' && request?.status === 'pendente';
  return <article className="cota-card">
    <header><div><strong>{title}</strong><small>{share.bolao ? `Sorteio ${shortDate(share.bolao.dataSorteio)} · ${share.bolao.grupo}` : ''}</small></div><span className={`cota-status is-${expired ? 'muted' : TONE[share.status] ?? 'muted'}`}>{label}</span></header>
    <div className="cota-meta"><span>{share.quantidade} {share.quantidade === 1 ? 'cota' : 'cotas'}</span><strong> {money(debt?share.valorTotal:share.valorPago ?? share.valorTotal)}</strong></div>
    {debt&&share.pagamento?.boletoUrl&&/^https:\/\//i.test(share.pagamento.boletoUrl)&&<a className="button button-primary" href={share.pagamento.boletoUrl} target="_blank" rel="noopener noreferrer">Abrir boleto da carteira</a>}
    {debt && <p className="form-message">Compra confirmada. Débito na carteira com vencimento em {String(share.pagamento?.vencimentoEm??'').slice(0,10) && new Date(share.pagamento!.vencimentoEm!).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})}. Fale com a equipe para quitar. Novas compras estão suspensas até a confirmação do pagamento.</p>}
    {share.bolao?.resultado && share.bolao.resultado.numerosSorteados.length > 0 && <OfficialResult numbers={share.bolao.resultado.numerosSorteados} second={share.bolao.resultado.numerosSegundoSorteio} contest={share.bolao.numeroConcurso} title="Resultado do sorteio" compact />}
    {share.status === 'premiada' && <div className="form-message form-success">Cota premiada{share.faixaPremio ? ` (${share.faixaPremio})` : ''}: {money(share.valorPremio)}. Resgate com o comprovante individual vinculado ao seu CPF.</div>}
    <div className="cota-actions">
      {pending && share.pagamento && <button type="button" className="button button-primary" onClick={() => setShowPayment((value) => !value)}>{showPayment ? 'Ocultar pagamento' : share.pagamento.metodo === 'boleto' ? 'Ver boleto / Pix' : 'Pagar com Pix'}</button>}
      {share.status === 'reservada' && !expired && !share.pagamento && <Link className="button button-primary" href={`/boloes/${share.bolaoId}`}>Pagar agora</Link>}
      <Link className="button button-secondary" href={`/boloes/${share.bolaoId}`}>Ver bolão</Link>
      <ShareMenu small={false} label="Compartilhar bolão" title="Bolão no Bolão Livre" text="Estou participando deste bolão no Bolão Livre. Participe também:" url={`/boloes/${share.bolaoId}`} />
      {canCancelReservation && <button type="button" className="button button-danger" disabled={busy} onClick={cancelReservation}>{busy ? 'Cancelando…' : 'Cancelar compra'}</button>}
      {canAsk && <button type="button" className="button button-ghost" disabled={busy} onClick={() => setAsking((value) => !value)}>{asking ? 'Fechar' : 'Pedir cancelamento'}</button>}
      {share.comprovanteIndividualUrl && <a className="button button-secondary" href={share.comprovanteIndividualUrl} target="_blank" rel="noreferrer">Comprovante</a>}
      {share.comprovanteIndividualUrl && (share.comprovanteIndividualUrl.startsWith('/api/')
        ? <ShareMenu small={false} label="Compartilhar comprovante" title="Comprovante do jogo" text="Segue o comprovante do meu jogo no Bolão Livre." getFile={() => loadDocumentFile(share.comprovanteIndividualUrl!, 'comprovante-do-jogo')} />
        : <ShareMenu small={false} label="Compartilhar comprovante" title="Comprovante do jogo" text="Segue o comprovante do meu jogo no Bolão Livre:" url={share.comprovanteIndividualUrl} />)}
    </div>
    {share.pagamento?.status === 'confirmado' && <div className="cota-docs" aria-label="Documentos da cota">
      <div className="cota-doc"><span>Recibo da cota</span><DocActions variant="site" path={`/api/v1/cotas/${share.id}/recibo?formato=pdf`} name={`recibo-${share.id.slice(0, 8)}.pdf`} /></div>
      {share.pagamento.notaFiscal?.status === 'emitida' && share.pagamento.notaFiscal.pdfUrl && <div className="cota-doc"><span>Nota fiscal{share.pagamento.notaFiscal.numero ? ` nº ${share.pagamento.notaFiscal.numero}` : ''}</span><DocActions variant="site" path={`/api/v1/cotas/${share.id}/nota-fiscal?tipo=pdf`} name={`nota-fiscal-${share.pagamento.notaFiscal.numero ?? share.id.slice(0, 8)}.pdf`} /></div>}
    </div>}
    {asking && canAsk && <form className="cota-cancel" onSubmit={(event) => { event.preventDefault(); requestCancellation(); }}>
      <p>Você pode pedir o cancelamento em até {cancel?.ate ? <strong>{shortDate(cancel.ate)}</strong> : '7 dias'} depois do pagamento (direito de arrependimento), enquanto a aposta ainda não foi registrada na loteria. Se for aprovado, o valor volta para a sua carteira ou por Pix.</p>
      <label><span>Motivo (opcional)</span><textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={2} placeholder="Ex.: comprei por engano" /></label>
      <div className="cota-actions"><button type="submit" className="button button-primary" disabled={busy}>{busy ? 'Enviando…' : 'Enviar pedido de cancelamento'}</button><button type="button" className="button button-ghost" onClick={() => setAsking(false)}>Voltar</button></div>
    </form>}
    {waiting && <div className="cota-cancel is-wait" role="status"><p><strong>Cancelamento em análise.</strong> Enviado em {shortDate(request?.criadoEm)}. Assim que for respondido, você recebe um aviso aqui e por e-mail.</p><div className="cota-actions"><button type="button" className="button button-ghost" disabled={busy} onClick={withdrawRequest}>Retirar pedido</button></div></div>}
    {share.status === 'paga' && request?.status === 'recusado' && <div className="cota-cancel is-no" role="status"><p><strong>Pedido de cancelamento recusado.</strong>{request.resposta ? ` ${request.resposta}` : ''}</p></div>}
    {share.status === 'estornada' && request?.status === 'aprovado' && <div className="cota-cancel is-ok" role="status"><p><strong>Cota cancelada.</strong> {request.devolucao === 'carteira' ? 'O valor voltou para o seu saldo na carteira.' : 'O valor será devolvido por Pix.'}{request.resposta ? ` ${request.resposta}` : ''}</p></div>}
    {share.status === 'paga' && !waiting && !canAsk && cancel?.motivoBloqueio && <small className="muted">{cancel.motivoBloqueio}</small>}
    {message && <div className={`form-message ${message.ok ? 'form-success' : 'form-error'}`} role="status">{message.text}</div>}
    {pending && share.pagamento && showPayment && <div className="cota-payment"><PaymentInstructions shareId={share.id} payment={share.pagamento} onPaid={onPaid} /></div>}
    {share.status === 'reservada' && !share.pagamento && !expired && <small className="muted">Reserva sem cobrança. Abra o bolão para gerar o pagamento antes do prazo{share.expiraReservaEm ? ` (${shortDate(share.expiraReservaEm)})` : ''}.</small>}
    <details className="cota-more" open={Boolean(share.bolao?.resultado?.numerosSorteados?.length) || undefined}><summary>{share.bolao?.resultado?.numerosSorteados?.length ? 'Seus jogos e detalhes' : 'Detalhes'}</summary>
      <div className="cota-more-body">
        <small>Bolão {poolCode(share.bolaoId)} · Titular: {share.titularNome} · cota {share.id.slice(0, 8)}</small>
        {share.bolao && share.bolao.jogos.length > 0 && <div><strong>Jogos ({share.bolao.jogos.length})</strong><ul>{share.bolao.jogos.flatMap((game) => draws.map((draw, drawIndex) => <li key={game.ordem + "-" + drawIndex}>{(() => { const hitSet = new Set(draw); const count = game.numeros.filter((n) => hitSet.has(n)).length; return <><small>Jogo {game.ordem}{draws.length > 1 && ` · ${drawIndex + 1}º sorteio`}{hitSet.size > 0 ? ` · ${count} ${count === 1 ? 'acerto' : 'acertos'}` : ''}:</small> <span className="cota-game-numbers">{game.numeros.map((n, i) => <span key={`${n}-${i}`} className={`cota-num${hitSet.has(n) ? ' is-official-hit' : ''}`} title={hitSet.has(n) ? 'acertou' : undefined}>{String(n).padStart(2, '0')}</span>)}</span></>; })()}</li>))}</ul></div>}
        {share.pagamento?.notaFiscal && <small className="muted">Nota fiscal de serviço: {NOTE_TEXT[share.pagamento.notaFiscal.status] ?? share.pagamento.notaFiscal.status}{share.pagamento.notaFiscal.numero ? ` · nº ${share.pagamento.notaFiscal.numero}` : ''}</small>}
        {share.pagamento?.status === 'confirmado' && <ReceiptPanel shareId={share.id} />}
      </div>
    </details>
  </article>;
}

function AddressCard({ address, onSaved }: { address: Address; onSaved: () => void }) {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setMessage('');
    const body = readAddress(event.currentTarget);
    try {
      const response = await authenticatedFetch('/api/v1/usuarios/me/endereco', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error((Array.isArray(data.message) ? data.message.join(' ') : data.message) || 'Não foi possível salvar o endereço.');
      setMessage(address.nfseAtiva ? 'Endereço salvo. Sua nota fiscal será emitida automaticamente.' : 'Endereço salvo.'); onSaved();
    } catch (issue) { setMessage(issue instanceof Error ? issue.message : 'Erro inesperado.'); } finally { setSaving(false); }
  }
  return <article className="dashboard-card wide keep-title"><h2>{address.nfseAtiva ? 'Endereço para nota fiscal' : 'Meu endereço'}</h2>
    
    <form onSubmit={submit} className="admin-form-grid">
      <AddressFields idPrefix="end" defaults={address} />
      <div className="field" style={{ alignSelf: 'end' }}><button className="button button-primary" disabled={saving}>{saving ? 'Salvando…' : 'Salvar endereço'}</button></div>
    </form>
    {message && <div className={`form-message ${message.startsWith('Endereço salvo') ? 'form-success' : 'form-error'}`}>{message}</div>}
  </article>;
}

/** Lista do que falta para o cadastro ficar completo (telefone, Pix e endereço). */
function ProfileChecklist({ perfil, address, onComplete }: { perfil: Perfil | null; address: Address | null; onComplete: () => void }) {
  if (!perfil) return null;
  const items = [
    { label: 'Nome, CPF e e-mail', done: true },
    { label: 'Telefone com DDD', done: Boolean(perfil.telefone) },
    { label: 'Chave Pix (para receber prêmios e reembolsos)', done: Boolean(perfil.chavePix) },
    ...(address ? [{ label: 'Endereço', done: address.completo }] : []),
  ];
  const done = items.filter((item) => item.done).length;
  const pct = Math.round((done / items.length) * 100);
  return <div className="profile-check" role="status">
    <strong>{!address?'Endereço ainda não verificado':pct === 100 ? 'Cadastro completo' : `Cadastro ${pct}% completo`}</strong>
    <div className="profile-check-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>
    <ul>{items.map((item) => <li key={item.label} className={item.done ? 'is-done' : 'is-todo'}><span aria-hidden="true">{item.done ? '✓' : '!'}</span>{item.label}</li>)}</ul>
    {pct < 100 && <button type="button" className="button button-secondary" onClick={onComplete}>Completar agora</button>}
  </div>;
}

const ICONS: Record<string, string> = {
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0',
  bell: 'M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6Zm4 9a2 2 0 0 0 4 0',
  gauge: 'M4 16a8 8 0 1 1 16 0M12 16l4-5',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6m-6 4h6',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z',
  shield: 'M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6l7-3Z',
  doc: 'M7 3h7l4 4v14H7V3Zm7 0v4h4M9 12h6m-6 4h6',
};
function Icon({ name }: { name: string }) {
  return <svg className="app-row-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name] ?? ICONS.doc} /></svg>;
}
function Row({ title, icon, children, open = false }: { title: string; icon: string; children: React.ReactNode; open?: boolean }) {
  return <details className="app-row" open={open}><summary><Icon name={icon} /><span>{title}</span><span className="app-row-chevron" aria-hidden="true">›</span></summary><div className="app-row-body">{children}</div></details>;
}

export function AccountDashboard() {
  const params = useSearchParams();
  type Tab = 'cotas' | 'carteira' | 'indicar' | 'conta';
  const asTab = (value: string | null): Tab => (value === 'conta' || value === 'carteira' || value === 'indicar' ? value : 'cotas');
  const [tab, setTab] = useState<Tab>(asTab(params.get('aba')));
  const abaParam = params.get('aba');
  useEffect(() => { setTab(asTab(abaParam)); }, [abaParam]);
  function selectTab(next: Tab) {
    setTab(next);
    try { const url = new URL(window.location.href); if (next !== 'cotas') url.searchParams.set('aba', next); else url.searchParams.delete('aba'); window.history.replaceState(null, '', url); } catch { /* sem histórico */ }
  }
  const [dataNonce, setDataNonce] = useState(params.get('abrir')==='dados'?1:0);
  function openMyData() { setDataNonce((value) => value + 1); selectTab('conta'); }
  const [user, setUser] = useState<User | null>(null);
  const [shares, setShares] = useState<Share[]>([]);
  const [address, setAddress] = useState<Address | null>(null);
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [perfil, setPerfil] = useState<Perfil | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const inFlight = useRef(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const [meResponse, sharesResponse] = await Promise.all([authenticatedFetch('/api/v1/auth/me'), authenticatedFetch('/api/v1/cotas/minhas')]);
      if (meResponse.status === 401) { window.location.href = '/login'; return; }
      if (!meResponse.ok || !sharesResponse.ok) throw new Error('Não foi possível carregar sua conta.');
      setUser(await meResponse.json()); setShares(await sharesResponse.json()); setError(''); setUpdatedAt(new Date());
      try { const addressResponse = await authenticatedFetch('/api/v1/usuarios/me/endereco'); setAddress(addressResponse.ok ? await addressResponse.json() : null); } catch { setAddress(null); }
      try { const walletResponse = await authenticatedFetch('/api/v1/usuarios/me/carteira', { cache: 'no-store' }); setWallet(walletResponse.ok ? await walletResponse.json() as WalletData : null); } catch { setWallet(null); }
      try { const profileResponse = await authenticatedFetch('/api/v1/usuarios/me/perfil', { cache: 'no-store' }); setPerfil(profileResponse.ok ? await profileResponse.json() as Perfil : null); } catch { setPerfil(null); }
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Falha ao carregar.'); } finally { setLoading(false); inFlight.current = false; }
  }, []);
  useEffect(() => { void load();
    const refresh = () => { if (document.visibilityState === 'visible' && navigator.onLine) void load(); };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('online', refresh); window.addEventListener('focus', refresh);
    return () => { clearInterval(timer); window.removeEventListener('online', refresh); window.removeEventListener('focus', refresh); };
  }, [load]);

  async function logout() { if(inPreview()) { previewNotice(); return; } await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include' }); window.location.href = '/'; }
  if (loading) return <div className="empty-state"><span>BL</span><h3>Carregando sua conta…</h3></div>;
  if (error && !user) return <div className="notice notice-error"><strong>Não foi possível abrir sua conta</strong><span>{error}</span></div>;

  const paidShares = shares.filter((item) => PAID.includes(item.status));
  const spent = paidShares.reduce((sum, item) => sum + Number(item.valorPago ?? 0), 0);
  const awaiting = shares.filter((item) => item.status === 'reservada' && !(item.expiraReservaEm && new Date(item.expiraReservaEm) < new Date())).length;
  const prizes = shares.filter((item) => item.status === 'premiada').reduce((sum, item) => sum + Number(item.valorPremio ?? 0), 0);

  const isStaff = user?.papel !== undefined && user.papel !== 'cotista';
  const missing=missingProfile(perfil,address);
  return <div className="account-app">
    <header className="account-top">
      <div><h1>Olá, {user?.nome?.split(' ')[0]}</h1></div>
      <div className="account-top-actions">{user?.papel === 'admin' && <Link className="button button-secondary" href="/admin">Administração</Link>}{user?.papel === 'afiliado' && <Link className="button button-secondary" href="/afiliado">Painel do afiliado</Link>}<button type="button" className="button button-ghost" onClick={() => void logout()}>Sair</button></div>
    </header>
    {error && <p className="notice" role="status">{error} Os dados abaixo são da última consulta concluída.</p>}
    {!isStaff&&tab!=='conta'&&missing.length>0&&<NoticeDelay group="profile" owner={user?.id} marker={noticeMarker(missing)}><button type="button" className={taskStyle.callout} onClick={openMyData}><span aria-hidden="true">!</span><div><strong>Complete seu cadastro</strong><small>{missing.join(' · ')}</small></div><b>Ver pendências ›</b></button></NoticeDelay>}
    <div className="account-stats is-four" aria-label="Resumo">
      <div><small>Investido</small><strong>{money(spent)}</strong></div>
      <div><small>A pagar</small><strong>{awaiting}</strong></div>
      <div><small>Prêmios</small><strong>{money(prizes)}</strong></div>
      <div><small>Saldo na carteira</small><strong>{wallet ? brl(wallet.saldoCentavos) : '—'}</strong></div>
    </div>
    <div className="account-tabs is-four" role="tablist" aria-label="Seções da conta">
      <button type="button" role="tab" aria-selected={tab === 'cotas'} className={tab === 'cotas' ? 'is-on' : ''} onClick={() => selectTab('cotas')}>Minhas cotas</button>
      <button type="button" role="tab" aria-selected={tab === 'carteira'} className={tab === 'carteira' ? 'is-on' : ''} onClick={() => selectTab('carteira')}>Carteira</button>
      <button type="button" role="tab" aria-selected={tab === 'indicar'} className={tab === 'indicar' ? 'is-on' : ''} onClick={() => selectTab('indicar')}>Indicar amigos</button>
      <button type="button" role="tab" aria-selected={tab === 'conta'} className={tab === 'conta' ? 'is-on' : ''} onClick={() => selectTab('conta')}>Minha conta</button>
    </div>
    {tab === 'cotas' ? <div className="account-section">
      <WhatsappJoin className="is-account" groups />
      <NotificationsCard />
      {shares.length ? <div className="cota-list">{shares.map((share) => <ShareCard key={share.id} share={share} onPaid={() => void load()} />)}</div>
        : <div className="empty-state compact"><h3>Você ainda não tem cotas</h3><Link className="button button-primary" href="/aplicativo">Ver bolões</Link></div>}
      
    </div> : tab === 'carteira' ? <WalletTab wallet={wallet} />
    : tab === 'indicar' ? <ReferralTab pixMissing={perfil !== null && !perfil.chavePix} onOpenData={openMyData} />
    : <div className="account-section app-rows">
      <ProfileChecklist perfil={perfil} address={address} onComplete={openMyData} />
      <Row key={dataNonce} title="Meus dados" icon="user" open={dataNonce > 0}>
        <ProfilePanel showPix showPhoto={isStaff} pixLabel="Chave Pix (para receber prêmios e reembolsos)" onSaved={() => void load()} />
        {address && <AddressCard address={address} onSaved={() => void load()} />}
      </Row>
      <Row title="Minha carteira" icon="receipt"><p className="muted">Saldo de {wallet ? brl(wallet.saldoCentavos) : '—'}.</p><button type="button" className="button button-secondary" onClick={() => selectTab('carteira')}>Abrir carteira e extrato</button></Row>
      <Row title="Meu depoimento" icon="user" open={params.get('abrir') === 'depoimento'}><TestimonialForm /></Row>
      <Row title="Avisos no celular" icon="bell">{inPreview()?<section className="card" aria-labelledby="push-titulo"><div className="card-heading"><h2 id="push-titulo">Avisos no celular</h2></div><p>Avisos são configurados no aparelho do titular.</p></section>:<PushToggle />}</Row>
      <Row title="Avise-me de novos bolões" icon="bell"><ModalityAlertsCard /></Row>
      <Row title="Limite de gastos" icon="gauge"><ResponsiblePlayCard /></Row>
      <Row title="Comprovantes" icon="receipt"><ReceiptsCard /></Row>
      <Row title="Alterar senha" icon="lock" open={params.get('abrir') === 'senha'}><PasswordCard /></Row>
      {isStaff && <Row title="Verificação em duas etapas" icon="shield"><TwoFactorCard role={user?.papel} /></Row>}
      <Link className="app-row-link" href="/minha-conta/contratos"><Icon name="doc" /><span>Contratos e aceites</span><span aria-hidden="true">›</span></Link>
      <Row title="Privacidade e dados" icon="shield"><PrivacyCard /></Row>
    </div>}
  </div>;
}
