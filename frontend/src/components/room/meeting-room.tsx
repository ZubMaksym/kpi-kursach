'use client';

import {
  Camera, CameraOff, Circle, DoorOpen, Download, Link2, MessageSquare, Mic, MicOff, MonitorUp,
  Settings2, Square, UsersRound,
} from 'lucide-react';
import { ConnectionState } from 'livekit-client';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { errorMessage, type Admission } from '@/lib/api';
import { displayDuration } from '@/lib/presentation';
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

function Control({ text, label, children, onClick, pressed, inactive, disabled }: {
  text: string;
  label?: string;
  children: ReactNode;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  pressed?: boolean;
  inactive?: boolean;
  disabled?: boolean;
}) {
  return <button type="button" className={`room-control${inactive ? ' control-muted' : ''}`} aria-label={text}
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
  const [error, setError] = useState('');
  const [ending, setEnding] = useState(false);
  const initialized = useRef(false);
  const exited = useRef(false);
  const live = useLiveKit(admission, preferences, exit);
  const connected = live.mediaConnection === ConnectionState.Connected;
  const signal = useSignal(admission, {
    onExit: exit,
    onMute(source) {
      if (source === 'mic') setUnmuteRequest(false);
      live.forceMute(source);
      setMediaStatus(source === 'mic' ? 'Модератор вимкнув ваш мікрофон.' : 'Модератор вимкнув вашу камеру.');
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
  const { ready, send, version } = signal;
  const controlsDisabled = !connected || !signal.ready || Boolean(live.pending);

  function exit(reason: string) {
    if (exited.current) return;
    exited.current = true;
    onExit(reason);
  }

  useEffect(() => {
    if (!ready || !connected || initialized.current) return;
    initialized.current = true;
    async function startSelectedMedia() {
      if (preferences.mic) await setEnabled('mic', true);
      if (preferences.camera) await setEnabled('camera', true);
    }
    void startSelectedMedia();
  }, [connected, setEnabled, preferences.camera, preferences.mic, ready]);

  useEffect(() => {
    if (!ready || !connected) return;
    let active = true;
    void send('media:state', { mic, camera }).catch(problem => {
      if (active) setError(errorMessage(problem));
    });
    return () => { active = false; };
  }, [connected, camera, mic, ready, send, version]);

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

  function toggleMic() {
    setMediaStatus('');
    setUnmuteRequest(false);
    void live.setEnabled('mic', !live.mic);
  }

  function toggleChat() { setChatOpen(open => !open); }

  function openPanel(name: Panel, trigger: HTMLButtonElement) {
    setPanelTrigger(trigger);
    setPanel(name);
  }

  return <main id="main" tabIndex={-1} className="room-shell">
    <header className="room-header">
      <SkipLink />
      <div className="room-heading">
        <h1>{room.title}</h1>
        <span className="room-code">{room.code}</span>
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
        <Notice>{live.error || error || local.error}</Notice>
        {mediaStatus && <p className="room-status" role="status">{mediaStatus}</p>}
        {local.status && <Notice success>{local.status}</Notice>}
        {local.latest && <button className="button button-small room-download" onClick={local.downloadLatest}>
          <Download size={16} /> Завантажити останній запис
        </button>}
        {!live.audioAvailable && <button className="button button-outline room-download" onClick={() => void live.startAudio()}>
          Увімкнути звук конференції
        </button>}
        {live.members.length ? <VideoGrid members={live.members} /> : <Loading label="Підключаємо відеозв’язок…" />}
        {live.audio.map(track => <TrackAudio key={track.sid ?? track.mediaStreamTrack.id} track={track} />)}
      </div>
      <div className="chat-surface" hidden={!chatOpen}>
        <RoomChat admission={admission} ready={signal.ready} messages={signal.messages} rememberMessage={signal.rememberMessage}
          send={signal.send} onClose={toggleChat} />
      </div>
    </div>

    <footer className="room-controls" aria-label="Керування конференцією">
      <div className="room-controls-media">
      <Control label="Мікрофон" text={live.mic ? 'Вимкнути мікрофон' : 'Увімкнути мікрофон'} pressed={live.mic} inactive={!live.mic}
        disabled={controlsDisabled} onClick={toggleMic}>{live.mic ? <Mic size={20} /> : <MicOff size={20} />}</Control>
      <Control label="Камера" text={live.sharing ? 'Камеру вимкнено під час демонстрації екрана' : live.camera ? 'Вимкнути камеру' : 'Увімкнути камеру'}
        pressed={live.camera} inactive={!live.camera} disabled={controlsDisabled || live.sharing} onClick={() => {
          setMediaStatus('');
          void live.setEnabled('camera', !live.camera);
        }}>{live.camera ? <Camera size={20} /> : <CameraOff size={20} />}</Control>
      <Control label="Екран" text={live.sharing ? 'Зупинити демонстрацію екрана' : 'Демонструвати екран'} pressed={live.sharing}
        disabled={controlsDisabled} onClick={() => void live.setEnabled('screen', !live.sharing)}><MonitorUp size={20} /></Control>
      <Control text="Налаштування пристроїв" onClick={event => { void deviceList.refresh(); openPanel('settings', event.currentTarget); }}><Settings2 size={20} /></Control>
      </div>
      <div className="room-controls-social">
      <Control label="Чат" text={chatOpen ? 'Сховати чат кімнати' : 'Відкрити чат кімнати'} pressed={chatOpen} onClick={toggleChat}><MessageSquare size={20} /></Control>
      <Control label="Учасники" text={host ? 'Панель керування учасниками' : 'Учасники зустрічі'} onClick={event => openPanel('participants', event.currentTarget)}><UsersRound size={20} /></Control>
      <Control text="Запросити учасників" onClick={event => openPanel('invite', event.currentTarget)}><Link2 size={20} /></Control>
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
    {panel === 'participants' && <ModeratorPanel participants={signal.participants} self={participant.id} isHost={host}
      locked={signal.locked} ready={signal.ready} send={signal.send} returnFocus={panelTrigger} onClose={() => setPanel(null)} />}
    {panel === 'invite' && <InvitationDialog room={room} expectedUserId={owner ?? null} returnFocus={panelTrigger} onClose={() => setPanel(null)} />}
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
        <p className="muted">Організатор просить вас увімкнути мікрофон.</p>
        <div className="actions actions-end">
          <button className="button" onClick={() => setUnmuteRequest(false)}>Не зараз</button>
          <button className="button button-primary" disabled={controlsDisabled}
            onClick={() => { setUnmuteRequest(false); void live.setEnabled('mic', true); }}>Увімкнути мікрофон</button>
        </div>
      </div>
    </Modal>}
  </main>;
}
