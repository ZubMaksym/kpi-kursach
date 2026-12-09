'use client';

import { MicOff, MonitorUp } from 'lucide-react';
import { type Track } from 'livekit-client';
import { useEffect, useRef, type CSSProperties } from 'react';
import { Avatar } from '@/components/ui';
import { type MediaMember } from './use-livekit';

function TrackVideo({ track, mirrored }: { track: Track; mirrored: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    track.attach(video);
    return () => { track.detach(video); };
  }, [track]);
  return <video ref={ref} className={mirrored ? 'mirrored' : undefined} muted autoPlay playsInline />;
}

export function TrackAudio({ track }: { track: Track }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    track.attach(audio);
    return () => { track.detach(audio); };
  }, [track]);
  return <audio ref={ref} autoPlay />;
}

export function VideoGrid({ members }: { members: MediaMember[] }) {
  const cameras = members.filter(member => !member.screen);
  const columns = cameras.length < 2 ? 1 : cameras.length <= 4 ? 2 : cameras.length <= 9 ? 3 : 4;
  return <div className="tile-grid" data-cameras={cameras.length} style={{ '--video-columns': columns } as CSSProperties} aria-label="Відеопотоки конференції">
    {members.map(member => member.screen && <div className={`tile tile-screen${member.speaking ? ' tile-speaker' : ''}`} key={`screen-${member.id}`}>
      <TrackVideo track={member.screen} mirrored={false} />
      <div className="tile-label"><MonitorUp size={16} /><span>Демонстрація екрана · {member.name}</span></div>
    </div>)}
    {cameras.map(member => <div className={`tile${member.speaking ? ' tile-speaker' : ''}`} data-camera={member.camera ? 'on' : 'off'} key={member.id}>
      {member.camera ? <TrackVideo track={member.camera} mirrored={member.local} /> : <Avatar name={member.name} size="tile" />}
      <div className="tile-label">
        {!member.mic && <><MicOff size={15} /><span className="sr-only">Мікрофон вимкнено</span></>}
        <span>{member.name}{member.local ? ' (Ви)' : ''}</span>
        {member.speaking && <span className="sr-only">Говорить</span>}
      </div>
    </div>)}
  </div>;
}
