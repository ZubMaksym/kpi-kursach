'use client';

import { Hand, LockKeyhole, LockKeyholeOpen, MicOff } from 'lucide-react';
import { useState } from 'react';
import { errorMessage, type MediaSource, type Participant } from '@/lib/api';
import { canModerateParticipant, meetingRoleName } from '@/lib/presentation';
import { Modal } from '@/components/forms';
import { Avatar, Notice } from '@/components/ui';
import { type Commands, type SendCommand } from './use-signal';

const media = [
  { source: 'mic', label: 'Мікрофон', request: 'мікрофон' },
  { source: 'camera', label: 'Камера', request: 'камеру' },
] as const;

function MediaStatus({ member, source }: { member: Participant; source: MediaSource }) {
  if (member[`${source}Requested`]) return <span className="pill pill-awaiting">Очікує дозволу</span>;
  if (member[`${source}Locked`]) return <span className="pill pill-red"><LockKeyhole size={13} /> Заблоковано</span>;
  return <span className={`pill ${member[source] ? 'pill-green' : ''}`}>{member[source] ? 'Увімкнено' : 'Вимкнено'}</span>;
}

export function ModeratorPanel({ participants, self, locked, ready, send, onClose, returnFocus }: {
  participants: Participant[];
  self: Participant;
  locked: boolean;
  ready: boolean;
  send: SendCommand;
  onClose: () => void;
  returnFocus?: HTMLElement;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const disabled = busy || !ready;
  const { isHost, isModerator } = self;
  const canManage = isHost || isModerator;
  const confirm = participants.find(member => member.id === confirmId && !member.isModerator && canModerateParticipant(self, member));
  const members = canManage ? participants.toSorted((a, b) =>
    Number(canModerateParticipant(self, b) && (b.micRequested || b.cameraRequested))
    - Number(canModerateParticipant(self, a) && (a.micRequested || a.cameraRequested))) : participants;

  async function perform<Event extends keyof Commands>(event: Event, payload: Commands[Event], status?: string) {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await send(event, payload);
      if (status) setStatus(status);
      if (event === 'moderation:kick') setConfirmId(null);
    } catch (problem) {
      setError(errorMessage(problem));
    } finally {
      setBusy(false);
    }
  }

  return <Modal title={canManage ? 'Панель керування учасниками' : 'Учасники зустрічі'} className="moderator-dialog" onClose={onClose} returnFocus={returnFocus}>
    <div className="form">
      <p className="muted" role="status">Учасників у мережі · {participants.length}</p>
      {canManage && <div className="actions">
        <button className="button button-outline" disabled={disabled || !participants.some(member => canModerateParticipant(self, member) && member.mic)}
          onClick={() => void perform('moderation:mute-all', {})}><MicOff size={17} />
          {isHost ? 'Вимкнути мікрофони всім' : 'Вимкнути мікрофони учасникам'}
        </button>
        {isHost && <button className="button button-outline" disabled={disabled} onClick={() => void perform('moderation:lock', { locked: !locked })}>
          {locked ? <LockKeyholeOpen size={17} /> : <LockKeyhole size={17} />}
          {locked ? 'Розблокувати вхід' : 'Заблокувати вхід'}
        </button>}
      </div>}
      <Notice>{error}</Notice><Notice success>{status}</Notice>
      {confirm && <div className="preferences">
        <p>Видалити учасника {confirm.name} із зустрічі?</p>
        <div className="actions">
          <button className="button button-small" disabled={busy} onClick={() => setConfirmId(null)}>Скасувати</button>
          <button className="button button-danger button-small" disabled={disabled} onClick={() => void perform('moderation:kick', { id: confirm.id })}>Підтвердити видалення</button>
        </div>
      </div>}
    </div>
    <ul className="participant-list" aria-label="Учасники">
      {members.map(member => <li key={member.id}>
        <div className="participant-name"><Avatar name={member.name} url={member.avatarUrl} />
          <span>{member.name}{member.id === self.id ? ' (Ви)' : ''}
            {(member.isHost || member.isModerator) && <small>{meetingRoleName(member)}</small>}
          </span>
          {member.handRaised && <span className="pill pill-awaiting"><Hand size={15} /> Руку піднято</span>}
        </div>
        <dl className="participant-media">
          {media.map(({ source, label }) => <div key={source}><dt>{label}</dt><dd><MediaStatus member={member} source={source} /></dd></div>)}
        </dl>
        {canModerateParticipant(self, member) && media.filter(({ source }) => member[`${source}Requested`]).map(({ source, request }) =>
          <div className="participant-request" key={source}>
            <p>Запит на {request}</p>
            <div className="actions">
              <button className="button button-primary button-small" disabled={disabled}
                onClick={() => void perform('moderation:grant-media', { id: member.id, source, allow: true })}>
                Дозволити {request}<span className="sr-only"> · {member.name}</span>
              </button>
              <button className="button button-outline button-small" disabled={disabled}
                onClick={() => void perform('moderation:grant-media', { id: member.id, source, allow: false })}>
                Відхилити запит на {request}<span className="sr-only"> · {member.name}</span>
              </button>
            </div>
          </div>)}
        {canModerateParticipant(self, member) && <div className="actions participant-actions">
          {(member.mic || !member.micRequested) && <button className="button button-outline button-small" disabled={disabled} onClick={() => member.mic
            ? void perform('moderation:mute', { id: member.id, source: 'mic' })
            : void perform('moderation:request-unmute', { id: member.id }, `Запит надіслано учаснику ${member.name}.`)}>
            {member.mic ? 'Вимкнути звук' : 'Запросити звук'}<span className="sr-only"> · {member.name}</span>
          </button>}
          {member.camera && <button className="button button-outline button-small" disabled={disabled}
            onClick={() => void perform('moderation:mute', { id: member.id, source: 'camera' })}>
            Вимкнути камеру<span className="sr-only"> · {member.name}</span>
          </button>}
          {isHost && (member.isModerator || member.isGuest === false) && <button className="button button-outline button-small" disabled={disabled}
            onClick={() => void perform('moderation:set-moderator', { targetId: member.id, enabled: !member.isModerator })}>
            {member.isModerator ? 'Відкликати роль модератора' : 'Призначити модератором'}
            <span className="sr-only"> · {member.name}</span>
          </button>}
          {!member.isModerator && <button className="button button-danger-outline button-small" disabled={disabled} onClick={() => setConfirmId(member.id)}>
            Видалити<span className="sr-only"> · {member.name}</span>
          </button>}
        </div>}
      </li>)}
    </ul>
  </Modal>;
}
