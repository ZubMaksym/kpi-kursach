import { VerifyEmail } from '@/components/verify-email';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Підтвердження пошти', referrer: 'no-referrer' };

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  return <VerifyEmail token={typeof token === 'string' ? token : undefined} />;
}
