'use client';
import { useEffect, useState } from 'react';
import { authenticatedFetch } from '../lib/client-api';
import { ShareMenu } from './share-menu';

type Props = { poolId: string; title: string; detail: string; price: string };

/**
 * Compartilhar o bolão. Afiliado aprovado leva o link com o próprio código (vendas aparecem no painel dele);
 * cliente logado leva o link com o próprio código de indicação; sem login, o link simples do bolão.
 */
export function SharePool({ poolId, title, detail, price }: Props) {
  const [code, setCode] = useState<string | null>(null);
  const [isClient, setIsClient] = useState(false);

  useEffect(() => {
    let off = false;
    void (async () => {
      try {
        const response = await authenticatedFetch('/api/v1/afiliados/me/dashboard');
        if (response.ok) {
          const data = await response.json().catch(() => null) as { codigoAfiliado?: string; statusAprovacao?: string } | null;
          if (!off && data?.codigoAfiliado && data.statusAprovacao === 'aprovado') { setCode(data.codigoAfiliado); return; }
        }
        // Cliente comum: usa o código de indicação dele (cashback quando o BL ligar).
        const mine = await authenticatedFetch('/api/v1/usuarios/me/indicacao', { cache: 'no-store' });
        if (!mine.ok) return;
        const referral = await mine.json().catch(() => null) as { codigo?: string } | null;
        if (!off && referral?.codigo) { setCode(referral.codigo); setIsClient(true); }
      } catch { /* sem login: link simples */ }
    })();
    return () => { off = true; };
  }, []);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const link = code ? `${origin}/r/${encodeURIComponent(code)}?bolao=${encodeURIComponent(poolId)}` : `${origin}/boloes/${poolId}`;
  const text = `${title} — ${detail}. Cota de ${price}. Participe pelo Bolão Livre:`;

  return <div className="share-pool">
    <ShareMenu small={false} label="Compartilhar este bolão" className="share-pool-button" title={title} text={text} url={link} />
    <small className="muted share-pool-note">{code && isClient
      ? <>Este link leva o seu código de indicação. Quem entrar por ele fica na sua lista de amigos em Minha conta.</>
      : code
        ? <>Este link leva o seu código de afiliado (<strong>{code}</strong>). As cotas vendidas por ele aparecem no seu painel.</>
        : 'Link simples do bolão. Faça login para compartilhar com o seu link de indicação.'}</small>
  </div>;
}
