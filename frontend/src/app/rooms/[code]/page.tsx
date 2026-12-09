import { RoomEntry } from '@/components/room/entry';

export default async function RoomPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <RoomEntry key={code} code={code} />;
}
