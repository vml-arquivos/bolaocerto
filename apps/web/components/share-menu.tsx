'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { absoluteSiteUrl, copyText, shareLinks, shareMessage, type ShareContent } from '../lib/share';

export type { ShareContent } from '../lib/share';

type Props = ShareContent & {
  /** Busca o arquivo (recibo, nota, contrato...). Com ele, o compartilhar envia o próprio documento. */
  getFile?: () => Promise<File>;
  variant?: 'site' | 'admin';
  label?: string;
  className?: string;
  /** Troca as classes do botão (para combinar com barras próprias, como a do leitor de PDF). */
  buttonClassName?: string;
  small?: boolean;
  /** Abre a janela por fora (ex.: um item do menu de ações), sem mostrar o botão. */
  open?: boolean;
  onClose?: () => void;
};

type Support = { link: boolean; file: boolean };

function detectSupport(): Support {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return { link: false, file: false };
  let file = false;
  try { file = typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File(['%PDF'], 'teste.pdf', { type: 'application/pdf' })] }); } catch { file = false; }
  return { link: true, file };
}

function saveFile(file: File) {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = file.name; document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const isCancel = (error: unknown) => (error as { name?: string } | null)?.name === 'AbortError';

/**
 * Botão Compartilhar: abre uma janela com Compartilhar pelo aparelho (mostra WhatsApp, Instagram, e-mail e os demais apps
 * instalados), WhatsApp, Instagram, E-mail, Telegram, Facebook, X, SMS e Copiar link.
 * Com `getFile`, envia o próprio arquivo; onde o aparelho não deixa enviar arquivo, baixa o arquivo e abre o app com a mensagem.
 */
export function ShareMenu({ url: rawUrl, title, text, getFile, variant = 'site', label = 'Compartilhar', className, buttonClassName, small = true, open: openFromOutside, onClose }: Props) {
  const [openInside, setOpenInside] = useState(false);
  const controlled = openFromOutside !== undefined;
  const open = controlled ? openFromOutside : openInside;
  const setOpen = (value: boolean) => { if (controlled) { if (!value) onClose?.(); } else setOpenInside(value); };
  const [support, setSupport] = useState<Support>({ link: false, file: false });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const fileRef = useRef<File | null>(null);
  // Caminho do site ("/boloes/...") vira endereço completo do site público.
  const url = rawUrl ? (rawUrl.startsWith('/') ? absoluteSiteUrl(rawUrl) : rawUrl) : undefined;
  const content: ShareContent = { url, title, text };
  const links = shareLinks(content);
  const message = shareMessage(content);
  const hasFile = Boolean(getFile);

  useEffect(() => { setSupport(detectSupport()); }, []);
  useEffect(() => { if (open) setNote(''); fileRef.current = null; }, [open, url, title]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  async function file(): Promise<File> {
    if (fileRef.current) return fileRef.current;
    if (!getFile) throw new Error('Arquivo indisponível.');
    fileRef.current = await getFile();
    return fileRef.current;
  }

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key); setNote('');
    try { await action(); }
    catch (error) { if (!isCancel(error)) setNote(error instanceof Error && error.message ? error.message : 'Não foi possível compartilhar agora.'); }
    finally { setBusy(''); }
  }

  /** Tela de compartilhar do próprio aparelho (celular, Windows, Mac): lista os apps instalados, Instagram incluído. */
  async function native() {
    if (hasFile && support.file) {
      const item = await file();
      const payload: ShareData = { files: [item], title, text: message };
      if (navigator.canShare?.(payload)) { await navigator.share(payload); return; }
    }
    await navigator.share({ title, text: text ?? title, ...(url ? { url } : {}) });
  }

  /** Abre o app escolhido. Com arquivo, baixa antes e avisa para anexar. */
  async function openChannel(href: string, sameTab = false) {
    if (hasFile) {
      saveFile(await file());
      setNote('O arquivo foi baixado no seu aparelho. Anexe-o na conversa que abriu.');
    }
    if (sameTab) window.location.href = href; else window.open(href, '_blank', 'noopener,noreferrer');
  }

  async function instagram() {
    // O Instagram não aceita link de compartilhar pela web: no aparelho, ele aparece na tela de compartilhar.
    if (hasFile ? support.file : support.link) { await native(); return; }
    const copied = await copyText(message);
    if (hasFile) saveFile(await file());
    window.open('https://www.instagram.com/direct/inbox/', '_blank', 'noopener,noreferrer');
    setNote(copied ? `Mensagem copiada${hasFile ? ' e arquivo baixado' : ''}. Cole na conversa do Instagram que abriu.` : 'Abrimos o Instagram. Copie o link abaixo e cole na conversa.');
  }

  async function copy() {
    const ok = await copyText(url || message);
    setNote(ok ? (url ? 'Link copiado.' : 'Mensagem copiada.') : 'Não consegui copiar. Selecione o link abaixo e copie.');
  }

  const trigger = buttonClassName ?? (variant === 'admin'
    ? `admin-button${small ? ' admin-button-small' : ''}`
    : `button button-secondary${small ? ' button-small' : ''}`);

  const option = (key: string, name: string, action: () => Promise<void>, hint?: string) => (
    <button key={key} type="button" className={`share-option share-${key}`} disabled={Boolean(busy)} onClick={() => void run(key, action)}>
      <span className="share-option-icon" aria-hidden="true">{ICONS[key] ?? '↗'}</span>
      <span className="share-option-text"><strong>{busy === key ? 'Abrindo…' : name}</strong>{hint && <small>{hint}</small>}</span>
    </button>
  );

  const panel = open ? <div className="share-overlay" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
    <div className="share-dialog" role="dialog" aria-modal="true" aria-label={`Compartilhar: ${title}`}>
      <header className="share-dialog-head">
        <div><span className="overline">Compartilhar</span><strong>{title}</strong></div>
        <button type="button" className="share-close" onClick={() => setOpen(false)} aria-label="Fechar">×</button>
      </header>
      <div className="share-grid">
        {(hasFile ? support.file || support.link : support.link) && option('aparelho', 'Pelo aparelho', native, 'WhatsApp, Instagram, e-mail e outros apps')}
        {option('whatsapp', 'WhatsApp', () => openChannel(links.whatsapp))}
        {option('instagram', 'Instagram', instagram)}
        {option('email', 'E-mail', () => openChannel(links.email, true))}
        {links.telegram && option('telegram', 'Telegram', () => openChannel(links.telegram!))}
        {links.facebook && option('facebook', 'Facebook', () => openChannel(links.facebook!))}
        {links.x && option('x', 'X (Twitter)', () => openChannel(links.x!))}
        {option('sms', 'SMS', () => openChannel(links.sms, true))}
        {hasFile && option('baixar', 'Baixar arquivo', async () => { saveFile(await file()); setNote('Arquivo baixado.'); })}
        {option('copiar', url ? 'Copiar link' : 'Copiar mensagem', copy)}
      </div>
      {url && <input className="share-url" readOnly value={url} onFocus={(event) => event.currentTarget.select()} aria-label="Link para compartilhar" />}
      {hasFile && !support.file && <small className="share-help">Neste aparelho, o arquivo é baixado e o app abre com a mensagem pronta. É só anexar.</small>}
      {note && <p className="share-note" role="status">{note}</p>}
    </div>
  </div> : null;

  if (controlled) return panel && typeof document !== 'undefined' ? createPortal(panel, document.body) : null;
  return <>
    <button type="button" className={`${trigger} share-trigger${className ? ` ${className}` : ''}`} onClick={() => { setNote(''); setOpen(true); }} aria-haspopup="dialog">
      <span aria-hidden="true">↗</span> {label}
    </button>
    {panel && typeof document !== 'undefined' ? createPortal(panel, document.body) : null}
  </>;
}

const ICONS: Record<string, string> = {
  aparelho: '⤴', whatsapp: 'W', instagram: 'IG', email: '@', telegram: 'T', facebook: 'f', x: 'X', sms: '✉', baixar: '↓', copiar: '⧉',
};
