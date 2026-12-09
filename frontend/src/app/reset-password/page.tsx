import { AuthScreen } from '@/components/auth';

export default async function ResetPassword({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const token = (await searchParams).token;
  return <AuthScreen mode="reset" token={typeof token === 'string' ? token : undefined} />;
}
