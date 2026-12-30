'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { delayChoices, readDelay } from '../lib/notice-delay';
import css from './notice-delay.module.css';

type Props = { owner?: string; group: string; marker: string; children: ReactNode; urgent?: boolean };

export function NoticeDelay({ owner, group, marker, children, urgent = false }: Props) {
  const key = owner ? 'bl:reminder:1:' + group + ':' + owner : '';
  const [entry, setEntry] = useState({ key: '', marker: '', until: 0 });
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  const until = entry.key === key && entry.marker === marker ? entry.until : 0;

  useEffect(() => {
    setOpen(false);
    if (!key) return;
    const sync = () => {
      try {
        const raw = localStorage.getItem(key);
        const next = readDelay(raw, marker, Date.now());
        setEntry({ key, marker, until: next });
        if (raw && !next) localStorage.removeItem(key);
      } catch { /* Use in-memory state when storage is blocked. */ }
    };
    const storage = (event: StorageEvent) => { if (event.key === key || !event.key) sync(); };
    sync();
    window.addEventListener('storage', storage);
    return () => window.removeEventListener('storage', storage);
  }, [key, marker]);

  useEffect(() => {
    if (!until) return;
    const check = () => {
      if (Date.now() >= until) setEntry(current => current.until === until ? { ...current, until: 0 } : current);
    };
    const timer = window.setTimeout(check, Math.max(0, until - Date.now()));
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
    };
  }, [until]);

  function change(minutes: number) {
    const next = minutes ? Date.now() + minutes * 60000 : 0;
    setEntry({ key, marker, until: next });
    setOpen(false);
    try {
      if (key && next) localStorage.setItem(key, JSON.stringify({ marker, until: next }));
      else if (key) localStorage.removeItem(key);
    } catch { /* The timer still works for this page. */ }
    requestAnimationFrame(() => (next ? undo : toggle).current?.focus({ preventScroll: true }));
  }

  if (until) return <div className={css.paused} data-urgent={urgent}>
    <span role="status">{urgent ? 'Pendências urgentes' : 'Pendências'} · lembrar às {new Date(until).toLocaleTimeString('pt-BR', {hour:'2-digit',minute:'2-digit'})}</span>
    <button type="button" ref={undo} onClick={() => change(0)}>Mostrar agora</button>
  </div>;

  return <div className={css.wrap} onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); toggle.current?.focus(); }
  }}>
    {children}
    <button ref={toggle} className={css.toggle} type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg>
      {open ? 'Cancelar' : 'Ver depois'}
    </button>
    {open && <div className={css.choices} role="group" aria-label="Lembrar mais tarde">
      <strong>Lembrar neste dispositivo em</strong>
      {delayChoices.map(([minutes, label]) => <button type="button" key={minutes} onClick={() => change(minutes)}>{label}</button>)}
      <small>Os prazos continuam valendo.</small>
    </div>}
  </div>;
}
