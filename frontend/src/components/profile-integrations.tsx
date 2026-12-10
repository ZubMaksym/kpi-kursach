'use client';

import { Calendar, Mail } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage, isSessionConflict, isUnauthorized, type CalendarStatus } from '@/lib/api';
import { UiError } from '@/lib/errors';
import { useAccount } from './account-context';
import { Notice } from './ui';

export function ProfileEmailVerification() {
  const { user, invalidateSession } = useAccount();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  async function resend() {
    if (busy || user.emailVerified) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await api.resendVerification(user.id);
      setStatus(`Перевірте вхідні листи на ${user.email}.`);
    } catch (problem) {
      if (isUnauthorized(problem) || isSessionConflict(problem)) invalidateSession();
      else setError(errorMessage(problem));
    } finally {
      setBusy(false);
    }
  }

  return <section className="form profile-integration" aria-labelledby="profile-email-title">
    <h2 id="profile-email-title">Підтвердження пошти</h2>
    {user.emailVerified ? <p className="muted">Електронну пошту підтверджено.</p> : <>
      <p className="muted">Підтвердьте пошту, щоб бачити в кабінеті зустрічі, на які вас запросили.</p>
      <Notice>{error}</Notice>
      <Notice success>{status}</Notice>
      <div className="actions"><button type="button" className="button button-outline" disabled={busy} onClick={() => void resend()}>
        <Mail size={17} /> {busy ? 'Надсилаємо…' : 'Надіслати лист повторно'}
      </button></div>
    </>}
  </section>;
}

export type CalendarCallback = 'connected' | 'error';

export function ProfileCalendar({ callback }: { callback?: CalendarCallback }) {
  const { user, invalidateSession } = useAccount();
  const [connection, setConnection] = useState<CalendarStatus>();
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [result, setResult] = useState(callback);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const action = useRef<AbortController | null>(null);

  useEffect(() => {
    const request = new AbortController();
    void api.calendarStatus(request.signal).then(current => {
      if (!request.signal.aborted) setConnection(current);
    }).catch(problem => {
      if (request.signal.aborted) return;
      if (isUnauthorized(problem) || isSessionConflict(problem)) invalidateSession();
      else setError(errorMessage(problem));
    });
    return () => { request.abort(); action.current?.abort(); };
  }, [invalidateSession, retry, user.id]);

  async function changeConnection() {
    if (!connection || action.current || (!connection.available && !connection.connected)) return;
    const request = new AbortController();
    action.current = request;
    setBusy(true);
    setResult(undefined);
    setError('');
    setStatus('');
    let redirecting = false;
    try {
      if (connection.connected) {
        await api.disconnectCalendar(user.id, request.signal);
        if (request.signal.aborted) return;
        setConnection({ ...connection, connected: false });
        setStatus('Google Calendar від’єднано.');
      } else {
        const { url } = await api.connectCalendar(user.id, request.signal);
        if (request.signal.aborted) return;
        const target = new URL(url);
        if (target.origin !== 'https://accounts.google.com' || target.pathname !== '/o/oauth2/v2/auth') {
          throw new UiError('UNEXPECTED_RESPONSE', 'The Google OAuth authorization URL is invalid.');
        }
        window.location.assign(target.href);
        redirecting = true;
      }
    } catch (problem) {
      if (request.signal.aborted) return;
      if (isUnauthorized(problem) || isSessionConflict(problem)) invalidateSession();
      else setError(errorMessage(problem, 'Не вдалося змінити підключення Google Calendar.'));
    } finally {
      if (!request.signal.aborted && !redirecting) {
        action.current = null;
        setBusy(false);
      }
    }
  }

  return <section className="form profile-integration" aria-labelledby="profile-calendar-title">
    <h2 id="profile-calendar-title">Google Calendar</h2>
    {connection && <p className="muted">{connection.connected
      ? 'Особистий календар підключено.'
      : connection.available ? 'Підключіть особистий календар, щоб додавати до нього заплановані зустрічі.'
        : 'Підключення Google Calendar зараз недоступне.'}</p>}
    {!connection && !error && <p className="hint" role="status">Перевіряємо підключення…</p>}
    <Notice>{error || (result === 'error' ? 'Не вдалося підключити Google Calendar. Спробуйте ще раз.' : '')}</Notice>
    <Notice success>{status || (result === 'connected' && connection?.connected ? 'Google Calendar підключено.' : '')}</Notice>
    {connection && (connection.connected || connection.available) && <div className="actions">
      <button type="button" className="button button-outline" disabled={busy} onClick={() => void changeConnection()}>
        <Calendar size={17} /> {busy ? 'Зачекайте…'
          : connection.connected ? 'Від’єднати Google Calendar' : 'Підключити Google Calendar'}
      </button>
    </div>}
    {!connection && error && <div className="actions"><button type="button" className="button button-outline" onClick={() => {
      setError('');
      setRetry(value => value + 1);
    }}>Перевірити повторно</button></div>}
  </section>;
}
