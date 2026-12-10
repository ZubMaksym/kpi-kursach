'use client';

import Link from 'next/link';
import { CalendarPlus, Clipboard, Mail, Video } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { api, errorMessage, isSessionConflict, isUnauthorized, type CreatedRoom, type RoomInfo, type RoomKind } from '@/lib/api';
import { copyText, defaultEndInput, displayDate, displayMeetingRange, meetingKindName, parseLocalDateTime, roomPath, scheduledEnd } from '@/lib/presentation';
import { useAccount } from './account-context';
import { Modal } from './forms';
import { Notice } from './ui';

function Invitation({ room, expectedUserId, password }: { room: RoomInfo; expectedUserId: string | null; password?: string }) {
  const urlId = useId();
  const [email, setEmail] = useState('');
  const [includePassword, setIncludePassword] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [copyStatus, setCopyStatus] = useState('');

  async function copyInvite() {
    try {
      await copyText(room.inviteUrl);
      setCopyStatus('Посилання скопійовано.');
    } catch {
      setCopyStatus('Виділіть посилання в полі й скопіюйте його вручну.');
    }
  }

  async function sendInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!room.isHost || !expectedUserId) return;
    setError('');
    setStatus('');
    setSending(true);
    try {
      await api.invite(expectedUserId, room.code, email.trim(), includePassword ? password : undefined);
      setStatus(`Запрошення надіслано на ${email.trim()}.`);
      setEmail('');
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setSending(false);
    }
  }

  return <div className="form invite-form">
    <div className="field">
      <label htmlFor={urlId}>Посилання для запрошення</label>
      <div className="invite-url">
        <input id={urlId} className="input" value={room.inviteUrl} readOnly onFocus={event => event.target.select()} />
        <button className="button button-outline" type="button" onClick={() => void copyInvite()}><Clipboard size={17} /> Копіювати</button>
      </div>
      {copyStatus && <p className="hint" role="status">{copyStatus}</p>}
    </div>
    {room.isHost && expectedUserId && <form className="form invite-email" onSubmit={sendInvitation}>
      <label className="field">Електронна пошта учасника
        <input className="input" type="email" autoComplete="email" required maxLength={254} value={email}
          onChange={event => setEmail(event.target.value)} />
      </label>
      {password && <label className="check"><input type="checkbox" checked={includePassword}
        onChange={event => setIncludePassword(event.target.checked)} />Додати пароль до листа</label>}
      <Notice>{error}</Notice><Notice success>{status}</Notice>
      <div className="actions"><button className="button button-outline" disabled={sending}>
        <Mail size={17} /> {sending ? 'Надсилаємо…' : 'Надіслати запрошення'}
      </button></div>
    </form>}
  </div>;
}

export function InvitationDialog({ room, expectedUserId, onClose, returnFocus }: {
  room: RoomInfo; expectedUserId: string | null; onClose: () => void; returnFocus?: HTMLElement;
}) {
  return <Modal title="Запросити учасників" className="invite-dialog" onClose={onClose} returnFocus={returnFocus}>
    <div className="invite-room-title">
      <p>{room.title} <code className="room-id">{room.code}</code></p>
      {room.startsAt && <p className="hint">{displayMeetingRange(room.startsAt, room.endsAt)}</p>}
    </div>
    <Invitation room={room} expectedUserId={expectedUserId} />
  </Modal>;
}

export function MeetingForm({ scheduled }: { scheduled: boolean }) {
  const { user, invalidateSession } = useAccount();
  const startErrorId = useId();
  const endErrorId = useId();
  const [title, setTitle] = useState(scheduled ? '' : 'Швидка зустріч');
  const [kind, setKind] = useState<RoomKind>('meeting');
  const [startsAt, setStartsAt] = useState('');
  const [endDraft, setEndDraft] = useState<string | null>(null);
  const [allowGuests, setAllowGuests] = useState(!scheduled);
  const [generatePassword, setGeneratePassword] = useState(scheduled);
  const [created, setCreated] = useState<CreatedRoom | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [startError, setStartError] = useState('');
  const [endError, setEndError] = useState('');
  const endsAt = endDraft ?? defaultEndInput(startsAt);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setStartError('');
    setEndError('');
    const start = scheduled ? parseLocalDateTime(startsAt) : null;
    if (scheduled && !start) {
      setStartError(startsAt ? 'У часовому поясі пристрою цей час не існує. Виберіть інший час.' : 'Виберіть дату й час початку.');
      return;
    }
    if (start && start.getTime() <= Date.now()) {
      setStartError('Виберіть дату й час у майбутньому.');
      return;
    }
    const end = start ? parseLocalDateTime(endsAt) : null;
    if (start && !end) {
      setEndError(endsAt ? 'У часовому поясі пристрою цей час не існує. Виберіть інший час.' : 'Виберіть дату й час завершення.');
      return;
    }
    if (start && end && end.getTime() <= start.getTime()) {
      setEndError('Завершення має бути пізніше за початок. Для наступного дня змініть дату.');
      return;
    }
    if (!title.trim()) {
      setError('Введіть назву конференції.');
      return;
    }
    setBusy(true);
    try {
      setCreated(await api.createRoom(user.id, {
        title: title.trim(),
        kind,
        startsAt: start?.toISOString(),
        endsAt: end?.toISOString(),
        allowGuests,
        generatePassword,
      }));
    } catch (problem) {
      if (isSessionConflict(problem) || isUnauthorized(problem)) invalidateSession();
      else setError(errorMessage(problem));
    } finally {
      setBusy(false);
    }
  }

  if (created) return <div className="editor-layout" data-enter>
    <header className="editor-title"><h1>{scheduled ? 'Зустріч заплановано' : 'Зустріч створено'}</h1>
      <p className="editor-lead">{created.title}</p>
    </header>
    <section className="section-card form-card">
      <ul className="info-list">
        <li><span>Тип зустрічі</span><strong>{meetingKindName(created.kind ?? kind)}</strong></li>
        <li><span>Код кімнати</span><code className="room-id">{created.code}</code></li>
        {created.startsAt && <li><span>Початок</span><strong>{displayDate(created.startsAt)}</strong></li>}
        {created.startsAt && <li><span>Завершення</span><strong>{displayDate(scheduledEnd(created.startsAt, created.endsAt))}</strong></li>}
        {created.password && <li><span>Пароль</span><code className="room-id">{created.password}</code></li>}
      </ul>
      {created.password && <p className="hint">Збережіть пароль. Він показується лише відразу після створення.</p>}
      {created.calendarStatus === 'synced' && <Notice success>Подію додано до календаря.</Notice>}
      {created.calendarStatus === 'failed' && <Notice>Зустріч збережено. Синхронізація з календарем не вдалася.</Notice>}
      <Invitation room={created} expectedUserId={user.id} password={created.password ?? undefined} />
      <div className="actions">
        <Link className="button button-primary" href={roomPath(created.code)}><Video size={18} /> Приєднатися до зустрічі</Link>
        <Link className="button" href="/dashboard/meetings">Мої зустрічі</Link>
      </div>
    </section>
  </div>;

  return <div className="editor-layout" data-enter>
    <header className="editor-title"><h1>{scheduled ? 'Планування нової зустрічі' : 'Створення швидкої зустрічі'}</h1></header>
    <section className="section-card form-card">
      <form className="form" onSubmit={create} noValidate>
        <label className="field">Назва конференції
          <input name="title" className="input" required maxLength={120} value={title}
            onChange={event => setTitle(event.target.value)} />
        </label>
        <label className="field">Тип зустрічі
          <select name="kind" className="input" value={kind}
            onChange={event => setKind(event.target.value === 'interview' ? 'interview' : 'meeting')}>
            <option value="meeting">Зустріч</option>
            <option value="interview">Інтерв’ю</option>
          </select>
        </label>
        {scheduled && <>
          <div className="meeting-time-fields">
            <div className="form">
              <label className="field">Дата й час початку
                <input name="startsAt" className="input" type="datetime-local" required value={startsAt}
                  aria-invalid={Boolean(startError)} aria-describedby={startError ? startErrorId : undefined}
                  onChange={event => { setStartsAt(event.target.value); setStartError(''); setEndError(''); }} />
              </label>
              {startError && <div id={startErrorId}><Notice>{startError}</Notice></div>}
            </div>
            <div className="form">
              <label className="field">Дата й час завершення
                <input name="endsAt" className="input" type="datetime-local" required value={endsAt}
                  aria-invalid={Boolean(endError)} aria-describedby={endError ? endErrorId : undefined}
                  onChange={event => { setEndDraft(event.target.value); setEndError(''); }} />
              </label>
              {endError && <div id={endErrorId}><Notice>{endError}</Notice></div>}
            </div>
          </div>
          <p className="hint">Використовується часовий пояс вашого пристрою.</p>
        </>}
        <fieldset className="preferences">
          <legend>Налаштування безпеки</legend>
          <label className="check"><input name="generatePassword" type="checkbox" checked={generatePassword}
            onChange={event => setGeneratePassword(event.target.checked)} />Генерувати унікальний пароль</label>
          <label className="check"><input name="allowGuests" type="checkbox" checked={allowGuests}
            onChange={event => setAllowGuests(event.target.checked)} />Дозволити вхід гостям без акаунта</label>
        </fieldset>
        <Notice>{error}</Notice>
        <div className="actions">
          <button className="button button-primary" disabled={busy}><CalendarPlus size={18} />
            {busy ? 'Зберігаємо…' : 'Зберегти та згенерувати посилання'}
          </button>
          <Link className="button" href="/dashboard">Скасувати</Link>
        </div>
      </form>
    </section>
  </div>;
}
