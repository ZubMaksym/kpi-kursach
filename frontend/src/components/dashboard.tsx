'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowDownRight, ArrowRight, Calendar, CalendarPlus, History, House, LogIn, LogOut, Plus, Settings, Video } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage, isSessionConflict, isUnauthorized, sessionChangedMessage, type RoomInfo, type User } from '@/lib/api';
import { displayDate, displayMeetingRange, roomPath, scheduledEnd } from '@/lib/presentation';
import { observeSessionRecheck } from '@/lib/session-events';
import { AccountContext, useAccount } from './account-context';
import { Avatar, Brand, Loading, Notice, SkipLink } from './ui';
import { InvitationDialog } from './meeting-forms';
import { Modal } from './forms';

const navigation = [
  { href: '/dashboard', text: 'Головна', icon: House },
  { href: '/dashboard/meetings', text: 'Мої зустрічі', icon: Calendar },
  { href: '/dashboard/history', text: 'Історія', icon: History },
  { href: '/dashboard/recordings', text: 'Записи', icon: Video },
  { href: '/dashboard/profile', text: 'Налаштування', icon: Settings },
];

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [sessionError, setSessionError] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const expected = useRef<string | null>(null);
  const conflicted = useRef(false);

  const invalidateSession = useCallback(() => {
    conflicted.current = true;
    setUser(null);
    setChecking(false);
    setSessionError(sessionChangedMessage);
  }, []);

  useEffect(() => {
    let pending: AbortController | undefined;
    async function check() {
      if (conflicted.current) return;
      pending?.abort();
      const request = new AbortController();
      pending = request;
      setChecking(true);
      try {
        const current = await api.currentSession(request.signal);
        if (request.signal.aborted || conflicted.current) return;
        if (expected.current && current?.id !== expected.current) {
          invalidateSession();
          return;
        }
        if (!current) {
          router.replace('/');
          return;
        }
        expected.current = current.id;
        setSessionError('');
        setUser(current);
      } catch (problem) {
        if (request.signal.aborted || conflicted.current) return;
        setUser(null);
        setSessionError(errorMessage(problem));
      } finally {
        if (!request.signal.aborted) setChecking(false);
      }
    }
    const unsubscribe = observeSessionRecheck(() => void check());
    void check();
    return () => { pending?.abort(); unsubscribe(); };
  }, [invalidateSession, retry, router]);

  function reloadAccount() {
    expected.current = null;
    conflicted.current = false;
    setChecking(true);
    setSessionError('');
    setRetry(value => value + 1);
  }

  async function logout() {
    setSigningOut(true);
    setError('');
    try {
      await api.logout();
      setUser(null);
      router.replace('/');
    } catch (problem) {
      setError(errorMessage(problem));
      setSigningOut(false);
    }
  }

  if (!user) return <main id="main" tabIndex={-1} className="center-main">
    {sessionError && !checking ? <section className="card center-card form">
      <Notice>{sessionError}</Notice>
      <button className="button" onClick={reloadAccount}>Оновити дані</button>
    </section> : <Loading label="Відкриваємо особистий кабінет…" />}
  </main>;

  return <AccountContext value={{ user, invalidateSession, setUser: updated => {
    if (!conflicted.current && expected.current === updated.id) setUser(updated);
  } }}>
    {checking && <Loading label="Перевіряємо обліковий запис…" />}
    <div className="dashboard" hidden={checking}>
      <header className="desk-header"><SkipLink /><div className="wrap desk-header-inner">
        <Brand href="/dashboard" />
        <nav className="desk-nav" aria-label="Особистий кабінет">
          {navigation.map(({ href, text, icon: Icon }) => <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}>
            <Icon size={18} />{text}
          </Link>)}
        </nav>
        <div className="desk-account">
          <div className="account-summary">
            <Avatar name={user.name} url={user.avatarUrl} />
            <div><strong title={user.name}>{user.name}</strong><small title={user.email}>{user.email}</small></div>
          </div>
          <button className="button button-outline button-small" disabled={signingOut} onClick={() => void logout()}>
            <LogOut size={16} /> {signingOut ? 'Вихід…' : 'Вийти'}
          </button>
        </div>
      </div></header>
      <main id="main" tabIndex={-1} className="wrap dash-main"><Notice>{error}</Notice>{children}</main>
    </div>
  </AccountContext>;
}

type View = 'overview' | 'meetings' | 'history';

function roomActionLabel({ startsAt, endedAt }: RoomInfo) {
  return startsAt && !endedAt ? 'Скасувати зустріч' : 'Видалити';
}

export function DashboardMeetings({ view }: { view: View }) {
  const { user, invalidateSession } = useAccount();
  const [rooms, setRooms] = useState<RoomInfo[] | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [invite, setInvite] = useState<{ room: RoomInfo; trigger: HTMLButtonElement } | null>(null);
  const [removal, setRemoval] = useState<{ room: RoomInfo; trigger: HTMLButtonElement } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removalError, setRemovalError] = useState('');
  const [removalStatus, setRemovalStatus] = useState('');
  const deletedRooms = useRef(new Set<string>());

  useEffect(() => {
    let request: AbortController | undefined;
    let timer: number | undefined;
    let lastSnapshot: RoomInfo[] | undefined;

    function scheduleRefresh() {
      if (document.visibilityState !== 'visible' || !lastSnapshot) return;
      let nextEnd = Infinity;
      for (const room of lastSnapshot) {
        if (room.startsAt && !room.endedAt && !deletedRooms.current.has(room.code)) {
          nextEnd = Math.min(nextEnd, Date.parse(scheduledEnd(room.startsAt, room.endsAt)));
        }
      }
      if (!Number.isFinite(nextEnd)) return;
      // Give the server time to confirm the transition and allow for clock differences.
      timer = window.setTimeout(refresh, Math.min(2_147_483_647, Math.max(4000, nextEnd - Date.now())));
    }

    function refresh() {
      window.clearTimeout(timer);
      request?.abort();
      const controller = new AbortController();
      request = controller;
      void api.listRooms(controller.signal).then(next => {
        if (controller.signal.aborted) return;
        lastSnapshot = next.filter(room => !deletedRooms.current.has(room.code));
        setRooms(lastSnapshot);
        setError('');
        scheduleRefresh();
      }).catch(problem => {
        if (controller.signal.aborted) return;
        if (isUnauthorized(problem)) {
          invalidateSession();
          return;
        }
        if (!lastSnapshot) setError(errorMessage(problem));
        scheduleRefresh();
      });
    }

    function visibilityChanged() {
      if (document.visibilityState === 'visible') refresh();
      else window.clearTimeout(timer);
    }

    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('pageshow', visibilityChanged);
    refresh();
    return () => {
      request?.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('pageshow', visibilityChanged);
    };
  }, [invalidateSession, retry]);

  const current = (rooms ?? []).filter(room => !room.endedAt).sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? ''));
  const scheduled = current.filter(room => room.startsAt);
  const completed = (rooms ?? []).filter(room => room.endedAt).sort((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? ''));
  const list = view === 'history' ? completed : current;
  const title = view === 'overview' ? 'Кабінет' : view === 'history' ? 'Історія зустрічей' : 'Мої зустрічі';
  const tableTitle = view === 'history' ? 'Завершені зустрічі' : 'Заплановані й відкриті зустрічі';
  const stats = [
    { label: 'Заплановано', value: scheduled.length },
    { label: 'Швидкі зустрічі', value: current.length - scheduled.length },
    { label: 'Завершено', value: completed.length },
  ];

  async function removeRoom() {
    if (!removal || removing) return;
    const target = removal.room;
    setRemoving(true);
    setRemovalError('');
    setRemovalStatus('');
    try {
      await api.deleteRoom(user.id, target.code);
      deletedRooms.current.add(target.code);
      setRooms(previous => previous?.filter(room => room.code !== target.code) ?? null);
      setRemoval(null);
      setRemovalStatus(target.startsAt && !target.endedAt ? 'Зустріч скасовано.' : 'Зустріч видалено.');
    } catch (problem) {
      if (isUnauthorized(problem) || isSessionConflict(problem)) invalidateSession();
      else setRemovalError(errorMessage(problem));
    } finally {
      setRemoving(false);
    }
  }

  return <>
    <header className="page-header dashboard-heading" data-enter>
      <h1>{title}</h1>
      {view !== 'history' && <div className="quick-actions">
        <Link className="button button-primary" href="/dashboard/quick"><Plus size={19} /> Створити швидку зустріч</Link>
        <Link className="button button-outline" href="/dashboard/schedule"><CalendarPlus size={18} /> Запланувати конференцію</Link>
      </div>}
    </header>
    {view === 'overview' && rooms && <dl className="stats" aria-label="Статистика зустрічей">
      {stats.map(({ label, value }) => <div className="stat" key={label}>
        <dt>{label}</dt><dd>{value}</dd>
      </div>)}
    </dl>}
    <section className="section-card meeting-section" aria-labelledby="meetings-title">
      <div className="section-head">
        <h2 id="meetings-title">{tableTitle}</h2>
        {view !== 'history' && <Link className="text-link" href="/join"><LogIn size={17} /> Приєднатися за кодом</Link>}
      </div>
      <Notice success>{removalStatus}</Notice>
      {error ? <div className="form">
        <Notice>{error}</Notice>
        <button className="button button-outline" onClick={() => { setError(''); setRetry(value => value + 1); }}>Повторити запит</button>
      </div> : !rooms ? <Loading label="Завантажуємо зустрічі…" /> : list.length ? <div className="table-scroll stack-wrapper">
        <table className={`data-table stack-table meetings-table${view === 'history' ? ' history-table' : ''}`}>
          <thead><tr><th scope="col">Назва конференції</th><th scope="col">Дата та час</th>
            <th scope="col">Код</th><th scope="col" className="row-actions">Дії</th></tr></thead>
          <tbody>{list.map(room => <tr key={room.code}>
            <td className="row-label">{room.title}</td>
            <td data-label="Дата та час">
              {room.startsAt ? displayMeetingRange(room.startsAt, room.endsAt) : 'Швидка зустріч'}
              {view === 'history' && room.endedAt && <div className="hint">Фактичне завершення · {displayDate(room.endedAt)}</div>}
            </td>
            <td data-label="Код"><code className="room-id">{room.code}</code></td>
            <td className="row-actions"><div className="actions actions-end">
              {view !== 'history' && <>
                {room.isHost && <button className="button button-small button-outline" onClick={event => setInvite({ room, trigger: event.currentTarget })}>Запросити<span className="sr-only"> до {room.title}</span></button>}
                <Link className="button button-small join-row" href={roomPath(room.code)}>Приєднатися <ArrowRight size={16} /><span className="sr-only"> до {room.title}</span></Link>
              </>}
              {room.isHost && <button className="button button-small button-danger-outline" onClick={event => {
                setRemovalError('');
                setRemoval({ room, trigger: event.currentTarget });
              }}>{roomActionLabel(room)}<span className="sr-only"> «{room.title}»</span></button>}
            </div></td>
          </tr>)}</tbody>
        </table>
      </div> : <div className="empty">
        {view === 'history' ? <History /> : <ArrowDownRight />}
        <h3>{view === 'history' ? 'Історія порожня' : 'Немає майбутніх зустрічей'}</h3>
        <p>{view === 'history' ? 'Тут з’являться завершені зустрічі.' : 'Створіть швидку зустріч або заплануйте її на зручний час.'}</p>
      </div>}
    </section>
    {invite && <InvitationDialog room={invite.room} expectedUserId={user.id} returnFocus={invite.trigger} onClose={() => setInvite(null)} />}
    {removal && <Modal title={`${roomActionLabel(removal.room)}?`} returnFocus={removal.trigger}
      onClose={() => { if (!removing) setRemoval(null); }}>
      <div className="form">
        <p><strong>{removal.room.title}</strong></p>
        <p className="muted">{removal.room.endedAt
          ? 'Зустріч зникне з історії, а її код і посилання втратять чинність. Локальні записи залишаться в розділі «Записи».'
          : 'Код і посилання втратять чинність. Для підключених учасників зустріч завершиться.'}</p>
        <Notice>{removalError}</Notice>
        <div className="actions actions-end">
          <button className="button button-outline" disabled={removing} onClick={() => setRemoval(null)}>Залишити зустріч</button>
          <button className="button button-danger" disabled={removing} onClick={() => void removeRoom()}>
            {removing ? 'Зачекайте…' : roomActionLabel(removal.room)}
          </button>
        </div>
      </div>
    </Modal>}
  </>;
}
