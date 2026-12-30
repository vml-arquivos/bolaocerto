// Credencial curta, exclusiva desta aba. Nunca persistir em storage, cookies ou URL.
export const previewPath = (path: string) => /^\/admin\/espelho(?:\/|$)/.test(path);
export const inPreview = () =>
  typeof window !== 'undefined' && (!!active || previewPath(window.location.pathname));
let active: { path: string; ticket: string; until: number } | undefined;
export function bindPreview(ticket: string, until: number) {
  if (!inPreview()) throw Error('Rota de supervisão inválida.');
  active = { path: window.location.pathname, ticket, until };
  return () => {
    if (active?.ticket === ticket) active = undefined;
  };
}
export function previewNotice(message = 'Ação indisponível em modo de leitura.') {
  window.dispatchEvent(new CustomEvent('bl:preview-notice', { detail: message }));
}
export function previewNavigation(href: string, scope: string, id: string) {
  const url = new URL(href, 'https://preview.invalid');
  if (url.origin !== 'https://preview.invalid') return null;
  const target: Record<string, string> = {
    '/minha-conta': 'conta',
    '/minha-conta/contratos': 'contratos',
    '/afiliado': 'afiliado',
    '/loterica': 'loterica',
  };
  const area = target[url.pathname];
  if (!area || (scope === 'loterica') !== (area === 'loterica')) return null;
  return '/admin/espelho/' + area + '/' + id + url.search;
}
export function previewTab(href: string) {
  return inPreview()
    ? window.location.pathname + (href.includes('?') ? href.slice(href.indexOf('?')) : '')
    : href;
}
export async function scopedRead(path: string, options?: RequestInit) {
  const deny = (text: string) => {
    previewNotice(text);
    return Response.json({ message: text }, { status: 403 });
  };
  if (!active || active.path !== location.pathname || active.until <= Date.now())
    return deny('Supervisão encerrada.');
  const url = new URL(path, location.origin);
  if (
    url.origin !== location.origin ||
    !url.pathname.startsWith('/api/v1/') ||
    (options?.method ?? 'GET').toUpperCase() !== 'GET' ||
    options?.body
  )
    return deny('Somente leitura. Nenhuma alteração foi enviada.');
  const headers = new Headers(options?.headers);
  headers.set('x-bl-espelho', active.ticket);
  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });
  if (
    response.status === 401 ||
    (response.status === 403 &&
      (
        await response
          .clone()
          .json()
          .catch(() => null)
      )?.message?.startsWith?.('Visualização indisponível'))
  )
    window.dispatchEvent(new Event('bl:preview-end'));
  return response;
}
export function panelFetch(path: string, options?: RequestInit) {
  return inPreview() ? scopedRead(path, options) : fetch(path, options);
}
export function panelOrigin() {
  return inPreview() ? window.location.origin.replace('//admin.', '//') : window.location.origin;
}
