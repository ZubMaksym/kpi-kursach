'use client';

import { Download, Trash2, VideoOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiError, errorMessage, isSessionConflict } from '@/lib/api';
import { deleteRecording, downloadSavedRecording, listRecordings, type RecordingSummary } from '@/lib/recordings';
import { displayBytes, displayDate } from '@/lib/presentation';
import { useAccount } from './account-context';
import { Modal } from './forms';
import { Loading, Notice } from './ui';

export function Recordings() {
  const { user, invalidateSession } = useAccount();
  const [records, setRecords] = useState<RecordingSummary[] | null>(null);
  const [error, setError] = useState('');
  const [selection, setSelection] = useState<RecordingSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const action = useRef<AbortController | null>(null);

  useEffect(() => {
    const request = new AbortController();
    void listRecordings(user.id, request.signal).then(result => {
      if (!request.signal.aborted) setRecords(result);
    }).catch(problem => {
      if (request.signal.aborted) return;
      if (isSessionConflict(problem)) invalidateSession();
      else setError(problem instanceof ApiError ? errorMessage(problem) : 'Не вдалося відкрити локальні записи.');
    });
    return () => { request.abort(); action.current?.abort(); };
  }, [invalidateSession, retry, user.id]);

  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    if (action.current) return;
    const request = new AbortController();
    action.current = request;
    setBusy(true);
    setError('');
    try {
      await operation(request.signal);
    } catch (problem) {
      if (request.signal.aborted) return;
      if (isSessionConflict(problem)) invalidateSession();
      else {
        setError(errorMessage(problem));
        if (problem instanceof ApiError) setRecords(null);
      }
    } finally {
      action.current = null;
      if (!request.signal.aborted) {
        setSelection(null);
        setBusy(false);
      }
    }
  }

  return <>
    <header className="page-header dashboard-heading" data-enter><div><h1>Записи</h1><p className="subtitle">Збережені в цьому браузері</p></div></header>
    <section className="section-card meeting-section">
      <Notice>{error}</Notice>
      {records?.length ? <div className="table-scroll stack-wrapper"><table className="data-table stack-table recordings-table">
        <thead><tr><th scope="col">Конференція</th><th scope="col">Дата запису</th><th scope="col">Розмір</th><th scope="col" className="row-actions">Дії</th></tr></thead>
        <tbody>{records.map(record => <tr key={record.id}>
          <td className="row-label">{record.title}</td><td data-label="Дата запису">{displayDate(record.startedAt)}</td><td data-label="Розмір">{displayBytes(record.size)}</td>
          <td className="row-actions">
            <button className="button button-small button-outline" disabled={busy}
              onClick={() => void run(signal => downloadSavedRecording(record.id, user.id, signal))}><Download size={15} /> Завантажити</button>
            <button className="button button-small button-danger-outline" disabled={busy} onClick={() => setSelection(record)}
              aria-label={`Видалити запис ${record.title}`}><Trash2 size={15} /></button>
          </td>
        </tr>)}</tbody>
      </table></div> : records ? <div className="empty"><VideoOff /><h3>Ще немає записів</h3>
        <p>Після зупинки запису тут з’явиться відео конференції.</p></div> : error
        ? <div className="actions"><button className="button button-outline" onClick={() => {
          setError('');
          setRetry(value => value + 1);
        }}>Повторити перевірку</button></div>
        : <Loading />}
    </section>
    {selection && <Modal title="Видалити локальний запис?" onClose={() => { if (!busy) setSelection(null); }}>
      <div className="form"><p>{selection.title}</p><div className="actions actions-end">
        <button className="button" disabled={busy} onClick={() => setSelection(null)}>Скасувати</button>
        <button className="button button-danger" disabled={busy} onClick={() => void run(async signal => {
          await deleteRecording(selection.id, user.id, signal);
          if (!signal.aborted) setRecords(current => current?.filter(item => item.id !== selection.id) ?? []);
        })}>Видалити</button>
      </div></div>
    </Modal>}
  </>;
}
