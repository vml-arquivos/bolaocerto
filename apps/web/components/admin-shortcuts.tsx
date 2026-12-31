'use client';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useStaffId } from './staff-gate';
import { findShortcuts, pinnedViews, type Shortcut } from '../lib/shortcuts';
import css from './admin-shortcuts.module.css';

export function AdminShortcuts(props: {items:Shortcut[]; pathname:string; children:ReactNode}) {
  const staff = useStaffId();
  return <Toolbar key={staff} staff={staff} {...props}/>;
}

function Toolbar({items,pathname,children,staff}: {
  items:Shortcut[]; pathname:string; children:ReactNode; staff?:string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query,setQuery] = useState('');
  const [stored,setStored] = useState<unknown>([]);
  const [temporary,setTemporary] = useState(false);
  const storageKey = staff ? 'bl:atalhos:v1:'+staff : '';
  useEffect(() => {
    if (!storageKey) return;
    function sync() {
      try { setStored(JSON.parse(localStorage.getItem(storageKey) ?? '[]')); }
      catch { setTemporary(true); }
    }
    sync();
    const listen = (e:StorageEvent) => { if (!e.key || e.key === storageKey) sync(); };
    window.addEventListener('storage',listen);
    return () => window.removeEventListener('storage',listen);
  },[storageKey]);
  const pins = pinnedViews(items,stored);
  const results = findShortcuts(items,query);
  function toggle(key:string) {
    const keys = pins.map(item => item.key);
    if (keys.length >= 3 && !keys.includes(key)) return;
    const next = keys.includes(key) ? keys.filter(k => k !== key) : [...keys,key];
    setStored(next);
    try {
      if (storageKey) localStorage.setItem(storageKey,JSON.stringify(next));
      setTemporary(!storageKey);
    } catch { setTemporary(true); }
  }
  const href = (item:Shortcut) => pathname+'?view='+item.key;
  const close = () => dialog.current?.close();
  return <div className={css.wrapper}>
    <div className={css.row}>
      <button type="button" aria-haspopup="dialog" className={css.trigger} onClick={()=>{
        dialog.current?.showModal();
        input.current?.focus();
      }}>Atalhos <span aria-hidden="true">↗</span></button>
      {children}
    </div>
    {pins.length > 0 && <nav aria-label="Favoritos" className={css.pins}>
      {pins.map(item => <Link key={item.key} prefetch={false} href={href(item)}>{item.label}</Link>)}
    </nav>}
    <dialog ref={dialog} aria-labelledby="shortcuts-title" className={css.dialog}
      onClose={()=>{setQuery('');list.current?.scrollTo(0,0);}}>
      <div className={css.body}>
        <div className={css.heading}><strong id="shortcuts-title">Ir para</strong>
          <button type="button" onClick={close}>Fechar</button></div>
        <input type="search" ref={input} value={query} autoComplete="off"
          aria-label="Filtrar telas" placeholder="Buscar uma tela ou aba" maxLength={80}
          onChange={e=>{setQuery(e.target.value); list.current?.scrollTo(0,0);}} />
        <small role="status">{temporary ? 'Favoritos temporários. Não foi possível salvar neste aparelho.' :
          pins.length===3 ? '3 de 3 favoritos. Remova um para adicionar outro.' : '★ Favoritos neste aparelho · '+pins.length+' de 3'}</small>
        <div ref={list} className={css.list}>
          {results.length===0 && <p role="status">Nenhuma tela encontrada.</p>}
          {results.map(item=>{
            const pinned = pins.some(p=>p.key===item.key);
            return <div key={item.key} className={css.entry}>
              <Link prefetch={false} href={href(item)} onClick={close}>{item.label}</Link>
              <button type="button" aria-label={'Favorito · '+item.label} aria-pressed={pinned}
                disabled={!pinned && pins.length===3} onClick={()=>toggle(item.key)}>
                <span aria-hidden="true">{pinned?'★':'☆'}</span>
              </button>
            </div>;
          })}
        </div>
      </div>
    </dialog>
  </div>;
}
