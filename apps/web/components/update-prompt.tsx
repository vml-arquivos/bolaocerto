'use client';
import { useEffect, useState } from 'react';

import { reminderMs, updateDelay } from '../lib/update-choice';
export function UpdatePrompt({ app, activate }: { app: string; activate: () => void }) {
  const key = 'bl-update-later-' + app;
  const cancelKey = 'bl-update-cancel-' + app;
  const [visible, show] = useState(false);
  const [notice, setNotice] = useState('');
  const [until, defer] = useState(0);
  const [cancelled, close] = useState(false);

  useEffect(() => {
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      let end = until,
        hidden = cancelled;
      try {
        hidden = hidden || sessionStorage.getItem(cancelKey) === '1';
      } catch {}
      try {
        end = Math.max(end, Number(localStorage.getItem(key)) || 0);
      } catch {}
      const delay = updateDelay(hidden, end, Date.now());
      show(delay === 0);
      if (delay) timer = window.setTimeout(check, delay);
    };
    const sync = (event: StorageEvent) => {
      if (event.key === key) check();
    };
    check();
    window.addEventListener('storage', sync);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('storage', sync);
      document.removeEventListener('visibilitychange', check);
    };
  }, [key, cancelKey, cancelled, until]);
  function later() {
    const end = Date.now() + reminderMs;
    try {
      localStorage.setItem(key, String(end));
    } catch {}
    show(false);
    defer(end);
  }
  function cancel() {
    try {
      sessionStorage.setItem(cancelKey, '1');
    } catch {}
    show(false);
    close(true);
  }
  if (!visible) return null;
  return (
    <section className="pwa-update" aria-label="Atualização do aplicativo">
      <strong>Nova versão disponível</strong>
      <span>Conclua compras e edições antes de atualizar. Cancelar fecha o aviso nesta sessão.</span>
      <button
        type="button"
        className="button button-secondary"
        onClick={() => {
          if (
            !window.confirm(
              'Atualizar e recarregar o aplicativo agora? Conclua operações em andamento antes de continuar.',
            )
          )
            return;
          try {
            activate();
          } catch {
            setNotice('Não foi possível atualizar agora. Tente novamente.');
          }
        }}
      >
        Atualizar aplicativo
      </button>
      <button type="button" className="button button-ghost" onClick={later}>
        Lembrar depois (24 h)
      </button>
      <button type="button" className="button button-ghost" onClick={cancel}>
        Cancelar
      </button>
      {notice && <span role="alert">{notice}</span>}
    </section>
  );
}
