'use client';

import { useState } from 'react';
import { ShareMenu } from './share-menu';

export { copyText } from '../lib/share';
import { copyText } from '../lib/share';

/** Link de convite à vista, com Copiar, Compartilhar (celular) e WhatsApp. */
export function InviteLinkActions({ link, kind, compact = false }: { link: string; kind?: string; compact?: boolean }) {
  const [copied, setCopied] = useState<'' | 'ok' | 'fail'>('');
  const message = kind === 'afiliado'
    ? `Olá! Este é o seu convite para ser afiliado do Bolão Livre. Faça o seu cadastro pelo link: ${link}`
    : `Olá! Este é o seu convite para o Bolão Livre. Faça o seu cadastro pelo link: ${link}`;
  async function copy() { const ok = await copyText(link); setCopied(ok ? 'ok' : 'fail'); window.setTimeout(() => setCopied(''), 2500); }
  return <div className={`invite-link${compact ? ' is-compact' : ''}`}>
    {!compact && <input className="invite-link-url" readOnly value={link} onFocus={(event) => event.currentTarget.select()} aria-label="Link do convite" />}
    <div className="invite-link-buttons">
      <button type="button" className="admin-button admin-button-small admin-button-primary" onClick={() => void copy()}>{copied === 'ok' ? 'Copiado ✓' : copied === 'fail' ? 'Selecione e copie' : 'Copiar link'}</button>
      <ShareMenu variant="admin" title={kind === 'afiliado' ? 'Convite para afiliado do Bolão Livre' : 'Convite Bolão Livre'} text={message.replace(`: ${link}`, ':')} url={link} />
      <a className="admin-button admin-button-small" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">WhatsApp</a>
    </div>
  </div>;
}
