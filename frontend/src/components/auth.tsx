'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Hash, LogIn } from 'lucide-react';
import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { api, ApiError, errorMessage, passwordHint, validNewPassword } from '@/lib/api';
import { localizeError } from '@/lib/errors';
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

export function useFormReady() {
  return useSyncExternalStore(subscribeToFormReadiness, () => true, () => false);
}

type RegistrationField = 'name' | 'email' | 'password';
type RegistrationErrors = Partial<Record<RegistrationField, string>>;

function nameIssue(name: string) {
  const value = name.trim();
  if (!value) return 'Введіть ім’я.';
  if (value.length > 60 || /[\x00-\x1f\x7f]/.test(value)) return localizeError('INVALID_NAME');
}

function emailIssue(input: HTMLInputElement) {
  const value = input.value.trim();
  if (!value) return 'Введіть електронну пошту.';
  const domain = value.slice(value.lastIndexOf('@') + 1);
  if (!input.validity.valid || value.length > 254 || !/\.[^.]{2,}$/u.test(domain)) return localizeError('INVALID_EMAIL');
}

function passwordIssue(password: string) {
  if (!password) return 'Введіть пароль.';
  if (!validNewPassword(password)) return localizeError('INVALID_PASSWORD');
}

function accountEmail(email: string) {
  return email.trim().toLowerCase();
}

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
  const formReady = useFormReady();
  const nameId = useId();
  const emailId = useId();
  const nameErrorId = `${nameId}-error`;
  const emailErrorId = `${emailId}-error`;
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [passwordInvalid, setPasswordInvalid] = useState(false);
  const [registrationErrors, setRegistrationErrors] = useState<RegistrationErrors>({});
  const [duplicateEmail, setDuplicateEmail] = useState<string>();
  const submitting = useRef(false);
  const accountEntry = mode === 'login' || mode === 'register';
  const newPassword = mode === 'register' || mode === 'reset';
  const destination = returnTo ?? '/dashboard';
  const authQuery = returnTo ? `?next=${encodeURIComponent(returnTo)}` : '';
  const duplicate = mode === 'register' && duplicateEmail === accountEmail(email)
    ? localizeError('EMAIL_ALREADY_REGISTERED') : undefined;
  const emailError = registrationErrors.email ?? duplicate;
  const registrationBlocked = mode === 'register' && Boolean(registrationErrors.name || registrationErrors.password || emailError);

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
    if (!formReady || submitting.current || registrationBlocked) return;
    const form = event.currentTarget;
    setError('');
    if (mode === 'register') {
      const issues = {
        name: nameIssue(name),
        email: emailIssue(form.elements.namedItem('email') as HTMLInputElement),
        password: passwordIssue(password),
      };
      const first = issues.name ? 'name' : issues.email ? 'email' : issues.password ? 'password' : null;
      if (first) {
        setRegistrationErrors(issues);
        (form.elements.namedItem(first) as HTMLInputElement).focus();
        return;
      }
    }
    if (mode === 'reset' && !validNewPassword(password)) {
      setPasswordInvalid(true);
      setError(localizeError('INVALID_PASSWORD')!);
      return;
    }
    submitting.current = true;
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
      const code = problem instanceof ApiError ? problem.serverCode : undefined;
      const field: RegistrationField | undefined = code === 'INVALID_NAME' ? 'name'
        : code === 'INVALID_EMAIL' || code === 'EMAIL_ALREADY_REGISTERED' ? 'email'
        : code === 'INVALID_PASSWORD' ? 'password' : undefined;
      if (mode === 'register' && field) {
        if (code === 'EMAIL_ALREADY_REGISTERED') setDuplicateEmail(accountEmail(email));
        else setRegistrationErrors({ [field]: errorMessage(problem) });
        (form.elements.namedItem(field) as HTMLInputElement).focus();
      } else setError(errorMessage(problem));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const missingToken = mode === 'reset' && !token;
  const form = <>
    {missingToken && <Notice>Посилання неповне. Запитайте новий лист для відновлення.</Notice>}
    {status && <Notice success>{status}</Notice>}
    {!status && !missingToken && <>
      <noscript><Notice>Увімкніть JavaScript, щоб скористатися формою.</Notice></noscript>
      <form className="form" method="post" noValidate={mode === 'register'} onSubmit={submit}
        aria-busy={busy || !formReady} aria-labelledby="account-title">
        <fieldset className="auth-fields form" disabled={!formReady}>
          {mode === 'register' && <div className="field">
            <label htmlFor={nameId}>Ім’я</label>
            <input id={nameId} name="name" className="input" autoComplete="name" maxLength={60} required readOnly={busy} value={name}
              aria-invalid={Boolean(registrationErrors.name) || undefined}
              aria-describedby={registrationErrors.name ? nameErrorId : undefined}
              onChange={event => {
                const { value } = event.currentTarget;
                setName(value);
                if (registrationErrors.name) setRegistrationErrors(current => ({ ...current, name: nameIssue(value) }));
              }} />
            {registrationErrors.name && <span id={nameErrorId} className="field-error" role="alert">{registrationErrors.name}</span>}
          </div>}
          {mode !== 'reset' && <div className="field">
            <label htmlFor={emailId}>Електронна пошта</label>
            <input id={emailId} name="email" className="input" type="email" inputMode="email" autoComplete="email" maxLength={254} required readOnly={busy}
              value={email} aria-invalid={Boolean(emailError) || undefined} aria-describedby={emailError ? emailErrorId : undefined}
              onChange={event => {
                setEmail(event.currentTarget.value);
                if (emailError) {
                  const issue = emailIssue(event.currentTarget);
                  setRegistrationErrors(current => ({ ...current, email: issue }));
                }
              }} />
            {emailError && <span id={emailErrorId} className="field-error" role="alert">{emailError}</span>}
          </div>}
          {mode !== 'forgot' && <PasswordField value={password} onChange={value => {
            setPassword(value);
            setPasswordInvalid(false);
            if (registrationErrors.password) setRegistrationErrors(current => ({ ...current, password: passwordIssue(value) }));
          }} label={mode === 'reset' ? 'Новий пароль' : 'Пароль'} hint={newPassword ? passwordHint : undefined}
            error={registrationErrors.password} invalid={passwordInvalid} readOnly={busy}
            autoComplete={newPassword ? 'new-password' : 'current-password'} />}
          <Notice>{error}</Notice>
          <button type="submit" className="button button-primary" disabled={busy || registrationBlocked}>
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
  const formReady = useFormReady();
  const [entry, setEntry] = useState('');
  const [error, setError] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!formReady) return;
    const code = extractRoomCode(entry);
    if (!code) {
      setError('Перевірте код або вставте повне посилання на кімнату.');
      return;
    }
    router.push(roomPath(code));
  }

  return <form className={`form${compact ? ' compact-code' : ''}`} method="post" onSubmit={submit}
    aria-busy={!formReady} aria-labelledby={compact ? 'guest-entry-title' : 'join-title'}>
    <label className="field">Код або посилання
      <span className="input-with-icon">
        <Hash size={18} aria-hidden="true" />
        <input id={compact ? 'room-code' : undefined} className="input" name="room" autoComplete="off" spellCheck={false}
          required disabled={!formReady} value={entry}
          aria-invalid={Boolean(error)} onChange={event => { setEntry(event.target.value); setError(''); }} />
      </span>
    </label>
    <button type="submit" className={`button ${compact ? 'button-guest' : 'button-primary'}`} disabled={!formReady}>Далі <ArrowRight size={18} /></button>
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
