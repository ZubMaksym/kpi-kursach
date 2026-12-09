'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarPlus, Clipboard, Mail, Video } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, errorMessage, isUnauthorized, type CreatedRoom, type RoomInfo } from '@/lib/api';
import { copyText, displayDate, roomPath } from '@/lib/presentation';
import { Modal } from './forms';
import { Notice } from './ui';

function Invitation({ room, password }: { room: RoomInfo; password?: string }) {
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
    setError('');
    setStatus('');
    setSending(true);
    try {
      await api.invite(room.code, email.trim(), includePassword ? password : undefined);
      setStatus(`Запрошення надіслано на ${email.trim()}.`);
      setEmail('');
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setSending(false);
    }
  }

  return <div className="form">
    <div className="field">
      <label htmlFor="invite-url">Посилання для запрошення</label>
      <div className="invite-url">
        <input id="invite-url" className="input" value={room.inviteUrl} readOnly onFocus={event => event.target.select()} />
        <button className="button button-outline" type="button" onClick={() => void copyInvite()}><Clipboard size={17} /> Копіювати</button>
      </div>
      {copyStatus && <p className="hint" role="status">{copyStatus}</p>}
    </div>
    {room.isHost && <form className="form" onSubmit={sendInvitation}>
      <label className="field">Електронна пошта учасника
        <input className="input" type="email" autoComplete="email" required maxLength={254} value={email}
          onChange={event => setEmail(event.target.value)} placeholder="name@example.com" />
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

export function InvitationDialog({ room, onClose }: { room: RoomInfo; onClose: () => void }) {
  return <Modal title="Запросити учасників" onClose={onClose}>
    <Invitation room={room} />
  </Modal>;
}

export function MeetingForm({ scheduled }: { scheduled: boolean }) {
  const router = useRouter();
  const [title, setTitle] = useState(scheduled ? '' : 'Швидка зустріч');
  const [startsAt, setStartsAt] = useState('');
  const [allowGuests, setAllowGuests] = useState(!scheduled);
  const [generatePassword, setGeneratePassword] = useState(scheduled);
  const [created, setCreated] = useState<CreatedRoom | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const start = scheduled ? new Date(startsAt) : null;
    if (start && (!Number.isFinite(start.getTime()) || start.getTime() <= Date.now())) {
      setError('Виберіть дату й час у майбутньому.');
      return;
    }
    if (!title.trim()) {
      setError('Введіть назву конференції.');
      return;
    }
    setBusy(true);
    try {
      setCreated(await api.createRoom({
        title: title.trim(),
        startsAt: start?.toISOString(),
        allowGuests,
        generatePassword,
      }));
    } catch (problem) {
      if (isUnauthorized(problem)) router.replace('/');
      else setError(errorMessage(problem));
    } finally {
      setBusy(false);
    }
  }

  if (created) return <>
    <header className="page-header"><div><h1>{scheduled ? 'Зустріч заплановано' : 'Зустріч створено'}</h1>
      <p className="subtitle">{created.title}</p></div></header>
    <section className="card section-card form-card">
      <ul className="info-list">
        <li><span>Код кімнати</span><strong>{created.code}</strong></li>
        {created.startsAt && <li><span>Початок</span><strong>{displayDate(created.startsAt)}</strong></li>}
        {created.password && <li><span>Пароль</span><strong>{created.password}</strong></li>}
      </ul>
      {created.password && <p className="hint">Збережіть пароль. Він показується лише відразу після створення.</p>}
      {created.calendarStatus === 'synced' && <Notice success>Подію додано до календаря.</Notice>}
      {created.calendarStatus === 'failed' && <Notice>Зустріч збережено. Синхронізація з календарем не вдалася.</Notice>}
      <Invitation room={created} password={created.password ?? undefined} />
      <div className="actions">
        <Link className="button button-primary" href={roomPath(created.code)}><Video size={18} /> Приєднатися до зустрічі</Link>
        <Link className="button" href="/dashboard/meetings">Мої зустрічі</Link>
      </div>
    </section>
  </>;

  return <>
    <header className="page-header"><h1>{scheduled ? 'Планування нової зустрічі' : 'Створення швидкої зустрічі'}</h1></header>
    <section className="card section-card form-card">
      <form className="form" onSubmit={create}>
        <label className="field">Назва конференції
          <input name="title" className="input" required maxLength={120} value={title}
            onChange={event => setTitle(event.target.value)} placeholder="Наприклад, щотижнева нарада" />
        </label>
        {scheduled && <label className="field">Дата й час початку
          <input name="startsAt" className="input" type="datetime-local" required value={startsAt}
            onChange={event => setStartsAt(event.target.value)} />
          <span className="hint">Час указано у часовому поясі вашого пристрою.</span>
        </label>}
        <fieldset className="preferences">
          <legend>Налаштування безпеки</legend>
          <label className="check"><input name="generatePassword" type="checkbox" checked={generatePassword}
            onChange={event => setGeneratePassword(event.target.checked)} />Генерувати унікальний пароль</label>
          <label className="check"><input name="allowGuests" type="checkbox" checked={allowGuests}
            onChange={event => setAllowGuests(event.target.checked)} />Дозволити вхід гостям без акаунту</label>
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
  </>;
}
