import { AuthScreen } from '@/components/auth';
import { extractRoomCode, roomPath } from '@/lib/presentation';

export default async function Register({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const next = (await searchParams).next;
  const code = typeof next === 'string' && next.startsWith('/rooms/') ? extractRoomCode(next) : null;
  return <AuthScreen mode="register" returnTo={code ? roomPath(code) : undefined} />;
}
