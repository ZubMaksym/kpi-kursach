'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Hash, LogIn } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { api, errorMessage, passwordHint, validNewPassword } from '@/lib/api';
import { extractRoomCode, roomPath } from '@/lib/presentation';
import { Brand, Notice, SkipLink } from './ui';
import { PasswordField } from './forms';

type Mode = 'login' | 'register' | 'forgot' | 'reset';

const headings: Record<Mode, string> = {
  login: 'Вхід до кабінету',
  register: 'Новий акаунт',
  forgot: 'Відновлення доступу',
  reset: 'Новий пароль',
};

const actions: Record<Mode, string> = {
  login: 'Увійти в систему',
  register: 'Створити акаунт',
  forgot: 'Надіслати посилання',
  reset: 'Зберегти пароль',
};

const subscribeToFormReadiness = () => () => {};

export function GuestShell({ children, top, gateway }: { children: React.ReactNode; top?: React.ReactNode; gateway?: boolean }) {
  return <>
    <header className={`site-header${gateway ? ' nav gateway-header' : ''}`}>
      <div className="wrap site-header-inner"><SkipLink /><Brand />{top}</div>
    </header>
    <main id="main" tabIndex={-1} className={gateway ? 'gateway-main' : 'center-main'}>{children}</main>
  </>;
}

function EntryIntro() {
  const intro = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = intro.current;
    const title = root?.querySelector<HTMLElement>('[data-moment]');
    if (!root || !title) return;
    const asset = '/assets/moments/moments.js';
    let active = true;
    let release: (() => void) | undefined;
    void import(/* webpackIgnore: true */ /* turbopackIgnore: true */ asset).then(async kit => {
      if (!active) return;
      await kit.mount(title);
      release = () => kit.unmountAll(root);
      if (!active) release();
    }).catch(() => {});
    return () => {
      active = false;
      release?.();
    };
  }, []);

  return <div className="access-intro hero__text" ref={intro}>
    <h1 id="auth-title" data-moment="liquid-type" data-moment-opts='{"strength":0.34}'>
      Відеозустрічі <span>у браузері</span>
    </h1>
    <p className="access-lead hero__lead">До 15 учасників у кімнаті.</p>
    <div className="guest-console">
      <p id="guest-entry-title" className="guest-entry-title">Гостьовий вхід</p>
      <RoomCodeForm compact />
    </div>
  </div>;
}

export function AuthScreen({ mode, token, returnTo }: { mode: Mode; token?: string; returnTo?: string }) {
  const router = useRouter();
  const formReady = useSyncExternalStore(subscribeToFormReadiness, () => true, () => false);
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
    void api.currentSession(controller.signal).then(user => {
      if (user && !controller.signal.aborted) router.replace(destination);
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

  const missingToken = mode === 'reset' && !token;
  const form = <>
    {missingToken && <Notice>Посилання неповне. Запитайте новий лист для відновлення.</Notice>}
    {status && <Notice success>{status}</Notice>}
    {!status && !missingToken && <>
      <noscript><Notice>Увімкніть JavaScript, щоб скористатися формою.</Notice></noscript>
      <form className="form" method="post" onSubmit={submit} aria-busy={busy || !formReady} aria-labelledby="account-title">
        <fieldset className="auth-fields form" disabled={!formReady}>
          {mode === 'register' && <label className="field">Ім’я
            <input name="name" className="input" autoComplete="name" maxLength={60} required value={name}
              onChange={event => setName(event.target.value)} />
          </label>}
          {mode !== 'reset' && <label className="field">Електронна пошта
            <input name="email" className="input" type="email" inputMode="email" autoComplete="email" maxLength={254} required
              value={email} onChange={event => setEmail(event.target.value)} />
          </label>}
          {mode !== 'forgot' && <PasswordField value={password} onChange={value => {
            setPassword(value);
            setPasswordInvalid(false);
          }} label={mode === 'reset' ? 'Новий пароль' : 'Пароль'} hint={newPassword ? passwordHint : undefined}
            invalid={passwordInvalid} autoComplete={newPassword ? 'new-password' : 'current-password'} />}
          <Notice>{error}</Notice>
          <button type="submit" className="button button-primary" disabled={busy}>
            {!formReady ? 'Завантажуємо форму…' : busy ? 'Зачекайте…' : actions[mode]}
            {formReady && !busy && <ArrowRight size={18} />}
          </button>
        </fieldset>
      </form>
    </>}
  </>;

  if (accountEntry) return <GuestShell gateway top={<>
    <a className="gateway-join-desktop text-link" href="#room-code">Вхід за кодом <ArrowRight size={17} /></a>
    <Link className="gateway-join text-link" href="/join">Вхід за кодом <ArrowRight size={17} /></Link>
  </>}>
    <section className="hero access-screen" data-enter aria-labelledby="auth-title">
      <div className="wrap">
        <div className="hero-text access-layout">
          <EntryIntro />
          <div className="access-account hero__media">
            <p id="account-title" className="access-title">{headings[mode]}</p>
            <nav className="tabs" aria-label="Обліковий запис">
              <Link href={`/${authQuery}`} aria-current={mode === 'login' ? 'page' : undefined}>Вхід</Link>
              <Link href={`/register${authQuery}`} aria-current={mode === 'register' ? 'page' : undefined}>Реєстрація</Link>
            </nav>
            {form}
            {mode === 'login' && <Link href="/forgot-password" className="auth-foot">Забули пароль?</Link>}
          </div>
        </div>
      </div>
    </section>
  </GuestShell>;

  return <GuestShell top={<Link className="text-link" href="/join">Вхід за кодом <ArrowRight size={17} /></Link>}>
    <section className="center-card form narrow-flow" data-enter>
      <h1 id="account-title">{headings[mode]}</h1>
      {mode === 'forgot' && <p className="muted">Введіть електронну пошту вашого акаунта.</p>}
      {form}
      <Link className="auth-foot" href={missingToken ? '/forgot-password' : '/'}>
        {missingToken ? 'Запитати нове посилання' : 'Повернутися до входу'}
      </Link>
    </section>
  </GuestShell>;
}

function RoomCodeForm({ compact }: { compact?: boolean }) {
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

  return <form className={`form${compact ? ' compact-code' : ''}`} method="post" onSubmit={submit}
    aria-labelledby={compact ? 'guest-entry-title' : 'join-title'}>
    <label className="field">Код або посилання
      <span className="input-with-icon">
        <Hash size={18} aria-hidden="true" />
        <input id={compact ? 'room-code' : undefined} className="input" name="room" autoComplete="off" spellCheck={false} required value={entry}
          aria-invalid={Boolean(error)} onChange={event => { setEntry(event.target.value); setError(''); }} />
      </span>
    </label>
    <button className={`button ${compact ? 'button-guest' : 'button-primary'}`}>Далі <ArrowRight size={18} /></button>
    <Notice>{error}</Notice>
  </form>;
}

export function JoinForm() {
  return <GuestShell top={<Link href="/" className="text-link"><LogIn size={17} /> Увійти</Link>}>
    <section className="center-card narrow-flow" data-enter>
      <h1 id="join-title">Приєднатися до зустрічі</h1>
      <RoomCodeForm />
    </section>
  </GuestShell>;
}
