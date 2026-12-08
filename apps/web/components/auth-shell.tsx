import Link from 'next/link';
import { AuthForm, type InviteView } from './auth-form';
import { ThemeToggle } from './theme-toggle';
import { GoogleButton } from './google-button';

function BrandMark() {
  return <span className="brand-icon"><img src="/brand/bl-app-icon.png" alt="" aria-hidden="true" /></span>;
}

export function AuthShell({ mode, audience = 'cliente', extra, invite }: { mode: 'login' | 'register'; audience?: 'cliente' | 'admin' | 'afiliado' | 'loterica'; extra?: React.ReactNode; invite?: InviteView | null }) {
  const register = mode === 'register';
  const admin = audience === 'admin';
  const afiliado = audience === 'afiliado';
  const loterica = audience === 'loterica';
  return <main className="auth-layout" id="main-content"><section className="auth-brand-panel"><div><Link className="brand auth-brand" href="/"><BrandMark /><span><strong>Bolão Livre</strong></span></Link><h1>{loterica ? 'Área da lotérica parceira.' : admin ? 'Painel da equipe BL.' : afiliado ? 'Suas cotas, vendas e comissões.' : register ? (invite?.tipo === 'afiliado' ? 'Seu cadastro de afiliado começa aqui.' : 'Sua participação começa aqui.') : 'Bem-vindo de volta ao BL.'}</h1><p>{loterica ? 'Jogos para registrar, envio dos comprovantes e conversa com a equipe do BL.' : admin ? 'Concursos, bolões, cotas, recebimentos e comprovantes em um só lugar. Acesso restrito à equipe.' : afiliado ? 'Acompanhe quem comprou pelo seu link, os bolões que você criou e as comissões a receber.' : 'Acompanhe concursos, reservas, pagamentos, comprovantes e resultados em uma experiência única.'}</p></div></section><section className="auth-form-panel"><ThemeToggle /><div className="form-card"><Link className="brand" href="/"><BrandMark /><span><strong>Bolão Livre</strong><small>Concursos oficiais</small></span></Link><h2>{loterica ? 'Entrar como lotérica' : admin ? 'Logar no painel' : afiliado ? 'Logar como afiliado' : register ? 'Criar conta' : 'Logar'}</h2><p>{loterica ? 'Use o e-mail e a senha da conta ligada à sua lotérica.' : admin ? 'Use o e-mail e a senha da sua conta de administrador.' : afiliado ? 'Use o e-mail e a senha da sua conta de afiliado.' : register ? 'Cadastro exclusivo para maiores de 18 anos.' : 'Acesse suas cotas e acompanhe as participações.'}</p><AuthForm mode={mode} audience={audience} invite={invite}/>{audience === 'cliente' && (!invite || invite.tipo === 'cliente' || invite.tipo === 'indicacao') && <GoogleButton mode={mode} convite={invite?.codigo ?? null} />}{extra}</div></section></main>;
}

/** Casca simples (mesma identidade visual) para telas de recuperação de senha. */
export function AuthPanel({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return <main className="auth-layout" id="main-content"><section className="auth-brand-panel"><div><Link className="brand auth-brand" href="/"><BrandMark /><span><strong>Bolão Livre</strong></span></Link><h1>Vamos recuperar o seu acesso.</h1><p>Por segurança, o link de redefinição vale por pouco tempo e só pode ser usado uma vez.</p></div></section><section className="auth-form-panel"><ThemeToggle /><div className="form-card"><Link className="brand" href="/"><BrandMark /><span><strong>Bolão Livre</strong><small>Concursos oficiais</small></span></Link><h2>{title}</h2><p>{subtitle}</p>{children}</div></section></main>;
}
