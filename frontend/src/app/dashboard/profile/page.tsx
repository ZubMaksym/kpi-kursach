import { Profile } from '@/components/profile';

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ calendar?: string | string[] }> }) {
  const { calendar } = await searchParams;
  return <Profile calendar={calendar === 'connected' || calendar === 'error' ? calendar : undefined} />;
}
