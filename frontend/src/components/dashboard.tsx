'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Calendar, CalendarClock, CalendarPlus, ClipboardList, History, House, LogOut, Settings, Video, VideoOff } from 'lucide-react';
import { createContext, useContext, useEffect, useState } from 'react';
import { api, errorMessage, isUnauthorized, type RoomInfo, type User } from '@/lib/api';
import { displayDate, roomPath } from '@/lib/presentation';
import { Avatar, Brand, Loading, Notice } from './ui';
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

  if (!user) return <main className="center-main">
    {error ? <section className="card center-card form">
      <Notice>{error}</Notice>
      <button className="button" onClick={() => { setError(''); setRetry(value => value + 1); }}>Спробувати ще раз</button>
    </section> : <Loading label="Відкриваємо особистий кабінет…" />}
  </main>;

  return <AccountContext value={{ user, setUser }}>
    <div className="dashboard">
      <aside className="sidebar">
        <Brand href="/dashboard" />
        <nav className="sidebar-nav" aria-label="Особистий кабінет">
          {navigation.map(({ href, text, icon: Icon }) => <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}>
            <Icon size={18} />{text}
          </Link>)}
        </nav>
        <div className="sidebar-account">
          <div className="account-summary">
            <Avatar name={user.name} url={user.avatarUrl} />
            <div><strong title={user.name}>{user.name}</strong><small title={user.email}>{user.email}</small></div>
          </div>
          <button className="button button-outline button-small" disabled={signingOut} onClick={() => void logout()}>
            <LogOut size={16} /> {signingOut ? 'Вихід…' : 'Вийти'}
          </button>
        </div>
      </aside>
      <main className="dash-main"><Notice>{error}</Notice>{children}</main>
    </div>
  </AccountContext>;
}

type View = 'overview' | 'meetings' | 'history';

function formatStart(room: RoomInfo) {
  return room.startsAt ? displayDate(room.startsAt) : 'Швидка зустріч';
}

export function DashboardMeetings({ view }: { view: View }) {
  const { user } = useAccount();
  const router = useRouter();
  const [rooms, setRooms] = useState<RoomInfo[] | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [invite, setInvite] = useState<RoomInfo | null>(null);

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
  const title = view === 'overview' ? `Вітаємо, ${user.name}!` : view === 'history' ? 'Історія зустрічей' : 'Мої зустрічі';
  const tableTitle = view === 'history' ? 'Завершені зустрічі' : 'Майбутні заходи';
  const stats = [
    { label: 'Заплановано', value: scheduled.length, icon: CalendarClock },
    { label: 'Швидкі зустрічі', value: current.length - scheduled.length, icon: Video },
    { label: 'Завершено', value: completed.length, icon: ClipboardList },
  ];

  return <>
    <header className="page-header">
      <div><h1>{title}</h1>{view === 'overview' && <p className="subtitle">Особистий кабінет</p>}</div>
      {view !== 'history' && <Link className="button button-outline" href="/join"><Video size={17} /> Приєднатися за кодом</Link>}
    </header>
    {view === 'overview' && rooms && <section className="stats" aria-label="Статистика зустрічей">
      {stats.map(({ label, value, icon: Icon }) => <div className="card stat-card" key={label}>
        <span className="stat-label"><Icon size={18} />{label}</span><strong>{value}</strong>
      </div>)}
    </section>}
    {view !== 'history' && <div className="quick-actions">
      <Link className="button button-primary" href="/dashboard/quick"><Video size={19} /> Створити швидку зустріч</Link>
      <Link className="button button-outline" href="/dashboard/schedule"><CalendarPlus size={19} /> Запланувати конференцію</Link>
    </div>}
    <section className="card section-card" aria-labelledby="meetings-title">
      <h2 id="meetings-title">{tableTitle}</h2>
      {error ? <div className="form">
        <Notice>{error}</Notice>
        <button className="button button-outline" onClick={() => { setError(''); setRetry(value => value + 1); }}>Повторити запит</button>
      </div> : !rooms ? <Loading label="Завантажуємо зустрічі…" /> : list.length ? <div className="table-scroll stack-wrapper">
        <table className="data-table stack-table">
          <thead><tr><th scope="col">Назва конференції</th><th scope="col">{view === 'history' ? 'Завершено' : 'Дата та час'}</th>
            <th scope="col">Код</th>{view !== 'history' && <th scope="col" className="row-actions">Дії</th>}</tr></thead>
          <tbody>{list.map(room => <tr key={room.code}>
            <td className="row-label">{room.title}</td>
            <td data-label={view === 'history' ? 'Завершено' : 'Дата та час'}>{view === 'history' && room.endedAt ? displayDate(room.endedAt) : formatStart(room)}</td>
            <td data-label="Код"><span className="pill">{room.code}</span></td>
            {view !== 'history' && <td className="row-actions">
              {room.isHost && <button className="button button-small button-outline" onClick={() => setInvite(room)}>Запросити<span className="sr-only"> до {room.title}</span></button>}
              <Link className="button button-small button-primary" href={roomPath(room.code)}>Приєднатися<span className="sr-only"> до {room.title}</span></Link>
            </td>}
          </tr>)}</tbody>
        </table>
      </div> : <div className="empty">
        {view === 'history' ? <History /> : <VideoOff />}
        <h3>{view === 'history' ? 'Історія порожня' : 'Немає майбутніх зустрічей'}</h3>
        <p>{view === 'history' ? 'Тут з’являться завершені зустрічі.' : 'Створіть швидку зустріч або заплануйте її на зручний час.'}</p>
      </div>}
    </section>
    {invite && <InvitationDialog room={invite} onClose={() => setInvite(null)} />}
  </>;
}
