'use client';
import Link from 'next/link';
import { useState, useEffect } from 'react';
import { missingProfile } from '../lib/profile-tasks';
import css from './monitor.module.css';

export function ClientReminder() {
  const [items, setItems] = useState<string[]>([]);
  useEffect(() => {
    let seq = 0;
    async function check() {
      const n = ++seq;
      setItems([]);
      if (document.visibilityState === 'hidden') return;
      const read = async (path: string) => {
        try {
          const r = await fetch('/api/v1/' + path, { credentials: 'include', cache: 'no-store' });
          return r.ok ? await r.json() : null;
        } catch {
          return null;
        }
      };
      const me = await read('auth/me');
      if (me?.papel !== 'cotista' || seq !== n) return;
      const [profile, address] = await Promise.all([read('usuarios/me/perfil'), read('usuarios/me/endereco')]);
      if (seq === n) setItems(missingProfile(profile, address));
    }
    void check();
    document.addEventListener('visibilitychange', check);
    return () => {
      seq++;
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  if (!items.length) return null;
  return (
    <Link className={css.callout} href="/minha-conta?aba=conta&abrir=dados">
      <span aria-hidden="true">!</span>
      <div>
        <strong>Complete seu cadastro</strong>
        <small>{items.join(' · ')}</small>
      </div>
      <b>Ver pendências ›</b>
    </Link>
  );
}
