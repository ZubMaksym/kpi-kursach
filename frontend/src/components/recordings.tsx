'use client';

import { Download, Trash2, VideoOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { deleteRecording, downloadRecording, listRecordings, type LocalRecording } from '@/lib/recordings';
import { displayBytes, displayDate } from '@/lib/presentation';
import { useAccount } from './dashboard';
import { Modal } from './forms';
import { Loading, Notice } from './ui';

export function Recordings() {
  const { user } = useAccount();
  const [records, setRecords] = useState<LocalRecording[] | null>(null);
  const [error, setError] = useState('');
  const [selection, setSelection] = useState<LocalRecording | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let active = true;
    void listRecordings(user.id).then(result => {
      if (active) setRecords(result);
    }).catch(() => {
      if (active) setError('Не вдалося відкрити локальні записи в цьому браузері.');
    });
    return () => { active = false; };
  }, [user.id]);

  async function remove(record: LocalRecording) {
    setDeleting(true);
    setError('');
    try {
      await deleteRecording(record.id);
      setRecords(current => current?.filter(item => item.id !== record.id) ?? []);
      setSelection(null);
    } catch {
      setError('Не вдалося видалити запис. Спробуйте ще раз.');
      setSelection(null);
    } finally {
      setDeleting(false);
    }
  }

  return <>
    <header className="page-header dashboard-heading" data-enter><div><h1>Записи</h1><p className="subtitle">Збережені в цьому браузері</p></div></header>
    <section className="section-card meeting-section">
      <Notice>{error}</Notice>
      {records?.length ? <div className="table-scroll stack-wrapper"><table className="data-table stack-table recordings-table">
        <thead><tr><th scope="col">Конференція</th><th scope="col">Дата запису</th><th scope="col">Розмір</th><th scope="col" className="row-actions">Дії</th></tr></thead>
        <tbody>{records.map(record => <tr key={record.id}>
          <td className="row-label">{record.title}</td><td data-label="Дата запису">{displayDate(record.startedAt)}</td><td data-label="Розмір">{displayBytes(record.file.size)}</td>
          <td className="row-actions">
            <button className="button button-small button-outline" onClick={() => downloadRecording(record)}><Download size={15} /> Завантажити</button>
            <button className="button button-small button-danger-outline" onClick={() => setSelection(record)}
              aria-label={`Видалити запис ${record.title}`}><Trash2 size={15} /></button>
          </td>
        </tr>)}</tbody>
      </table></div> : records ? <div className="empty"><VideoOff /><h3>Ще немає записів</h3>
        <p>Після зупинки запису тут з’явиться відео конференції.</p></div> : !error && <Loading />}
    </section>
    {selection && <Modal title="Видалити локальний запис?" onClose={() => { if (!deleting) setSelection(null); }}>
      <div className="form"><p>{selection.title}</p><div className="actions actions-end">
        <button className="button" disabled={deleting} onClick={() => setSelection(null)}>Скасувати</button>
        <button className="button button-danger" disabled={deleting} onClick={() => void remove(selection)}>Видалити</button>
      </div></div>
    </Modal>}
  </>;
}
