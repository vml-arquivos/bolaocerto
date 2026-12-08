import type { Metadata } from 'next';
import { AuthShell } from '../../../components/auth-shell';

export const metadata: Metadata = { title: 'Entrar como lotérica' };
export default function LotteryLoginPage() {
  return <AuthShell mode="login" audience="loterica" />;
}
