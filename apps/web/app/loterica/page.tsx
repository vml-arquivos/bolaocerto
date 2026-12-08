import { Suspense } from 'react';
import { LotteryArea } from '../../components/lottery-area';

export default function LotteryPage() {
  return <Suspense fallback={<div className="lot-blocked">Abrindo a área da lotérica…</div>}><LotteryArea /></Suspense>;
}
