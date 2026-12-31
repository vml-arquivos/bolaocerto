'use client';
import { AdminShortcuts } from './admin-shortcuts';
import { UniversalSearch } from './universal-search';

import { PendingView } from './pending-view';
import Link from 'next/link';
import { ViewAsBanner } from './admin-view-as';
import { usePathname, useSearchParams } from 'next/navigation';
import { ReactNode, useEffect, useState } from 'react';
import { ThemeToggle } from './theme-toggle';
import { InstallAppButton } from './pwa-register';
import { useCanOpen } from './staff-gate';
import { PushPrompt } from './push-prompt';
import { menuTarget } from '../lib/access';
import { hubOf, viewTitle } from '../lib/admin-nav';
import { NavIcon } from './admin-nav-icons';

/** Atalhos fixos no topo do menu. */
const topItems = [
  ['visao-geral', 'Resumo', 'RS'],
  ['pendencias', 'Pendências', 'PE'],
  ['relatorios', 'Relatórios', 'RL'],
] as const;

/** Grupos que abrem e fecham; só o grupo da tela atual fica aberto. Financeiro e Operação são itens únicos com abas. */
const groups = [
  {
    label: 'Jogos e vendas', icon: 'jogos',
    items: [
      ['concursos', 'Concursos', 'CO'],
      ['boloes', 'Bolões', 'BO'],
    ],
  },
  {
    label: 'Usuários', icon: 'equipe',
    items: [
      ['crm', 'Clientes (cotistas)', 'CR'],
      ['afiliados', 'Afiliados', 'AF'],
      ['contratos', 'Contratos', 'CT'],
      ['ranking', 'Ranking de vendas', 'RK'],
      ['grupos', 'Grupos', 'GR'],
      ['depoimentos', 'Depoimentos', 'DP'],
    ],
  },
  {
    label: 'Administração', icon: 'usuarios',
    items: [
      ['vitrine', 'Página inicial', 'PI'],
      ['blog', 'Blog e SEO', 'BG'],
      ['usuarios', 'Equipe e acessos', 'EQ'],
      ['documentos', 'Documentos', 'DC'],
      ['funil', 'Funil de conversão', 'FC'],
      ['conexoes', 'Integrações', 'CX'],
      ['auditoria', 'Histórico', 'HI'],
      ['paineis', 'Visualizar painéis', 'VP'],
      ['configuracoes', 'Configurações', 'CF'],
    ],
  },
] as const;

/** Itens únicos entre os grupos: cada um abre um painel com abas (ver lib/admin-nav). */
const hubItems = [
  ['financeiro', 'Gestão financeira e fiscal', 'FN'],
  ['operacao', 'Operação', 'OP'],
] as const;

type NavItem = readonly [string, string, string];
const titles: Record<string, string> = Object.fromEntries([...(topItems as readonly NavItem[]), ...(hubItems as readonly NavItem[]), ...groups.flatMap((group) => group.items as readonly NavItem[])].map(([key, label]) => [key, label]));
const COLLAPSE_KEY = 'bl-admin-sidebar-collapsed';

/** Sai da conta direto do painel (sem passar por Minha conta). */
async function logout() {
  await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => undefined);
  window.location.href = '/admin/entrar';
}

export function AdminShell({ children, testMode = false }: { children: ReactNode; testMode?: boolean }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const current = params.get('view') || 'visao-geral';
  // Telas que são abas de um mesmo item (Financeiro, Operação, Bolões) marcam o item do menu.
  const activeKey = hubOf(current)?.entry ?? current;
  // Menu: só as funções liberadas para a pessoa. Item com abas (Financeiro, Operação, Integrações) abre na primeira aba liberada.
  const canOpen = useCanOpen();
  const target = (key: string) => menuTarget(key, canOpen);
  const visibleTop = topItems.filter(([key]) => target(key));
  const visibleGroups = groups.map((group) => ({ ...group, items: group.items.filter(([key]) => target(key)) })).filter((group) => group.items.length);
  const visibleHubItems = hubItems.filter(([key]) => target(key));
  const shortcuts = Object.entries(titles).flatMap(([key,label]) => {
    const hub = hubOf(key);
    return hub ? hub.tabs.map(([view,title]) => ({
      key:view, label:view===key ? label : hub.label+' · '+title,
    })) : [{key,label}];
  }).filter(item => canOpen(item.key));
  const [site,setSite]=useState('/');
  useEffect(()=>{if(window.location.hostname==='admin.bolaolivre.com')setSite('https://bolaolivre.com/');},[]);
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [tooltip, setTooltip] = useState<{ label: string; top: number } | null>(null);

  // Em telas estreitas as tabelas viram cartões; cada célula precisa saber o nome da sua coluna.
  useEffect(() => {
    const root = document.getElementById('admin-main-content');
    if (!root) return;
    let queued = 0;
    const label = () => {
      queued = 0;
      root.querySelectorAll('table.admin-table').forEach((table) => {
        const heads = Array.from(table.querySelectorAll('thead th')).map((th) => (th.textContent ?? '').trim());
        if (!heads.length) return;
        table.querySelectorAll('tbody tr').forEach((row) => {
          Array.from(row.children).forEach((cell, index) => {
            const td = cell as HTMLElement;
            if (td.tagName !== 'TD' || (td as HTMLTableCellElement).colSpan > 1) return;
            if (!td.dataset.label && heads[index]) td.dataset.label = heads[index];
          });
        });
      });
    };
    const schedule = () => { if (!queued) queued = window.requestAnimationFrame(label); };
    label();
    const observer = new MutationObserver(schedule);
    observer.observe(root, { childList: true, subtree: true });
    return () => { observer.disconnect(); if (queued) window.cancelAnimationFrame(queued); };
  }, []);

  useEffect(() => {
    try { setCollapsed(window.localStorage.getItem(COLLAPSE_KEY) === '1'); } catch { /* localStorage indisponível */ }
  }, []);

  function toggleCollapsed() {
    setCollapsed((value) => {
      const next = !value;
      try { window.localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0'); } catch { /* localStorage indisponível */ }
      if (!next) setTooltip(null);
      return next;
    });
  }

  function showTooltip(label: string, target: HTMLElement) {
    if (!collapsed) return;
    const rect = target.getBoundingClientRect();
    setTooltip({ label, top: rect.top + rect.height / 2 });
  }
  function hideTooltip() {
    setTooltip(null);
  }

  function navLink(key: string, label: string, icon: string) {
    return (
      <Link
        key={key}
        href={`${pathname}?view=${target(key) ?? key}`}
        className={`admin-nav-link ${activeKey === key ? 'is-active' : ''}`}
        onClick={() => setOpen(false)}
        onMouseEnter={(event) => showTooltip(label, event.currentTarget)}
        onMouseLeave={hideTooltip}
        onFocus={(event) => showTooltip(label, event.currentTarget)}
        onBlur={hideTooltip}
        aria-current={activeKey === key ? 'page' : undefined}
        data-label={label} aria-label={label}
        title={collapsed ? label : undefined}
      >
        <span className="admin-nav-icon" aria-hidden="true"><NavIcon name={key} fallback={icon} /></span><span>{label}</span>
      </Link>
    );
  }

  return (
    <div className="admin-app">
      <a className="skip-link" href="#admin-main-content">Pular para o conteúdo</a>
      <aside id="bl-sidebar" className={`admin-sidebar ${open ? 'is-open' : ''} ${collapsed ? 'is-collapsed' : ''}`}>
        <div className="admin-brand">
          <span className="admin-brand-mark"><img src="/brand/bl-app-icon.png" alt="" aria-hidden="true" /></span>
          <span><strong>Bolão Livre</strong><small>Painel de gestão</small></span>
          <button type="button" className="bl-menu-close" aria-label="Fechar menu lateral" onClick={()=>setOpen(false)}><NavIcon name="fechar"/></button>
        </div>
        {testMode && <div className="admin-environment is-test-mode"><span className="admin-status-dot" /><span>Modo de teste</span></div>}
        {testMode && <p className="admin-environment-note">Não faça pagamentos de verdade.</p>}
        <nav className="admin-nav" aria-label="Menu do painel">
          {visibleTop.length > 0 && <div className="admin-nav-top">{visibleTop.map(([key, label, icon]) => navLink(key, label, icon))}</div>}
          {visibleGroups.filter((group) => group.label !== 'Administração').map((group) => (
            <details className="admin-nav-group" key={`${group.label}-${activeKey}-${collapsed}`} open={collapsed || group.items.some(([key]) => key === activeKey)}><summary className="admin-nav-label"><span className="admin-nav-icon" aria-hidden="true"><NavIcon name={group.icon}/></span><span>{group.label}</span></summary>
              {group.items.map(([key, label, icon]) => navLink(key, label, icon))}
            </details>
          ))}
          <div className="admin-nav-top">{visibleHubItems.map(([key, label, icon]) => navLink(key, label, icon))}</div>
          {visibleGroups.filter((group) => group.label === 'Administração').map((group) => (
            <details className="admin-nav-group" key={`${group.label}-${activeKey}-${collapsed}`} open={collapsed || group.items.some(([key]) => key === activeKey)}><summary className="admin-nav-label"><span className="admin-nav-icon" aria-hidden="true"><NavIcon name={group.icon}/></span><span>{group.label}</span></summary>
              {group.items.map(([key, label, icon]) => navLink(key, label, icon))}
            </details>
          ))}
        </nav>
        <button type="button" className="admin-collapse-toggle" onClick={toggleCollapsed} aria-pressed={collapsed} aria-label={collapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}>
          <span aria-hidden="true" className={`admin-collapse-icon${collapsed ? ' is-flipped' : ''}`}><NavIcon name="recolher" /></span><span>{collapsed ? 'Expandir' : 'Recolher menu'}</span>
        </button>
        <div className="admin-sidebar-footer">
          <div className="admin-install"><InstallAppButton label="Instalar como app" hideWhenInstalled className="admin-install-link" /></div>
          <div className="admin-footer-links">
            <Link href="/minha-conta" className="admin-footer-link" title="Minha conta"><NavIcon name="conta" /><span>Minha conta</span></Link>
            <Link href={site} className="admin-footer-link" title="Ver o site"><NavIcon name="site" /><span>Ver o site</span></Link>
            <button type="button" className="admin-footer-link admin-footer-logout" title="Sair" onClick={() => void logout()}><NavIcon name="sair" /><span>Sair</span></button>
          </div>
        </div>
      </aside>
      {collapsed && (
        <div
          className={`admin-sidebar-tooltip ${tooltip ? 'is-visible' : ''}`}
          style={tooltip ? { top: tooltip.top } : undefined}
          role="tooltip"
          aria-hidden={!tooltip}
        >
          {tooltip?.label}
        </div>
      )}
      {open && <button className="admin-overlay" aria-label="Fechar menu" onClick={() => setOpen(false)} />}
      <section className={`admin-content ${collapsed ? 'is-collapsed-content' : ''}`}>
        <header className="admin-topbar">
          <button type="button" className="admin-menu-toggle" onClick={() => setOpen((value) => !value)} aria-label="Abrir menu" aria-expanded={open} aria-controls="bl-sidebar"><NavIcon name="menu"/>Menu</button>
          <div className="admin-topbar-context"><strong>{viewTitle(current, titles[current] || 'Painel')}</strong></div>
          <div className="admin-topbar-actions">
            <ThemeToggle />
            <Link href={site} className="admin-topbar-link">Ver o site</Link>
            <button type="button" className="admin-topbar-logout" onClick={() => void logout()}>Sair</button>
          </div>
        </header>
        <main className="admin-main" id="admin-main-content"><ViewAsBanner /><AdminShortcuts pathname={pathname} items={shortcuts}>{canOpen('pendencias')&&<UniversalSearch key={current} full={canOpen('auditoria')} canSheet={canOpen('controle')&&['relatorios','financeiro','notas-fiscais','comissoes'].some(k=>canOpen(k))}/>}</AdminShortcuts>{current!=='pendencias'&&canOpen('pendencias')&&<PendingView compact assistant={current==='visao-geral'}/>}<PushPrompt audience="equipe" />{children}</main>
      </section>
    </div>
  );
}
