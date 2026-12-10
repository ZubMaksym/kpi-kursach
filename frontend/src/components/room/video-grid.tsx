'use client';

import { Hand, Maximize, MicOff, Minimize, MonitorUp } from 'lucide-react';
import { type Track } from 'livekit-client';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Avatar } from '@/components/ui';
import { type Participant } from '@/lib/api';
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

function RaisedHand() {
  return <span className="tile-hand" title="Руку піднято"><Hand size={17} /><span className="sr-only">Руку піднято</span></span>;
}

function PresenterCamera({ member, profile }: { member: MediaMember; profile?: Participant }) {
  const name = profile?.name ?? member.name;
  return <div className="screen-camera" aria-label={`Доповідач · ${name}`}>
    {member.camera ? <TrackVideo track={member.camera} mirrored={member.local} />
      : <Avatar name={name} url={profile?.avatarUrl} />}
  </div>;
}

function ScreenTile({ member, screen, profile }: { member: MediaMember; screen: Track; profile?: Participant }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const tile = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [modal, setModal] = useState(false);
  const name = profile?.name ?? member.name;
  const expanded = fullscreen || modal;

  useEffect(() => {
    function onFullscreenChange() {
      setFullscreen(document.fullscreenElement === tile.current);
    }
    function exitOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !tile.current || document.fullscreenElement !== tile.current) return;
      event.preventDefault();
      void document.exitFullscreen().catch(() => {});
    }
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('keydown', exitOnEscape, true);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('keydown', exitOnEscape, true);
    };
  }, []);

  function closeModal() {
    const shell = dialog.current;
    if (!shell) return;
    shell.close();
    shell.show();
    setModal(false);
    toggle.current?.focus({ preventScroll: true });
  }

  async function expand() {
    const target = tile.current;
    if (!target) return;
    if (modal) return closeModal();
    if (document.fullscreenElement === target) {
      await document.exitFullscreen().catch(() => {});
      return;
    }
    if (document.fullscreenEnabled && target.requestFullscreen) {
      try {
        await target.requestFullscreen();
        return;
      } catch {
        // Embedded pages and some browsers may disallow native fullscreen.
      }
    }
    const shell = dialog.current;
    if (!shell?.isConnected || shell.matches(':modal')) return;
    // Promote the existing surface so both playing video elements stay attached.
    shell.close();
    shell.showModal();
    setModal(true);
    toggle.current?.focus({ preventScroll: true });
  }

  const title = expanded ? 'Вийти з повноекранного режиму' : 'Повноекранний режим';
  return <dialog open ref={dialog} className="screen-stage" role={modal ? 'dialog' : 'presentation'}
    aria-label={modal ? 'Повноекранний перегляд' : undefined} onCancel={event => {
      event.preventDefault();
      if (modal) closeModal();
    }}>
    <div ref={tile} className={`tile tile-screen${member.speaking ? ' tile-speaker' : ''}`}
      data-own-display={member.local && screen.mediaStreamTrack.getSettings().displaySurface !== 'browser' || undefined}>
      <TrackVideo track={screen} mirrored={false} />
      <PresenterCamera member={member} profile={profile} />
      <div className="tile-label"><MonitorUp size={16} /><span><span className="share-caption-prefix">Демонстрація екрана · </span>{name}</span></div>
      {profile?.handRaised && <RaisedHand />}
      <button ref={toggle} type="button" className="icon-button screen-expand" aria-label={title} title={title}
        aria-pressed={expanded} onClick={() => void expand()}>
        {expanded ? <Minimize size={20} /> : <Maximize size={20} />}
      </button>
    </div>
  </dialog>;
}

export function VideoGrid({ members, participants }: { members: MediaMember[]; participants: Participant[] }) {
  const profiles = new Map(participants.map(participant => [participant.id, participant]));
  const cameras = members.filter(member => !member.screen);
  const columns = cameras.length < 2 ? 1 : cameras.length <= 4 ? 2 : cameras.length <= 9 ? 3 : 4;
  return <div className="tile-grid" data-cameras={cameras.length} style={{ '--video-columns': columns } as CSSProperties} aria-label="Відеопотоки конференції">
    {members.map(member => member.screen &&
      <ScreenTile key={member.id} member={member} screen={member.screen} profile={profiles.get(member.id)} />)}
    {cameras.map(member => {
      const profile = profiles.get(member.id);
      const name = profile?.name ?? member.name;
      return <div className={`tile${member.speaking ? ' tile-speaker' : ''}`} data-camera={member.camera ? 'on' : 'off'} key={member.id}>
        {member.camera ? <TrackVideo track={member.camera} mirrored={member.local} />
          : <Avatar name={name} url={profile?.avatarUrl} size="tile" />}
        <div className="tile-label">
          {!member.mic && <><MicOff size={15} /><span className="sr-only">Мікрофон вимкнено</span></>}
          <span>{name}{member.local ? ' (Ви)' : ''}</span>
          {member.speaking && <span className="sr-only">Говорить</span>}
        </div>
        {profile?.handRaised && <RaisedHand />}
      </div>;
    })}
  </div>;
}
