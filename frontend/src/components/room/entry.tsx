'use client';

import Link from 'next/link';
import { ArrowRight, Camera, CameraOff, Mic, MicOff, Settings2, Video } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage, isSessionConflict, verifySession, type Admission, type RoomInfo, type User } from '@/lib/api';
import { displayDate, roomPath } from '@/lib/presentation';
import { observeSessionChange, observeSessionRecheck } from '@/lib/session-events';
import { GuestShell } from '@/components/auth';
import { PasswordField } from '@/components/forms';
import { Avatar, Loading, Notice } from '@/components/ui';
import { DeviceFields, usePreview, type MediaPreferences } from './devices';
import { MeetingRoom } from './meeting-room';

type Access = { room: RoomInfo; user: User | null };
type Active = { admission: Admission; preferences: MediaPreferences; owner?: string };

export function RoomEntry({ code }: { code: string }) {
  const [access, setAccess] = useState<Access | null>(null);
  const [active, setActive] = useState<Active | null>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(true);
  const [identityChanged, setIdentityChanged] = useState(false);
  const [exitReason, setExitReason] = useState('');
  const [retry, setRetry] = useState(0);
  const verifiedAccess = useRef<Access | null>(null);

  useEffect(() => {
    if (active || exitReason) return;
    let pending: AbortController | undefined;
    async function check() {
      pending?.abort();
      const request = new AbortController();
      pending = request;
      setChecking(true);
      try {
        const user = await api.currentSession(request.signal);
        if (request.signal.aborted) return;
        const previous = verifiedAccess.current;
        const changed = previous !== null && (previous.user?.id ?? null) !== (user?.id ?? null);
        if (changed) {
          setIdentityChanged(true);
          setAccess(null);
        }
        const room = previous && !changed ? previous.room : await api.getRoom(code, request.signal);
        if (request.signal.aborted) return;
        const current = { room, user };
        verifiedAccess.current = current;
        setAccess(current);
        setError('');
      } catch (problem) {
        if (!request.signal.aborted) setError(errorMessage(problem));
      } finally {
        if (!request.signal.aborted) setChecking(false);
      }
    }
    const unsubscribe = observeSessionRecheck(() => void check());
    void check();
    return () => { pending?.abort(); unsubscribe(); };
  }, [active, code, exitReason, retry]);

  function refresh(changed = false) {
    verifiedAccess.current = null;
    setAccess(null);
    setError('');
    setIdentityChanged(changed);
    setExitReason('');
    setRetry(value => value + 1);
  }

  if (active) return <MeetingRoom {...active} onExit={reason => {
    setExitReason(reason);
    setActive(null);
  }} />;

  const back = access?.user ? '/dashboard' : '/join';
  return <GuestShell top={<Link href={back} className="button button-outline">{access?.user ? 'Особистий кабінет' : 'Ввести код зустрічі'}</Link>}>
    {exitReason ? <section className="center-card narrow-flow room-exit" data-enter>
      <Video size={29} aria-hidden="true" />
      <h1>{exitReason}</h1>
      <p className="muted">{access?.room.title}</p>
      <div className="actions">
        <Link href={back} className="button button-primary">{access?.user ? 'До кабінету' : 'До входу за кодом'}</Link>
        <button className="button button-outline" onClick={() => refresh()}>Перевірити доступ до зустрічі</button>
      </div>
    </section> : error ? <section className="center-card narrow-flow room-exit" data-enter>
      <h1>Підготовка до входу</h1>
      <Notice>{error}</Notice>
      <button className="button button-outline" onClick={() => refresh()}>Спробувати ще раз</button>
    </section> : access ? <PreRoom key={access.user?.id ?? 'guest'} access={access} checking={checking}
      identityChanged={identityChanged} onEnter={setActive} refresh={() => refresh()} onConflict={() => refresh(true)} />
      : <Loading label="Перевіряємо доступ до зустрічі…" />}
  </GuestShell>;
}

function PreRoom({ access, checking, identityChanged, onEnter, refresh, onConflict }: {
  access: Access; checking: boolean; identityChanged: boolean; onEnter: (active: Active) => void;
  refresh: () => void; onConflict: () => void;
}) {
  const { room, user } = access;
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [entering, setEntering] = useState(false);
  const [error, setError] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const joinRequest = useRef<AbortController | null>(null);
  const [now, setNow] = useState(Date.now);
  const preview = usePreview();
  const camera = Boolean(preview.cameraStream);
  const loginPath = `/?next=${encodeURIComponent(roomPath(room.code))}`;
  const startsAt = room.startsAt ? new Date(room.startsAt).getTime() : null;
  const upcoming = !room.isHost && startsAt !== null && startsAt > now;
  let blocked = '';
  if (room.endedAt) blocked = 'Цю зустріч завершено.';
  else if (!room.isHost && room.locked) blocked = 'Організатор заблокував вхід до зустрічі.';
  else if (!user && !room.allowGuests) blocked = 'Для участі в цій зустрічі потрібен обліковий запис.';
  else if (upcoming && room.startsAt) blocked = `Зустріч почнеться ${displayDate(room.startsAt)}.`;

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    element.srcObject = preview.cameraStream;
    if (preview.cameraStream) void element.play().catch(() => {});
    return () => { element.srcObject = null; };
  }, [preview.cameraStream]);

  useEffect(() => {
    const unsubscribe = observeSessionChange(() => joinRequest.current?.abort());
    return () => { unsubscribe(); joinRequest.current?.abort(); };
  }, []);

  useEffect(() => {
    if (!upcoming || startsAt === null) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(startsAt - now + 50, 60_000));
    return () => clearTimeout(timer);
  }, [now, startsAt, upcoming]);

  async function enter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (checking || joinRequest.current || preview.pending || blocked) return;
    if (!user && !name.trim()) {
      setError('Введіть ім’я, яке бачитимуть інші учасники.');
      return;
    }
    setEntering(true);
    setError('');
    const request = new AbortController();
    joinRequest.current = request;
    const expectedUserId = user?.id ?? null;
    try {
      await verifySession(expectedUserId, request.signal);
      const admission = await api.join(expectedUserId, room.code, {
        name: user ? undefined : name.trim(),
        password: !room.isHost && room.hasPassword ? password : undefined,
      }, request.signal);
      if (request.signal.aborted) return;
      const preferences = { mic: preview.mic, camera, devices: preview.selected };
      preview.release();
      onEnter({ admission, preferences, owner: user?.id });
    } catch (problem) {
      if (request.signal.aborted) return;
      if (isSessionConflict(problem)) onConflict();
      else setError(errorMessage(problem));
    } finally {
      joinRequest.current = null;
      setEntering(false);
    }
  }

  return <section className={`pre-room${blocked ? ' narrow-flow' : ' pre-room-ready'}`} data-enter aria-labelledby="pre-title">
    <header className="pre-room-heading">
      <h1 id="pre-title">Підготовка до входу</h1>
      <p className="pre-room-title">{room.title}</p>
      <code className="room-id">{room.code}</code>
    </header>
    {blocked ? <div className="form">
      <Notice>{blocked}</Notice>
      <div className="actions">
        {!user && !room.allowGuests && !room.endedAt && <Link className="button button-primary" href={loginPath}>Увійти в систему</Link>}
        {!room.endedAt && <button className="button button-outline" onClick={refresh}>Оновити стан зустрічі</button>}
      </div>
    </div> : <>
      <div className="preview-stage">
        <div className="preview">
          {camera ? <video ref={video} autoPlay muted playsInline aria-label="Зображення з вашої камери" /> : <div className="preview-empty">
            {user?.name || name ? <Avatar name={user?.name || name} url={user?.avatarUrl} size="tile" /> : <CameraOff size={38} aria-hidden="true" />}
            <span>{preview.pending === 'videoinput' ? 'Вмикаємо камеру…' : 'Камера вимкнена'}</span>
          </div>}
        </div>
        <div className="actions pre-actions">
        <button type="button" className={`button device-toggle${preview.mic ? '' : ' control-muted'}`}
          aria-label={preview.mic ? 'Вимкнути мікрофон' : 'Увімкнути мікрофон'} title={preview.mic ? 'Вимкнути мікрофон' : 'Увімкнути мікрофон'}
          aria-pressed={preview.mic} disabled={Boolean(preview.pending) || entering}
          onClick={() => preview.toggle('audioinput')}>{preview.mic ? <Mic size={19} /> : <MicOff size={19} />} Мікрофон</button>
        <button type="button" className={`button device-toggle${camera ? '' : ' control-muted'}`}
          aria-label={camera ? 'Вимкнути камеру' : 'Увімкнути камеру'} title={camera ? 'Вимкнути камеру' : 'Увімкнути камеру'}
          aria-pressed={camera} disabled={Boolean(preview.pending) || entering}
          onClick={() => preview.toggle('videoinput')}>{camera ? <Camera size={19} /> : <CameraOff size={19} />} Камера</button>
        <button type="button" className="button button-outline" aria-expanded={showSettings} aria-controls="preview-settings"
          onClick={() => setShowSettings(!showSettings)}><Settings2 size={17} /> Налаштування пристроїв</button>
        </div>
        {showSettings && <fieldset className="preferences" id="preview-settings">
        <legend>Пристрої</legend>
        <DeviceFields devices={preview.devices} values={preview.selected} disabled={Boolean(preview.pending) || entering}
          onChange={(kind, value) => void preview.select(kind, value)} />
        </fieldset>}
      </div>
      <form className="form pre-identity" method="post" onSubmit={enter}>
        {identityChanged && <Notice success>Дані для входу змінилися. Перевірте ім’я перед приєднанням.</Notice>}
        {user && <div className="profile-details">
          <Avatar name={user.name} url={user.avatarUrl} />
          <div><strong>{user.name}</strong><span className="muted">{room.isHost ? 'Організатор' : 'Учасник'}</span></div>
        </div>}
        {!user && <label className="field">Ваше ім’я
          <input className="input" name="name" maxLength={60} autoComplete="name" required disabled={entering} value={name}
            onChange={event => setName(event.target.value)} />
        </label>}
        {room.hasPassword && !room.isHost && <PasswordField label="Пароль зустрічі" value={password}
          onChange={setPassword} autoComplete="off" />}
        <Notice>{preview.error}</Notice>
        <Notice>{error}</Notice>
        {!preview.mic && !camera && <p className="hint" role="status">Режим перегляду. Камера й мікрофон вимкнені.</p>}
        <button className="button button-primary" disabled={checking || entering || Boolean(preview.pending)}>
          {checking ? 'Перевіряємо обліковий запис…' : entering ? 'Приєднуємося…' : 'Приєднатися до конференції'} <ArrowRight size={18} />
        </button>
        {!user && <Link href={loginPath} className="hint">Увійти з обліковим записом</Link>}
      </form>
    </>}
  </section>;
}
