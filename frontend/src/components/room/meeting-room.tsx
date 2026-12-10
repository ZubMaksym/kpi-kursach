'use client';

import {
  Camera, CameraOff, Circle, DoorOpen, Download, Hand, Link2, LockKeyhole, MessageSquare,
  Mic, MicOff, MonitorUp, Settings2, Square, UsersRound,
} from 'lucide-react';
import { ConnectionState } from 'livekit-client';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type Ref } from 'react';
import { errorMessage, type Admission, type MediaSource } from '@/lib/api';
import { canModerateParticipant, displayDuration } from '@/lib/presentation';
import { InvitationDialog } from '@/components/meeting-forms';
import { Modal } from '@/components/forms';
import { Loading, Notice, SkipLink } from '@/components/ui';
import { RoomChat } from './chat';
import { DeviceFields, useDevices, type MediaPreferences } from './devices';
import { ModeratorPanel } from './moderation';
import { useLiveKit } from './use-livekit';
import { useRecording } from './use-recording';
import { useSignal } from './use-signal';
import { TrackAudio, VideoGrid } from './video-grid';

type Panel = 'settings' | 'participants' | 'leave' | 'invite' | 'record';
const mediaLabel = { mic: 'мікрофон', camera: 'камеру' } as const;
const mediaSources = ['mic', 'camera'] as const;

function Control({ text, label, children, onClick, pressed, inactive, disabled, buttonRef }: {
  text: string;
  label?: string;
  children: ReactNode;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  pressed?: boolean;
  inactive?: boolean;
  disabled?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return <button ref={buttonRef} type="button" className={`room-control${inactive ? ' control-muted' : ''}`} aria-label={text}
    title={text} aria-pressed={pressed} onClick={onClick} disabled={disabled}>
    {children}{label && <span className="control-label">{label}</span>}
  </button>;
}

function Duration() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return <time dateTime={`PT${seconds}S`} aria-label={`Тривалість з’єднання ${displayDuration(seconds)}`}>{displayDuration(seconds)}</time>;
}

export function MeetingRoom({ admission, preferences, owner, onExit }: {
  admission: Admission;
  preferences: MediaPreferences;
  owner?: string;
  onExit: (reason: string) => void;
}) {
  const { room, participant } = admission;
  const host = participant.isHost;
  const [panel, setPanel] = useState<Panel | null>(null);
  const [panelTrigger, setPanelTrigger] = useState<HTMLButtonElement>();
  const [chatOpen, setChatOpen] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 701px)').matches);
  const [unmuteRequest, setUnmuteRequest] = useState(false);
  const [mediaStatus, setMediaStatus] = useState('');
  const [pendingRequest, setPendingRequest] = useState<MediaSource | null>(null);
  const [handPending, setHandPending] = useState(false);
  const [error, setError] = useState('');
  const [ending, setEnding] = useState(false);
  const initialized = useRef(false);
  const exited = useRef(false);
  const participantsButton = useRef<HTMLButtonElement>(null);
  const live = useLiveKit(admission, preferences, exit);
  const connected = live.mediaConnection === ConnectionState.Connected;
  const signal = useSignal(admission, {
    onExit: exit,
    onMute(source) {
      if (source === 'mic') setUnmuteRequest(false);
      live.forceMute(source);
      setMediaStatus(`Модератор вимкнув ${mediaLabel[source]}. Ви можете надіслати запит на ввімкнення.`);
    },
    onMediaPermission(source, allow) {
      setMediaStatus(allow ? `Модератор дозволив увімкнути ${mediaLabel[source]}.`
        : `Модератор відхилив запит на ${mediaLabel[source]}.`);
    },
    onSelfChanged(next, previous, resync) {
      const statuses: string[] = [];
      for (const source of mediaSources) {
        if (next[`${source}Locked`] && (resync || !previous?.[`${source}Locked`])) live.forceMute(source);
        const resolved = previous?.[`${source}Requested`] && !next[`${source}Requested`];
        if ((resolved || resync) && previous?.[`${source}Locked`] && !next[`${source}Locked`]) {
          statuses.push(`Модератор дозволив увімкнути ${mediaLabel[source]}.`);
        } else if (resolved) {
          statuses.push(resync ? `Запит на ${mediaLabel[source]} більше не очікує відповіді.`
            : `Модератор відхилив запит на ${mediaLabel[source]}.`);
        }
      }
      if (statuses.length) setMediaStatus(statuses.join(' '));
    },
    onUnmuteRequest() {
      setPanel(null);
      setUnmuteRequest(true);
    },
    onConnectionLost() {
      local.stop('Запис зупинено через втрату зв’язку з кімнатою.', { sourceGone: true });
    },
    onRecordingHidden() {
      local.stop('Запис зупинено, оскільки індикатор запису зник.', { confirmedOnly: true });
    },
  });
  const local = useRecording({
    owner: host ? owner : undefined, title: room.title, roomRef: live.roomRef, ready: signal.ready,
    connected, send: signal.send, hasIndicator: signal.hasRecordingIndicator,
  });
  const deviceList = useDevices();
  const { setEnabled, mic, camera } = live;
  const { getSelf, ready, send, version } = signal;
  const self = signal.participants.find(member => member.id === participant.id) ?? participant;
  const canManage = host || Boolean(self.isModerator);
  const controlsDisabled = !connected || !ready || Boolean(live.pending);
  const awaitingMedia = mediaSources.filter(source => self[`${source}Requested`]).map(source => mediaLabel[source]);
  const requestsToReview = signal.participants.filter(member => canModerateParticipant(self, member))
    .reduce((total, member) => total + Number(Boolean(member.micRequested)) + Number(Boolean(member.cameraRequested)), 0);

  function exit(reason: string) {
    if (exited.current) return;
    exited.current = true;
    onExit(reason);
  }

  useEffect(() => {
    if (!ready || !connected || initialized.current) return;
    initialized.current = true;
    async function startSelectedMedia() {
      for (const source of mediaSources) {
        const current = getSelf();
        if (current && !current[`${source}Locked`] && preferences[source]) await setEnabled(source, true);
      }
    }
    void startSelectedMedia();
  }, [connected, getSelf, setEnabled, preferences, ready]);

  useEffect(() => {
    if (!ready || !connected || !getSelf()) return;
    let active = true;
    void send('media:state', { mic: mic && !self.micLocked, camera: camera && !self.cameraLocked }).catch(problem => {
      if (active) setError(errorMessage(problem));
    });
    return () => { active = false; };
  }, [connected, camera, getSelf, mic, ready, self.cameraLocked, self.micLocked, send, version]);

  function leave() {
    local.stop();
    exit('Ви покинули зустріч');
  }

  async function end() {
    setEnding(true);
    setError('');
    try {
      await signal.send('moderation:end', {});
      exit('Зустріч завершено для всіх');
    } catch (problem) {
      if (!exited.current) {
        setError(errorMessage(problem));
        setEnding(false);
      }
    }
  }

  async function toggleMedia(source: MediaSource) {
    const current = getSelf();
    if (!current || controlsDisabled) return;
    setMediaStatus('');
    setError('');
    if (source === 'mic') setUnmuteRequest(false);
    if (!current[`${source}Locked`]) {
      await setEnabled(source, !live[source]);
      return;
    }
    if (current[`${source}Requested`] || pendingRequest) return;
    setPendingRequest(source);
    try {
      await send('media:request-enable', { source });
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setPendingRequest(null);
    }
  }

  async function toggleHand() {
    const current = getSelf();
    if (!current || handPending) return;
    setError('');
    setHandPending(true);
    try {
      await send('hand:set', { raised: !current.handRaised });
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setHandPending(false);
    }
  }

  function toggleChat() { setChatOpen(open => !open); }

  function openPanel(name: Panel, trigger: HTMLButtonElement) {
    setPanelTrigger(trigger);
    setPanel(name);
  }

  const localShare = live.members.find(member => member.local && member.screen);
  return <main id="main" tabIndex={-1} className="room-shell">
    <header className="room-header">
      <SkipLink />
      <div className="room-heading">
        <h1>{room.title}</h1>
        <span className="room-code">{room.code}</span>
        {!host && self.isModerator && <span className="room-status" role="status">Модератор</span>}
      </div>
      <div className="room-meta">
        <span className="room-connection"><span className={`live-dot${connected && signal.ready ? '' : ' live-dot-off'}`} aria-hidden="true" />
          <span>{connected && signal.ready ? 'Наживо' : 'Підключення'}</span>
        </span>
        {signal.recording &&
        <span className="recording-badge" role="status"><Circle size={11} fill="currentColor" /> Триває запис</span>}
        {!signal.ready && signal.version > 0 && <span className="room-status" role="status">Статус запису уточнюється</span>}
        {connected && <Duration />}
      </div>
    </header>

    <div className={`room-workspace${chatOpen ? ' with-chat' : ''}`}>
      <div className="room-main">
        {signal.error && <p className="room-status" role="status">{signal.error}</p>}
        {!connected && live.mediaConnection !== ConnectionState.Connecting && <p className="room-status" role="status">Відновлюємо відеозв’язок…</p>}
        {connected && !live.mic && !live.camera && !live.sharing && <p className="view-mode" role="status">Режим перегляду</p>}
        {localShare && <p className="room-status" role="status" data-local-share>
          <span>{localShare.screenAudio ? 'Звук трансляції увімкнено' : 'Демонстрація без звуку'}</span>
          {!localShare.screenAudio && ' · Щоб додати звук, почніть демонстрацію ще раз і увімкніть передачу звуку у вікні вибору джерела.'}
        </p>}
        <Notice>{live.error || error || local.error}</Notice>
        {mediaStatus && <p className="room-status" role="status">{mediaStatus}</p>}
        {awaitingMedia.length > 0 && <p className="room-status" role="status">Очікуємо дозволу на {awaitingMedia.join(' та ')}.</p>}
        {canManage && <div className={requestsToReview > 0 ? 'room-requests' : 'sr-only'}>
          <span role="status">{requestsToReview > 0 ? `Запити на мікрофон і камеру · ${requestsToReview}` : ''}</span>
          {requestsToReview > 0 && <button className="button button-small" aria-haspopup="dialog"
            onClick={event => openPanel('participants', event.currentTarget)}>Розглянути запити</button>}
        </div>}
        {local.status && <Notice success>{local.status}</Notice>}
        {local.latest && <button className="button button-small room-download" onClick={local.downloadLatest}>
          <Download size={16} /> Завантажити останній запис
        </button>}
        {!live.audioAvailable && <button className="button button-outline room-download" onClick={() => void live.startAudio()}>
          Увімкнути звук конференції
        </button>}
        {live.members.length ? <VideoGrid members={live.members} participants={signal.participants.length ? signal.participants : [self]} />
          : <Loading label="Підключаємо відеозв’язок…" />}
        {live.audio.map(track => <TrackAudio key={track.sid ?? track.mediaStreamTrack.id} track={track} />)}
      </div>
      <div className="chat-surface" hidden={!chatOpen}>
        <RoomChat admission={admission} ready={signal.ready} messages={signal.messages} rememberMessage={signal.rememberMessage}
          send={signal.send} onClose={toggleChat} />
      </div>
    </div>

    <footer className="room-controls" aria-label="Керування конференцією">
      <div className="room-controls-media">
      {mediaSources.map(source => {
        const locked = self[`${source}Locked`];
        const requested = self[`${source}Requested`];
        const sending = pendingRequest === source;
        const enabled = live[source] && !locked;
        const label = source === 'mic' ? 'Мікрофон' : 'Камера';
        const Icon = source === 'mic' ? (enabled ? Mic : MicOff) : (enabled ? Camera : CameraOff);
        const action = requested ? 'Запит на' : locked ? 'Запросити дозвіл на' : enabled ? 'Вимкнути' : 'Увімкнути';
        return <Control key={source} label={label}
          text={sending && !requested ? `Надсилаємо запит на ${mediaLabel[source]}` : `${action} ${mediaLabel[source]}${requested ? ' надіслано' : ''}`}
          pressed={locked ? undefined : enabled} inactive={!enabled}
          disabled={controlsDisabled || requested || Boolean(pendingRequest)} onClick={() => void toggleMedia(source)}>
          <span className="media-control-icon" aria-hidden="true">
            <Icon size={20} />
            {locked && <span className="media-control-lock"><LockKeyhole size={11} /></span>}
          </span>
        </Control>;
      })}
      <Control label="Екран" text={live.sharing ? 'Зупинити демонстрацію екрана' : 'Демонструвати екран'} pressed={live.sharing}
        disabled={controlsDisabled} onClick={() => void live.setEnabled('screen', !live.sharing)}><MonitorUp size={20} /></Control>
      <Control label="Рука" text={self.handRaised ? 'Опустити руку' : 'Підняти руку'} pressed={self.handRaised}
        disabled={!ready || handPending} onClick={() => void toggleHand()}><Hand size={20} /></Control>
      <Control text="Налаштування пристроїв" onClick={event => { void deviceList.refresh(); openPanel('settings', event.currentTarget); }}><Settings2 size={20} /></Control>
      </div>
      <div className="room-controls-social">
      <Control label="Чат" text={chatOpen ? 'Сховати чат кімнати' : 'Відкрити чат кімнати'} pressed={chatOpen} onClick={toggleChat}><MessageSquare size={20} /></Control>
      <Control buttonRef={participantsButton} label="Учасники" text={canManage ? 'Панель керування учасниками' : 'Учасники зустрічі'}
        onClick={event => openPanel('participants', event.currentTarget)}><UsersRound size={20} /></Control>
      {host && <Control text="Запросити учасників" onClick={event => openPanel('invite', event.currentTarget)}><Link2 size={20} /></Control>}
      {host && owner && <Control text={local.state === 'recording' ? 'Зупинити запис' : 'Розпочати запис'}
        pressed={local.state === 'recording'} disabled={local.state === 'starting' || local.state === 'saving' || !connected || !signal.ready}
        onClick={event => local.state === 'recording' ? local.stop() : openPanel('record', event.currentTarget)}>
        {local.state === 'recording' ? <Square size={19} fill="currentColor" /> : <Circle size={19} />}
      </Control>}
      </div>
      <button className="button button-danger room-leave" aria-label="Покинути зустріч" onClick={event => host ? openPanel('leave', event.currentTarget) : leave()}>
        <DoorOpen size={19} /><span className="leave-full">Покинути зустріч</span><span className="leave-short" aria-hidden="true">Вийти</span>
      </button>
    </footer>

    {panel === 'settings' && <Modal title="Налаштування пристроїв" returnFocus={panelTrigger} onClose={() => setPanel(null)}>
      <div className="form">
        <DeviceFields devices={deviceList.devices} values={live.devices} onChange={(kind, value) => void live.changeDevice(kind, value)} disabled={controlsDisabled} />
        <Notice>{live.error}</Notice>
      </div>
    </Modal>}
    {panel === 'participants' && <ModeratorPanel participants={signal.participants} self={self}
      locked={signal.locked} ready={signal.ready} send={signal.send} returnFocus={panelTrigger} onClose={() => {
        setPanel(null);
        if (!panelTrigger?.isConnected) requestAnimationFrame(() => participantsButton.current?.focus());
      }} />}
    {panel === 'invite' && host && <InvitationDialog room={room} expectedUserId={owner ?? null} returnFocus={panelTrigger} onClose={() => setPanel(null)} />}
    {panel === 'leave' && <Modal title="Покинути зустріч?" returnFocus={panelTrigger} onClose={() => { if (!ending) setPanel(null); }}>
      <div className="form">
        <Notice>{error}</Notice>
        <div className="actions">
          <button className="button" disabled={ending} onClick={leave}>Покинути зустріч</button>
          <button className="button button-danger" disabled={ending || !signal.ready} onClick={() => void end()}>
            {ending ? 'Завершуємо…' : 'Завершити для всіх'}
          </button>
        </div>
      </div>
    </Modal>}
    {panel === 'record' && <Modal title="Розпочати запис конференції?" returnFocus={panelTrigger} onClose={() => setPanel(null)}>
      <div className="form">
        <p className="muted">Учасники бачитимуть індикатор запису. Відео зі звуком збережеться у вашому браузері.</p>
        <div className="actions actions-end">
          <button className="button" onClick={() => setPanel(null)}>Скасувати</button>
          <button className="button button-primary" onClick={() => { setPanel(null); void local.start(); }}>Розпочати запис</button>
        </div>
      </div>
    </Modal>}
    {unmuteRequest && <Modal title="Увімкнути мікрофон?" onClose={() => setUnmuteRequest(false)}>
      <div className="form">
        <p className="muted">Модератор просить вас увімкнути мікрофон.</p>
        <div className="actions actions-end">
          <button className="button" onClick={() => setUnmuteRequest(false)}>Не зараз</button>
          <button className="button button-primary" disabled={controlsDisabled || self.micLocked}
            onClick={() => {
              const current = getSelf();
              if (!current || current.micLocked) return;
              setUnmuteRequest(false);
              void setEnabled('mic', true);
            }}>Увімкнути мікрофон</button>
        </div>
      </div>
    </Modal>}
  </main>;
}
