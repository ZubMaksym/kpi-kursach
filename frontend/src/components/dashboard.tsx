'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowDownRight, ArrowRight, Calendar, CalendarPlus, History, House, LogIn, LogOut, Plus, Settings, Video } from 'lucide-react';
import { createContext, useContext, useEffect, useState } from 'react';
import { api, errorMessage, isUnauthorized, type RoomInfo, type User } from '@/lib/api';
import { displayDate, roomPath } from '@/lib/presentation';
import { Avatar, Brand, Loading, Notice, SkipLink } from './ui';
import { InvitationDialog } from './meeting-forms';

const AccountContext = createContext<{ user: User; setUser: (user: User) => void } | null>(null);

export function useAccount() {
  const context = useContext(AccountContext);
  if (!context) throw new Error('Контекст профілю недоступний.');
  return context;
}

const navigation = [
  { href: '/dashboard', text: 'Головна', icon: House },
  { href: '/dashboard/meetings', text: 'Мої зустрічі', icon: Calendar },
  { href: '/dashboard/history', text: 'Історія', icon: History },
  { href: '/dashboard/recordings', text: 'Записи', icon: Video },
  { href: '/dashboard/profile', text: 'Налаштування', icon: Settings },
];

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    const controller = new AbortController();
    void api.me(controller.signal).then(setUser).catch(problem => {
      if (controller.signal.aborted) return;
      if (isUnauthorized(problem)) router.replace('/');
      else setError(errorMessage(problem));
    });
    return () => controller.abort();
  }, [retry, router]);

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
    {error ? <section className="card center-card form">
      <Notice>{error}</Notice>
      <button className="button" onClick={() => { setError(''); setRetry(value => value + 1); }}>Спробувати ще раз</button>
    </section> : <Loading label="Відкриваємо особистий кабінет…" />}
  </main>;

  return <AccountContext value={{ user, setUser }}>
    <div className="dashboard">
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

function formatStart(room: RoomInfo) {
  return room.startsAt ? displayDate(room.startsAt) : 'Швидка зустріч';
}

export function DashboardMeetings({ view }: { view: View }) {
  const router = useRouter();
  const [rooms, setRooms] = useState<RoomInfo[] | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [invite, setInvite] = useState<{ room: RoomInfo; trigger: HTMLButtonElement } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void api.listRooms(controller.signal).then(setRooms).catch(problem => {
      if (controller.signal.aborted) return;
      if (isUnauthorized(problem)) router.replace('/');
      else setError(errorMessage(problem));
    });
    return () => controller.abort();
  }, [retry, router]);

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
      {error ? <div className="form">
        <Notice>{error}</Notice>
        <button className="button button-outline" onClick={() => { setError(''); setRetry(value => value + 1); }}>Повторити запит</button>
      </div> : !rooms ? <Loading label="Завантажуємо зустрічі…" /> : list.length ? <div className="table-scroll stack-wrapper">
        <table className={`data-table stack-table meetings-table${view === 'history' ? ' history-table' : ''}`}>
          <thead><tr><th scope="col">Назва конференції</th><th scope="col">{view === 'history' ? 'Завершено' : 'Дата та час'}</th>
            <th scope="col">Код</th>{view !== 'history' && <th scope="col" className="row-actions">Дії</th>}</tr></thead>
          <tbody>{list.map(room => <tr key={room.code}>
            <td className="row-label">{room.title}</td>
            <td data-label={view === 'history' ? 'Завершено' : 'Дата та час'}>{view === 'history' && room.endedAt ? displayDate(room.endedAt) : formatStart(room)}</td>
            <td data-label="Код"><code className="room-id">{room.code}</code></td>
            {view !== 'history' && <td className="row-actions"><div className="actions actions-end">
              {room.isHost && <button className="button button-small button-outline" onClick={event => setInvite({ room, trigger: event.currentTarget })}>Запросити<span className="sr-only"> до {room.title}</span></button>}
              <Link className="button button-small join-row" href={roomPath(room.code)}>Приєднатися <ArrowRight size={16} /><span className="sr-only"> до {room.title}</span></Link>
            </div></td>}
          </tr>)}</tbody>
        </table>
      </div> : <div className="empty">
        {view === 'history' ? <History /> : <ArrowDownRight />}
        <h3>{view === 'history' ? 'Історія порожня' : 'Немає майбутніх зустрічей'}</h3>
        <p>{view === 'history' ? 'Тут з’являться завершені зустрічі.' : 'Створіть швидку зустріч або заплануйте її на зручний час.'}</p>
      </div>}
    </section>
    {invite && <InvitationDialog room={invite.room} returnFocus={invite.trigger} onClose={() => setInvite(null)} />}
  </>;
}
