'use client';

import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { GuestShell, useFormReady } from './auth';
import { Notice } from './ui';

export function VerifyEmail({ token }: { token?: string }) {
  const ready = useFormReady();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState('');
  const validToken = token && /^[A-Za-z0-9_-]{43}$/u.test(token) ? token : undefined;

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || !validToken || verified || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await api.verifyEmail(validToken);
      setVerified(true);
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <GuestShell>
    <section className="center-card form narrow-flow" aria-labelledby="verify-title">
      <h1 id="verify-title">Підтвердження пошти</h1>
      {verified ? <Notice success>Електронну пошту підтверджено.</Notice>
        : !validToken ? <Notice>Посилання недійсне. У профілі можна надіслати новий лист.</Notice>
          : <form className="form" method="post" onSubmit={verify} aria-labelledby="verify-title" aria-busy={busy || !ready}>
            <p className="muted">Підтвердьте адресу, на яку отримали цей лист.</p>
            <Notice>{error}</Notice>
            <button type="submit" className="button button-primary" disabled={!ready || busy}>
              {busy ? 'Підтверджуємо…' : 'Підтвердити пошту'}
            </button>
          </form>}
      <Link className="auth-foot" href="/dashboard/profile">Перейти до профілю</Link>
    </section>
  </GuestShell>;
}
