'use client';
import { useEffect, useState, type ReactNode, type MouseEvent } from 'react';
import { bindPreview, previewNavigation, previewNotice, scopedRead } from '../lib/panel-preview';
import styles from './preview-boundary.module.css';

const names: Record<string, string> = {
  conta: 'Cotista',
  contratos: 'Contratos',
  afiliado: 'Afiliado',
  loterica: 'Lotérica',
};
export function PreviewBoundary({ area, id, children }: { area: string; id: string; children: ReactNode }) {
  const [name, setName] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    let release: (() => void) | undefined;
    const until = Date.now() + 600000;
    const end = () => {
      abort.abort();
      release?.();
      setName('');
      setError('Supervisão encerrada. Abra o painel novamente para continuar.');
    };
    const check = () => {
      if (Date.now() >= until) end();
    };
    const show = (event: Event) => setNotice((event as CustomEvent<string>).detail);
    const timer = window.setTimeout(end, 600000);
    const resume = (e: PageTransitionEvent) => {
      if (e.persisted) end();
    };
    window.addEventListener('pageshow', resume);
    window.addEventListener('bl:preview-end', end);
    window.addEventListener('bl:preview-notice', show);
    document.addEventListener('visibilitychange', check);
    const scope = area === 'contratos' ? 'conta' : area;
    void (async () => {
      const res = await fetch('/api/v1/auth/espelho/' + scope + '/' + id, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: abort.signal,
        redirect: 'error',
      });
      const data = await res.json();
      if (!res.ok || !data.ticket || data.area !== scope || data.id !== id)
        throw Error(
          res.status === 401
            ? 'Sessão expirada. Entre novamente no painel.'
            : 'Sem acesso a esta conta ou vínculo inativo.',
        );
      if (abort.signal.aborted) return;
      release = bindPreview(data.ticket, until);
      setName(data.nome || names[area] || 'Conta');
    })().catch((e) => {
      if (!abort.signal.aborted) setError(e.message || 'Não foi possível iniciar a supervisão.');
    });
    return () => {
      abort.abort();
      release?.();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('bl:preview-end', end);
      window.removeEventListener('bl:preview-notice', show);
    };
  }, [area, id]);
  function intercept(e: MouseEvent) {
    if (!(e.target instanceof Element)) return;
    const el = e.target.closest('a,button,input[type=file]');
    if (!el) return;
    if (!(el instanceof HTMLAnchorElement)) {
      if (
        el.matches('input[type=file]') ||
        /^(sair|salvar|ativar|desativar|excluir|assinar|enviar mensagem|enviar arquivo|cancelar compra|confirmar registro|registrar aposta|pagar|instalar|compartilhar|alterar senha|remover foto|trocar foto|solicitar saque|pedir cancelamento)\b/i.test(
          el.textContent?.trim() || '',
        )
      ) {
        e.preventDefault();
        e.stopPropagation();
        previewNotice();
      }
      return;
    }
    const raw = el.getAttribute('href') || '';
    if (raw.startsWith('#') || raw.startsWith('blob:')) return;
    e.preventDefault();
    e.stopPropagation();
    if (el.origin !== location.origin) return previewNotice('Links externos ficam fora da supervisão.');
    const dest = previewNavigation(el.pathname + el.search, area, id);
    if (dest) {
      if (dest.split('?')[0] === location.pathname) {
        window.history.pushState(null, '', dest);
        window.scrollTo(0, 0);
      } else window.location.assign(dest);
      return;
    }
    if (/^\/api\/v1\/anexos\/[a-f0-9-]+\/arquivo$/.test(el.pathname)) {
      void scopedRead(el.pathname)
        .then(async (res) => {
          if (!res.ok) throw Error();
          const blob = await res.blob();
          if (!/^(application\/pdf|image\/(jpeg|png|webp))$/.test(blob.type)) throw Error();
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = 'comprovante';
          link.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 60000);
        })
        .catch(() => previewNotice('Arquivo indisponível para esta conta.'));
      return;
    }
    previewNotice('Esta página fica fora do painel em leitura.');
  }
  return (
    <>
      <aside className={styles.bar} aria-label="Supervisão">
        <strong>
          Somente leitura · {names[area]}
          {name ? ' · ' + name : ''}
        </strong>
        <span>10 min · Acesso registrado</span>
        <a
          href="/admin?view=paineis"
          onClick={() => {
            if (window.history.length <= 1) window.close();
          }}
        >
          Voltar aos painéis
        </a>
      </aside>
      {error ? (
        <p role="alert" className={styles.status}>
          {error}
        </p>
      ) : !name ? (
        <p className={styles.status}>Conferindo acesso…</p>
      ) : (
        <div
          className={styles.screen}
          onClickCapture={intercept}
          onAuxClickCapture={intercept}
          onSubmitCapture={(e) => {
            e.preventDefault();
            e.stopPropagation();
            previewNotice();
          }}
        >
          {children}
        </div>
      )}
      {notice && (
        <button type="button" role="status" className={styles.toast} onClick={() => setNotice('')}>
          {notice} ×
        </button>
      )}
    </>
  );
}
