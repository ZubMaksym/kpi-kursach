'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, KeyRound, LogIn, Video } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage, passwordHint, validNewPassword } from '@/lib/api';
import { extractRoomCode, roomPath } from '@/lib/presentation';
import { Brand, Notice } from './ui';
import { PasswordField } from './forms';
import { AuthIllustration } from './auth-illustration';

type Mode = 'login' | 'register' | 'forgot' | 'reset';

const headings: Record<Mode, string> = {
  login: 'Платформа відеоконференції',
  register: 'Платформа відеоконференції',
  forgot: 'Відновлення доступу',
  reset: 'Новий пароль',
};

const actions: Record<Mode, string> = {
  login: 'Увійти в систему',
  register: 'Створити акаунт',
  forgot: 'Надіслати посилання',
  reset: 'Зберегти пароль',
};

export function GuestShell({ children, top }: { children: React.ReactNode; top?: React.ReactNode }) {
  return <div className="splash auth-page">
    <header className="site-header"><Brand />{top}</header>
    <main className="center-main">{children}</main>
  </div>;
}

export function AuthScreen({ mode, token, returnTo }: { mode: Mode; token?: string; returnTo?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [passwordInvalid, setPasswordInvalid] = useState(false);
  const accountEntry = mode === 'login' || mode === 'register';
  const newPassword = mode === 'register' || mode === 'reset';
  const destination = returnTo ?? '/dashboard';
  const authQuery = returnTo ? `?next=${encodeURIComponent(returnTo)}` : '';

  useEffect(() => {
    if (!accountEntry) return;
    const controller = new AbortController();
    void api.me(controller.signal).then(() => {
      if (!controller.signal.aborted) router.replace(destination);
    }).catch(() => {});
    return () => controller.abort();
  }, [accountEntry, destination, router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (newPassword && !validNewPassword(password)) {
      setPasswordInvalid(true);
      setError('Пароль має містити щонайменше 8 символів, літеру й цифру та займати до 72 байтів.');
      return;
    }
    if (mode === 'register' && !name.trim()) {
      setError('Введіть ім’я.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'register') await api.register(name.trim(), email.trim(), password);
      if (mode === 'login') await api.login(email.trim(), password);
      if (accountEntry) {
        router.replace(destination);
        return;
      }
      if (mode === 'forgot') {
        await api.forgotPassword(email.trim());
        setStatus('Якщо акаунт із цією адресою існує, ми надішлемо лист із посиланням для відновлення.');
      }
      if (mode === 'reset' && token) {
        await api.resetPassword(token, password);
        setPassword('');
        setStatus('Пароль змінено. Тепер можна увійти з новим паролем.');
      }
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setBusy(false);
    }
  }

  const Icon = accountEntry ? Video : KeyRound;
  const missingToken = mode === 'reset' && !token;

  return <GuestShell top={<Link className="button button-outline guest-link" href="/join">Приєднатися<span className="guest-link-detail">до зустрічі</span> <ArrowRight size={17} /></Link>}>
    <div className={accountEntry ? 'auth-layout' : 'auth-single'}>
    {accountEntry && <div className="auth-hero">
      <h1 id="auth-title">Платформа<br />відеоконференції</h1>
      <AuthIllustration />
    </div>}
    <section className={`card center-card auth-card${accountEntry ? ' auth-entry-card' : ''}`} aria-labelledby="auth-title">
      {!accountEntry && <><div className="auth-icon"><Icon size={26} /></div><h1 id="auth-title">{headings[mode]}</h1></>}
      {accountEntry && <nav className="tabs" aria-label="Обліковий запис">
        <Link href={`/${authQuery}`} aria-current={mode === 'login' ? 'page' : undefined}>Вхід</Link>
        <Link href={`/register${authQuery}`} aria-current={mode === 'register' ? 'page' : undefined}>Реєстрація</Link>
      </nav>}
      {mode === 'forgot' && <p className="subtitle">Введіть електронну пошту вашого акаунта.</p>}
      {missingToken && <div className="auth-foot"><Notice>Посилання неповне. Запитайте новий лист для відновлення.</Notice></div>}
      {status && <div className="auth-foot"><Notice success>{status}</Notice></div>}
      {!status && !missingToken && <form className="form" onSubmit={submit} aria-busy={busy}>
        {mode === 'register' && <label className="field">Ім’я
          <input name="name" className="input" autoComplete="name" maxLength={60} required value={name}
            onChange={event => setName(event.target.value)} />
        </label>}
        {mode !== 'reset' && <label className="field">Електронна пошта
          <input name="email" className="input" type="email" autoComplete="email" maxLength={254} required
            placeholder="name@example.com" value={email} onChange={event => setEmail(event.target.value)} />
        </label>}
        {mode !== 'forgot' && <PasswordField value={password} onChange={value => {
          setPassword(value);
          setPasswordInvalid(false);
        }} label={mode === 'reset' ? 'Новий пароль' : 'Пароль'} hint={newPassword ? passwordHint : undefined}
          invalid={passwordInvalid} autoComplete={newPassword ? 'new-password' : 'current-password'} />}
        <Notice>{error}</Notice>
        <button type="submit" className="button button-primary" disabled={busy}>
          {busy ? 'Зачекайте…' : actions[mode]} {!busy && <ArrowRight size={17} />}
        </button>
      </form>}
      {mode === 'login' && <div className="auth-foot"><Link href="/forgot-password">Забули пароль?</Link></div>}
      {(mode === 'forgot' || mode === 'reset') && <div className="auth-foot">
        <Link href={missingToken ? '/forgot-password' : '/'}>{missingToken ? 'Запитати нове посилання' : 'Повернутися до входу'}</Link>
      </div>}
    </section>
    </div>
  </GuestShell>;
}

export function JoinForm() {
  const router = useRouter();
  const [entry, setEntry] = useState('');
  const [error, setError] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = extractRoomCode(entry);
    if (!code) {
      setError('Перевірте код або вставте повне посилання на кімнату.');
      return;
    }
    router.push(roomPath(code));
  }

  return <GuestShell top={<Link href="/" className="button button-outline"><LogIn size={17} /> Увійти</Link>}>
    <section className="card center-card auth-card">
      <div className="auth-icon"><Video size={26} /></div>
      <h1>Приєднатися до зустрічі</h1>
      <form className="form" onSubmit={submit}>
        <label className="field">Код або посилання
          <input className="input" name="room" placeholder="Вставте код або посилання" autoComplete="off"
            spellCheck={false} required value={entry} aria-invalid={Boolean(error)}
            onChange={event => { setEntry(event.target.value); setError(''); }} />
        </label>
        <Notice>{error}</Notice>
        <button className="button button-primary">Далі <ArrowRight size={17} /></button>
      </form>
    </section>
  </GuestShell>;
}
