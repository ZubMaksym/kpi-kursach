'use client';

import { LockKeyhole, LockKeyholeOpen, MicOff } from 'lucide-react';
import { useState } from 'react';
import { errorMessage, type Participant } from '@/lib/api';
import { Modal } from '@/components/forms';
import { Avatar, Notice } from '@/components/ui';
import { type Commands, type SendCommand } from './use-signal';

function MediaStatus({ enabled }: { enabled: boolean }) {
  return <span className={`pill ${enabled ? 'pill-green' : 'pill-red'}`}>{enabled ? 'Увімкнено' : 'Вимкнено'}</span>;
}

export function ModeratorPanel({ participants, self, isHost, locked, ready, send, onClose }: {
  participants: Participant[];
  self: string;
  isHost: boolean;
  locked: boolean;
  ready: boolean;
  send: SendCommand;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<Participant | null>(null);
  const [status, setStatus] = useState('');
  const disabled = busy || !ready;

  async function perform<Event extends keyof Commands>(event: Event, payload: Commands[Event], status?: string) {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await send(event, payload);
      if (status) setStatus(status);
      if (event === 'moderation:kick') setConfirm(null);
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setBusy(false);
    }
  }

  return <Modal title={isHost ? 'Панель керування учасниками' : 'Учасники зустрічі'} className="moderator-dialog" onClose={onClose}>
    <div className="form">
      <p className="muted" role="status">Учасників у мережі · {participants.length}</p>
      {isHost && <div className="actions">
        <button className="button button-outline" disabled={disabled || !participants.some(member => !member.isHost && member.mic)}
          onClick={() => void perform('moderation:mute-all', {})}><MicOff size={17} /> Вимкнути мікрофони всім</button>
        <button className="button button-outline" disabled={disabled} onClick={() => void perform('moderation:lock', { locked: !locked })}>
          {locked ? <LockKeyholeOpen size={17} /> : <LockKeyhole size={17} />}
          {locked ? 'Розблокувати вхід' : 'Заблокувати вхід'}
        </button>
      </div>}
      <Notice>{error}</Notice><Notice success>{status}</Notice>
      {confirm && <div className="preferences">
        <p>Видалити учасника {confirm.name} із зустрічі?</p>
        <div className="actions">
          <button className="button button-small" disabled={busy} onClick={() => setConfirm(null)}>Скасувати</button>
          <button className="button button-danger button-small" disabled={disabled} onClick={() => void perform('moderation:kick', { id: confirm.id })}>Підтвердити видалення</button>
        </div>
      </div>}
    </div>
    <div className="table-scroll stack-wrapper"><table className="data-table stack-table">
      <thead><tr><th scope="col">Ім’я</th><th scope="col">Мікрофон</th><th scope="col">Камера</th>
        {isHost && <th scope="col" className="row-actions">Дії адміністратора</th>}</tr></thead>
      <tbody>{participants.map(member => <tr key={member.id}>
        <td className="row-label"><span className="participant-name"><Avatar name={member.name} />
          <span>{member.name}{member.id === self ? ' (Ви)' : ''}{member.isHost && <small>Організатор</small>}</span>
        </span></td>
        <td data-label="Мікрофон"><MediaStatus enabled={member.mic} /></td>
        <td data-label="Камера"><MediaStatus enabled={member.camera} /></td>
        {isHost && <td className="row-actions">{member.isHost ? '—' : <div className="actions actions-end">
          <button className="button button-outline button-small" disabled={disabled} onClick={() => member.mic
            ? void perform('moderation:mute', { id: member.id, source: 'mic' })
            : void perform('moderation:request-unmute', { id: member.id }, `Запит надіслано учаснику ${member.name}.`)}>
            {member.mic ? 'Вимкнути звук' : 'Запросити звук'}<span className="sr-only"> · {member.name}</span>
          </button>
          {member.camera && <button className="button button-outline button-small" disabled={disabled}
            onClick={() => void perform('moderation:mute', { id: member.id, source: 'camera' })}>
            Вимкнути камеру<span className="sr-only"> · {member.name}</span>
          </button>}
          <button className="button button-danger-outline button-small" disabled={disabled} onClick={() => setConfirm(member)}>
            Видалити<span className="sr-only"> · {member.name}</span>
          </button>
        </div>}</td>}
      </tr>)}</tbody>
    </table></div>
  </Modal>;
}
