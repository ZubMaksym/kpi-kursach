import { AuthScreen } from '@/components/auth';
import { extractRoomCode, roomPath } from '@/lib/presentation';

export default async function Home({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const next = (await searchParams).next;
  const code = typeof next === 'string' && next.startsWith('/rooms/') ? extractRoomCode(next) : null;
  return <AuthScreen mode="login" returnTo={code ? roomPath(code) : undefined} />;
}
