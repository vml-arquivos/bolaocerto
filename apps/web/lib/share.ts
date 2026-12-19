/** Conteúdo a compartilhar: link (opcional quando é só um arquivo), título e mensagem. */
export type ShareContent = { url?: string; title: string; text?: string };

/** Mensagem completa: texto e link, um embaixo do outro. */
export function shareMessage({ url, title, text }: ShareContent): string {
  return [text?.trim() || title, url].filter(Boolean).join('\n');
}

/** Endereços de cada app. Facebook, X e Telegram só aparecem quando há link. */
export function shareLinks(content: ShareContent) {
  const enc = encodeURIComponent;
  const message = shareMessage(content);
  const text = content.text?.trim() || content.title;
  const url = content.url;
  return {
    whatsapp: `https://wa.me/?text=${enc(message)}`,
    email: `mailto:?subject=${enc(content.title)}&body=${enc(message)}`,
    sms: `sms:?&body=${enc(message)}`,
    telegram: url ? `https://t.me/share/url?url=${enc(url)}&text=${enc(text)}` : null,
    facebook: url ? `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}` : null,
    x: url ? `https://twitter.com/intent/tweet?text=${enc(text)}&url=${enc(url)}` : null,
  };
}

/** Endereço completo a partir de um caminho do site (no painel admin, aponta para o site público). */
export function absoluteSiteUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  if (typeof window === 'undefined') return path;
  const origin = window.location.origin.replace('//admin.', '//');
  return `${origin}${path.startsWith('/') ? '' : '/'}${path}`;
}

/** Copia texto mesmo onde a área de transferência moderna não está liberada (navegador antigo, página sem HTTPS). */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* tenta o jeito antigo */ }
  try {
    const area = document.createElement('textarea');
    area.value = text; area.setAttribute('readonly', ''); area.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(area); area.select(); area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy'); area.remove(); return ok;
  } catch { return false; }
}
