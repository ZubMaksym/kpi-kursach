'use client';

import { useEffect, useState } from 'react';
import { api, isSessionConflict, isUnauthorized, type RoomInfo, type RoomStats } from '@/lib/api';
import { countRecordings } from '@/lib/recordings';
import { summarizeRoomSchedule } from '@/lib/presentation';
import { useAccount } from './account-context';

const hours = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2 });

function attendedHours(seconds: number) {
  const value = seconds / 3600;
  return value > 0 && value < 0.01 ? `<${hours.format(0.01)}` : hours.format(value);
}

export function DashboardStats({ list }: { list: RoomInfo[] | null }) {
  const { user, invalidateSession } = useAccount();
  const [rooms, setRooms] = useState<RoomStats>();
  const [recordings, setRecordings] = useState<number>();
  const [roomError, setRoomError] = useState(false);
  const [recordingError, setRecordingError] = useState(false);

  useEffect(() => {
    let pending: AbortController | undefined;
    function refresh() {
      pending?.abort();
      const request = new AbortController();
      pending = request;
      const { signal } = request;

      void api.roomStats(signal).then(stats => {
        if (signal.aborted) return;
        setRooms(stats);
        setRoomError(false);
      }).catch(problem => {
        if (signal.aborted) return;
        if (isUnauthorized(problem) || isSessionConflict(problem)) invalidateSession();
        else setRoomError(true);
      });

      void countRecordings(user.id, signal).then(count => {
        if (signal.aborted) return;
        setRecordings(count);
        setRecordingError(false);
      }).catch(problem => {
        if (signal.aborted) return;
        if (isUnauthorized(problem) || isSessionConflict(problem)) invalidateSession();
        else setRecordingError(true);
      });
    }

    function refreshWhenVisible() {
      if (document.visibilityState === 'visible') refresh();
    }

    refresh();
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      pending?.abort();
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [invalidateSession, user.id]);

  const totals = list && summarizeRoomSchedule(list);

  return <div className="form">
    <dl className="stats" aria-label="Статистика зустрічей"
      aria-busy={(!rooms && !roomError) || (recordings === undefined && !recordingError)}>
      <div className="stat"><dt>Години у зустрічах</dt><dd>{rooms ? attendedHours(rooms.attendedSeconds) : '—'}</dd></div>
      <div className="stat"><dt>Проведені інтерв’ю</dt><dd>{rooms?.hostedInterviews ?? '—'}</dd></div>
      <div className="stat"><dt>Локальні записи</dt><dd>{recordings ?? '—'}</dd></div>
    </dl>
    {totals && <>
      <dl className="stats" aria-label="Стан зустрічей">
        <div className="stat"><dt>Заплановано</dt><dd>{totals.scheduled}</dd></div>
        <div className="stat"><dt>Швидкі зустрічі</dt><dd>{totals.quick}</dd></div>
        <div className="stat"><dt>Завершено</dt><dd>{totals.completed}</dd></div>
      </dl>
      <p className="hint">За розкладом сьогодні · <strong>{totals.today}</strong></p>
    </>}
    {(roomError || recordingError) && <p className="hint" role="status">
      {roomError && recordingError ? 'Не вдалося оновити статистику.'
        : roomError ? 'Не вдалося оновити статистику зустрічей.' : 'Не вдалося перевірити записи в цьому браузері.'}
    </p>}
  </div>;
}
