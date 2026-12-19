'use client';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { ShareMenu } from './share-menu';
import { authenticatedFetch } from '../lib/client-api';
import { AdminDrawer } from './admin-drawer';
import { useIsSuperAdmin } from './staff-gate';
import { startViewAs } from '../lib/view-as';
import { AccessPanel } from './admin-access-panel';
type User = { id: string; nome: string; email: string; cpf: string; telefone: string | null; dataNascimento: string | null; papel: string; statusKyc: string; desativadoEm: string | null; criadoEm: string; _count: { cotasCompradas: number; boloesCriados: number } };
async function api(path: string, options?: RequestInit) {
  const response = await authenticatedFetch(path, { ...options, cache: 'no-store' });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(Array.isArray(result.message) ? result.message.join(' ') : result.message || 'Não foi possível concluir.');
  return result;
}
const roleLabels: Record<string, string> = { cotista: 'Cliente / cotista', afiliado: 'Afiliado', operacao: 'Equipe de operação', admin: 'Administrador' };
export function AdminUserEditor({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => Promise<void> }) {
  const superAdmin = useIsSuperAdmin();
  const [user, setUser] = useState<User | null>(null);
  const [message, setMessage] = useState('');
  const [savedEmail, setSavedEmail] = useState('');
  const [resetLink, setResetLink] = useState<{ link: string; expiraEm: string; aviso: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedRole, setSavedRole] = useState('');
  const messageRef = useRef<HTMLParagraphElement>(null);
  // O aviso fica no topo do painel: leva a tela até ele para o erro não passar despercebido.
  useEffect(() => { if (message) messageRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [message]);
  useEffect(() => { let cancelled = false; void api(`/api/v1/admin/usuarios/${id}`).then(data => { if (!cancelled) { setUser(data); setSavedEmail(data.email); setSavedRole(data.papel); } }).catch(error => { if (!cancelled) setMessage(error.message); }); return () => { cancelled = true; }; }, [id]);
  async function save(event: FormEvent) {
    event.preventDefault(); if (!user || busy) return;
    setBusy(true); setMessage('');
    try {
      // Um só "Salvar": se o perfil de acesso também foi trocado, ele é aplicado junto (antes só o botão de baixo aplicava).
      const roleChanged = user.papel !== savedRole;
      if (roleChanged && !window.confirm(`Mudar o perfil para "${roleLabels[user.papel] ?? user.papel}"? As sessões atuais da pessoa serão encerradas.`)) { setBusy(false); return; }
      await api(`/api/v1/admin/usuarios/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nome: user.nome, email: user.email, telefone: user.telefone ?? '', ...(user.dataNascimento ? { dataNascimento: user.dataNascimento.slice(0, 10) } : {}) }) });
      if (roleChanged) await applyRole(user.papel);
      await onDone(); onClose();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Falha ao salvar.'); } finally { setBusy(false); }
  }
  async function action(type: 'reset' | 'remove' | 'restore' | 'delete' | 'link') {
    if (!user || busy) return;
    if ((type === 'reset' || type === 'link') && user.email !== savedEmail) { setMessage('Salve a alteração de e-mail antes de enviar a redefinição.'); return; }
    const prompts = { link: 'Gerar um link pessoal de redefinição? Links anteriores serão invalidados. Entregue-o somente ao titular da conta.', delete: 'Excluir esta conta de vez? Não dá para desfazer. Contas com histórico (cotas, contratos, bolões, repasses) não são apagadas: nesse caso use "Remover acesso".', reset: `Enviar instruções de nova senha para ${user.email}? A senha atual não será exibida nem alterada pelo administrador.`, remove: 'Remover o acesso desta conta? As sessões serão encerradas. Cotas, pagamentos e contratos ficam preservados. Você poderá reativar o acesso.', restore: 'Reativar o acesso desta conta? A pessoa poderá entrar novamente.' };
    if (!window.confirm(prompts[type])) return;
    setBusy(true); setMessage('');
    if (type === 'link' || type === 'reset') setResetLink(null);
    try {
      const suffix = type === 'link' ? '/redefinicao-senha' : type === 'delete' ? '/definitivo' : type === 'reset' ? '/reenviar-senha' : type === 'restore' ? '/reativar' : '';
      const result = await api(`/api/v1/admin/usuarios/${id}${suffix}`, { method: (type === 'remove' || type === 'delete') ? 'DELETE' : 'POST' });
      if (type === 'link') { setResetLink(result); setMessage('Link gerado. Nenhum e-mail foi enviado.'); }
      else if (type === 'reset') setMessage(result.mensagem || 'Solicitação enviada.');
      else { await onDone(); onClose(); }
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Falha na operação.'); } finally { setBusy(false); }
  }
  /** Grava o perfil e confere a resposta do servidor: só dá como feito se o perfil salvo for o escolhido. */
  async function applyRole(papel: string) {
    const result = await api(`/api/v1/admin/usuarios/${id}/papel`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ papel }) });
    if (result?.papel !== papel) throw new Error('O perfil não foi alterado. Atualize a página e tente de novo.');
    setSavedRole(papel);
  }
  async function saveRole() {
    if (!user || busy) return;
    if (user.papel === savedRole) { setMessage('Escolha outro perfil na lista antes de aplicar.'); return; }
    if (!window.confirm(`Mudar o perfil para "${roleLabels[user.papel] ?? user.papel}"? As sessões atuais da pessoa serão encerradas.`)) return;
    setBusy(true); setMessage('');
    try {
      await applyRole(user.papel);
      await onDone(); onClose();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Falha ao alterar acesso.'); } finally { setBusy(false); }
  }
  return <AdminDrawer title="Conta e acessos" onClose={() => { if (!busy) onClose(); }}>
    {message && <p role="alert" ref={messageRef} className="notice admin-editor-message">{message}</p>}
    {!user && !message && <p>Carregando cadastro…</p>}
    {user && <><p><strong>{roleLabels[savedRole] ?? savedRole}</strong> · {user.desativadoEm ? 'Acesso removido' : 'Conta ativa'} · {user._count.cotasCompradas} participações · {user._count.boloesCriados} bolões criados</p>
      <form className="admin-form-grid" onSubmit={save}>
        <label className="admin-field"><span>Nome</span><input required minLength={2} maxLength={150} value={user.nome} onChange={e => setUser({ ...user, nome: e.target.value })}/></label>
        <label className="admin-field"><span>E-mail</span><input required type="email" maxLength={180} value={user.email} onChange={e => setUser({ ...user, email: e.target.value })}/></label>
        <label className="admin-field"><span>Telefone</span><input type="tel" maxLength={20} value={user.telefone ?? ''} onChange={e => setUser({ ...user, telefone: e.target.value })}/></label>
        <label className="admin-field"><span>Nascimento (opcional)</span><input type="date" value={(user.dataNascimento ?? '').slice(0, 10)} onChange={e => setUser({ ...user, dataNascimento: e.target.value })}/></label>
        <p className="admin-help">CPF: {user.cpf}</p>
        <button className="admin-button" disabled={busy}>{busy ? 'Processando…' : 'Salvar alterações'}</button>
      </form>
      <hr/><h3>Perfil de acesso</h3>
      <label className="admin-field"><span>Permissões do usuário</span><select value={user.papel} disabled={busy} onChange={e => setUser({ ...user, papel: e.target.value })}><option value="cotista">Cliente / cotista</option><option value="afiliado">Afiliado</option><option value="operacao">Equipe de operação</option>{(superAdmin || user.papel === 'admin') && <option value="admin">Administrador</option>}</select></label>
      
      {user.papel !== savedRole && <p className="admin-help">Perfil atual: <strong>{roleLabels[savedRole] ?? savedRole}</strong>. A troca vale ao clicar em "Aplicar perfil de acesso" ou em "Salvar alterações".{savedRole === 'afiliado' ? ' O cadastro de afiliado fica inativo (o histórico de comissões é mantido).' : ''}</p>}
      <button type="button" className="admin-button" disabled={busy || user.papel === savedRole} onClick={() => void saveRole()}>{busy ? 'Processando…' : 'Aplicar perfil de acesso'}</button>
      {superAdmin && (savedRole === 'admin' || savedRole === 'operacao') && <AccessPanel key={`${id}-${savedRole}`} userId={id} />}
      {superAdmin && (savedRole === 'admin' || savedRole === 'operacao') && <div className="view-as-editor"><button type="button" className="admin-button admin-button-ghost" onClick={() => startViewAs(id)}>Ver o painel como esta pessoa</button></div>}
      <hr/><h3>Recuperação de senha</h3>
      
      <div className="admin-row-actions"><button className="admin-button admin-button-ghost" disabled={busy || Boolean(user.desativadoEm)} onClick={() => void action('link')}>Gerar link de redefinição</button><button className="admin-button admin-button-ghost" disabled={busy || Boolean(user.desativadoEm)} onClick={() => void action('reset')}>Enviar redefinição de senha</button><button className="admin-button admin-button-ghost" disabled={busy} onClick={() => void action(user.desativadoEm ? 'restore' : 'remove')}>{user.desativadoEm ? 'Reativar conta' : 'Remover acesso'}</button></div>
      {resetLink && <div className="notice"><label className="admin-field"><span>Link pessoal de redefinição</span><input readOnly value={resetLink.link} onFocus={e => e.currentTarget.select()} /></label><p>Válido até {new Date(resetLink.expiraEm).toLocaleString('pt-BR')}. {resetLink.aviso}</p><button className="admin-button" type="button" onClick={async () => { try { await navigator.clipboard.writeText(resetLink.link); setMessage('Link copiado. Envie somente ao titular da conta.'); } catch { setMessage('Selecione o campo do link e copie manualmente.'); } }}>Copiar link</button><button className="admin-button admin-button-ghost" type="button" onClick={() => setResetLink(null)}>Ocultar link</button><ShareMenu variant="admin" small={false} label="Enviar ao titular" title="Redefinir a senha do Bolão Livre" text="Use este link pessoal para criar uma nova senha no Bolão Livre. Não repasse a ninguém:" url={resetLink.link} /><p className="admin-help">Ocultar fecha a exibição; o link continua válido até ser usado, substituído ou expirar.</p></div>}
      <button className="admin-button admin-button-danger" disabled={busy} onClick={() => void action('delete')}>Excluir conta</button>
      
    </>}
  </AdminDrawer>;
}
