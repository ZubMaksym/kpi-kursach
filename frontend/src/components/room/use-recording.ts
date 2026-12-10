'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { ConnectionState, RoomEvent, type Room } from 'livekit-client';
import { errorMessage, verifySession } from '@/lib/api';
import { prepareConferenceRecording, type ConferenceRecording } from '@/lib/conference-recording';
import { downloadRecording, openRecordingDraft, saveRecording, type LocalRecording, type RecordingDraft } from '@/lib/recordings';
import { observeSessionChange } from '@/lib/session-events';
import { type SendCommand } from './use-signal';

type RecordingTask = {
  capture: ConferenceRecording;
  access: AbortController;
  announced: boolean;
  confirmed: boolean;
  stopping: boolean;
  cleanup?: Promise<void>;
};

export function useRecording({ owner, title, roomRef, connected, ready, send, hasIndicator }: {
  owner?: string;
  title: string;
  roomRef: RefObject<Room | null>;
  connected: boolean;
  ready: boolean;
  send: SendCommand;
  hasIndicator: () => boolean;
}) {
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'saving'>('idle');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [latest, setLatest] = useState<LocalRecording | null>(null);
  const active = useRef<RecordingTask | null>(null);

  const clearSource = useCallback((task: RecordingTask) => {
    if (task.cleanup) return task.cleanup;
    if (!task.announced) return Promise.resolve();
    task.announced = false;
    task.cleanup = send('moderation:recording', { recording: false }).catch(problem => {
      if (active.current === task) setError(errorMessage(problem));
    });
    return task.cleanup;
  }, [send]);

  const stop = useCallback((problem?: string, { sourceGone = false, confirmedOnly = false } = {}) => {
    const task = active.current;
    if (!task || (confirmedOnly && !task.confirmed)) return;
    if (sourceGone) task.announced = false;
    if (task.stopping) return;
    task.stopping = true;
    task.access.abort();
    task.capture.stop();
    setState('saving');
    if (problem) setError(problem);
    void clearSource(task);
  }, [clearSource]);

  useEffect(() => () => {
    const task = active.current;
    if (!task) return;
    active.current = null;
    task.access.abort();
    task.capture.stop();
    // Unmount also disconnects the owning Socket.IO session.
  }, []);

  useEffect(() => {
    const room = roomRef.current;
    if (!room) return;
    function onMediaConnection(state: ConnectionState) {
      if (state !== ConnectionState.Connected) stop('Запис зупинено через перерву відеозв’язку.');
    }
    room.on(RoomEvent.ConnectionStateChanged, onMediaConnection);
    return () => { room.off(RoomEvent.ConnectionStateChanged, onMediaConnection); };
  }, [roomRef, stop]);

  useEffect(() => {
    if (!owner) return;
    return observeSessionChange(() => {
      const task = active.current;
      if (!task || task.stopping) return;
      void verifySession(owner, task.access.signal).catch(() => {
        if (active.current === task && !task.stopping) stop('Запис зупинено. Не вдалося підтвердити обліковий запис.');
      });
    });
  }, [owner, stop]);

  function downloadLatest() {
    if (!latest) return;
    void downloadRecording(latest).catch(problem => setError(errorMessage(problem)));
  }

  async function start() {
    const room = roomRef.current;
    if (!room || !owner || active.current || !ready || !connected) return;
    setError('');
    setStatus('');
    const details = { id: crypto.randomUUID(), owner, title, startedAt: new Date().toISOString() };
    let draft: RecordingDraft | null = null;
    let capture: ConferenceRecording;
    try {
      // Prepare Web Audio during the button gesture. Media starts only after authorization and signaling.
      capture = prepareConferenceRecording(room, file => draft?.append(file));
    } catch (problem) {
      setError(errorMessage(problem));
      return;
    }
    const task: RecordingTask = { capture, access: new AbortController(), announced: false, confirmed: false, stopping: false };
    active.current = task;
    setState('starting');

    void capture.output.then(async file => {
      const cleared = clearSource(task);
      if (file) {
        const record = { ...details, file };
        if (active.current === task) {
          setLatest(record);
          // Automatic downloads have the same owner check as downloads from the library.
          void downloadRecording(record).catch(problem => {
            if (active.current === task) setError(errorMessage(problem));
          });
        }
        try {
          await draft?.flush();
          await saveRecording(record);
          if (active.current === task) setStatus('Запис збережено в розділі «Записи».');
        } catch {
          if (active.current === task) setError('Браузер не зміг зберегти запис у кабінеті. Ви можете завантажити файл повторно.');
        }
      }
      await cleared;
    }).catch(async problem => {
      if (active.current === task) setError(errorMessage(problem));
      await clearSource(task);
    }).finally(() => {
      draft?.release();
      if (active.current !== task) return;
      active.current = null;
      setState('idle');
    });

    try {
      await verifySession(owner, task.access.signal);
      draft = await openRecordingDraft(details, task.access.signal).catch(() => null);
      if (task.access.signal.aborted) {
        draft?.release();
        return;
      }
      task.announced = true;
      await send('moderation:recording', { recording: true });
      task.access.signal.throwIfAborted();
      task.confirmed = true;
      await capture.start(() => !task.access.signal.aborted && room.state === ConnectionState.Connected && hasIndicator());
      if (active.current === task && !task.stopping) setState('recording');
    } catch (problem) {
      if (active.current === task && !task.stopping) stop(errorMessage(problem));
    }
  }

  return { state, error, status, latest, start, stop, downloadLatest };
}
