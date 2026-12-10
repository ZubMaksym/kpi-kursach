'use client';

import { useRouter } from 'next/navigation';
import { Save, Upload } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, errorMessage, isSessionConflict, isUnauthorized } from '@/lib/api';
import { useAccount } from './account-context';
import { Modal, PasswordField } from './forms';
import { Avatar, Notice } from './ui';
import { ProfileCalendar, ProfileEmailVerification, type CalendarCallback } from './profile-integrations';

export function Profile({ calendar }: { calendar?: CalendarCallback }) {
  const { user, setUser, invalidateSession } = useAccount();
  const [name, setName] = useState(user.name);
  const [file, setFile] = useState<File | null>(null);
  const [fileVersion, setFileVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [showDelete, setShowDelete] = useState(false);

  function report(problem: unknown) {
    if (isUnauthorized(problem) || isSessionConflict(problem)) invalidateSession();
    else setError(errorMessage(problem));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) {
      setError('Введіть ім’я.');
      return;
    }
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const updated = await api.updateProfile(user.id, name.trim());
      setUser(updated);
      setName(updated.name);
      setStatus('Ім’я збережено.');
    } catch (problem) {
      report(problem);
    } finally {
      setBusy(false);
    }
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    setStatus('');
    if (file.size > 2 * 1024 ** 2 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Виберіть файл PNG, JPEG або WebP розміром до 2 МБ.');
      return;
    }
    setError('');
    setSavingAvatar(true);
    try {
      setUser(await api.uploadAvatar(user.id, file));
      setFile(null);
      setFileVersion(value => value + 1);
      setStatus('Аватар оновлено.');
    } catch (problem) {
      report(problem);
    } finally {
      setSavingAvatar(false);
    }
  }

  return <div className="editor-layout profile-layout" data-enter>
    <header className="editor-title"><h1>Налаштування профілю</h1>
      <div className="profile-details"><Avatar size="large" name={user.name} url={user.avatarUrl} />
        <div><h2>{user.name}</h2><p className="muted">{user.email}</p></div>
      </div>
    </header>
    <section className="section-card form-card">
      <Notice>{error}</Notice><Notice success>{status}</Notice>
      <form className="form" onSubmit={save}>
        <label className="field">Ім’я
          <input className="input" name="name" value={name} required autoComplete="name" maxLength={60}
            onChange={event => setName(event.target.value)} /></label>
        <div className="actions"><button className="button button-primary" disabled={busy || savingAvatar || name.trim() === user.name}>
          <Save size={17} /> {busy ? 'Зберігаємо…' : 'Зберегти ім’я'}
        </button></div>
      </form>
      <form className="form" onSubmit={upload}>
        <label className="field">Аватар
          <input key={fileVersion} className="input" type="file" name="file" accept="image/png,image/jpeg,image/webp"
            onChange={event => setFile(event.target.files?.[0] ?? null)} />
          <span className="hint">PNG, JPEG або WebP до 2 МБ.</span>
        </label>
        <div className="actions"><button className="button button-outline" disabled={!file || busy || savingAvatar}>
          <Upload size={17} /> {savingAvatar ? 'Завантажуємо…' : 'Оновити аватар'}
        </button></div>
      </form>
      <ProfileEmailVerification key={user.id} />
      <ProfileCalendar key={`${user.id}:${calendar ?? ''}`} callback={calendar} />
      <div className="actions profile-danger"><button className="button button-danger-outline" onClick={() => setShowDelete(true)}>Видалити профіль</button></div>
    </section>
    {showDelete && <DeleteProfileDialog onClose={() => setShowDelete(false)} />}
  </div>;
}

function DeleteProfileDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { user, invalidateSession } = useAccount();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.deleteProfile(user.id, password);
      router.replace('/');
    } catch (problem) {
      if (isUnauthorized(problem) || isSessionConflict(problem)) invalidateSession();
      else setError(errorMessage(problem));
      setBusy(false);
    }
  }

  return <Modal title="Видалити профіль?" onClose={() => { if (!busy) onClose(); }}>
    <form className="form" method="post" onSubmit={submit}>
      <p className="subtitle">Введіть пароль, щоб назавжди видалити обліковий запис.</p>
      <PasswordField value={password} onChange={setPassword} />
      <Notice>{error}</Notice>
      <div className="actions actions-end">
        <button className="button" type="button" disabled={busy} onClick={onClose}>Скасувати</button>
        <button className="button button-danger" disabled={busy}>{busy ? 'Видаляємо…' : 'Видалити профіль'}</button>
      </div>
    </form>
  </Modal>;
}
