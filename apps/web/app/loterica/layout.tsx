import type { Metadata } from 'next';

// Área da lotérica parceira: fora dos buscadores.
export const metadata: Metadata = { title: 'BL Lotérica', robots: { index: false, follow: false } };

export default function LotteryLayout({ children }: { children: React.ReactNode }) { return children; }
