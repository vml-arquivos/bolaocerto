'use client';
import Link from 'next/link';
import { NavIcon } from './admin-nav-icons';
import { usePathname } from 'next/navigation';
const links = [ ['/aplicativo', 'Bolões', 'boloes'], ['/minha-conta', 'Minhas cotas', 'cotas'], ['/resultados', 'Resultados', 'registrados'], ['/aplicativo/mais', 'Mais', 'mais'] ];
export function ClientAppNav({preview=false}:{preview?:boolean}) {
  const current = usePathname();
  const pathname = preview ? '/minha-conta' : current;
  // Sem barra de baixo no painel/afiliado e nas telas de entrada (login, cadastro, recuperação de senha).
  if (/^\/(admin|afiliado|operacao|loterica|login|cadastro|esqueci-senha|redefinir-senha)(\/|$)/.test(pathname)) return null;
  return <nav className="client-app-nav" aria-label="Navegação do aplicativo">{links.map(([href, title, icon]) => <Link key={href} href={href!} aria-current={pathname === href || (href === '/aplicativo' && pathname.startsWith('/boloes')) ? 'page' : undefined}><span aria-hidden="true"><NavIcon name={icon!}/></span><span>{title}</span></Link>)}</nav>;
}
