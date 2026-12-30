import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import AccountPage from '../../../../minha-conta/page';
import ContractsPage from '../../../../minha-conta/contratos/page';
import AffiliatePage from '../../../../afiliado/page';
import LotteryPage from '../../../../loterica/page';
import { PreviewBoundary } from '../../../../../components/preview-boundary';
import { ClientAppNav } from '../../../../../components/client-app-nav';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Supervisão em leitura', referrer: 'no-referrer' as const };
export default async function Page({ params }: { params: Promise<{ area: string; id: string }> }) {
  const { area, id } = await params;
  if (
    !['conta', 'contratos', 'afiliado', 'loterica'].includes(area) ||
    !/^([a-f0-9]{8})-([a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)
  )
    notFound();
  return (
    <Suspense fallback={<p>Conferindo acesso…</p>}>
      <PreviewBoundary key={area + id} area={area} id={id}>
        {area === 'afiliado' ? (
          <AffiliatePage />
        ) : area === 'loterica' ? (
          <LotteryPage />
        ) : (
          <>
            {area === 'contratos' ? <ContractsPage /> : <AccountPage />}
            <ClientAppNav preview />
          </>
        )}
      </PreviewBoundary>
    </Suspense>
  );
}
