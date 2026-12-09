'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { type Room } from 'livekit-client';
import { errorMessage } from '@/lib/api';
import { prepareConferenceRecording, type ConferenceRecording } from '@/lib/conference-recording';
import { downloadRecording, saveRecording, type LocalRecording } from '@/lib/recordings';
import { type SendCommand } from './use-signal';

export function useRecording({ owner, title, roomRef, ready, send }: {
  owner?: string;
  title: string;
  roomRef: RefObject<Room | null>;
  ready: boolean;
  send: SendCommand;
}) {
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'saving'>('idle');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [latest, setLatest] = useState<LocalRecording | null>(null);
  const capture = useRef<ConferenceRecording | null>(null);
  const shouldClearSignal = useRef(false);
  const clearing = useRef<Promise<void> | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const current = capture.current;
      capture.current = null;
      current?.stop();
    };
  }, []);

  const clearSignal = useCallback(() => {
    if (!shouldClearSignal.current) return Promise.resolve();
    if (clearing.current) return clearing.current;
    const work = send('moderation:recording', { recording: false }).then(() => {
      shouldClearSignal.current = false;
    }).catch(problem => {
      if (mounted.current) setError(errorMessage(problem));
    }).finally(() => { clearing.current = null; });
    clearing.current = work;
    return work;
  }, [send]);

  const stop = useCallback(() => {
    if (!capture.current) return;
    const current = capture.current;
    capture.current = null;
    if (mounted.current) setState('saving');
    current.stop();
    if (ready) void clearSignal();
  }, [clearSignal, ready]);

  useEffect(() => {
    if (!ready && capture.current) {
      stop();
    } else if (ready && !capture.current && shouldClearSignal.current) {
      void clearSignal();
    }
  }, [clearSignal, ready, stop]);

  async function start() {
    const room = roomRef.current;
    if (!room || !owner || capture.current || !ready) return;
    setError('');
    setStatus('');
    setState('starting');
    let current: ConferenceRecording;
    try {
      current = prepareConferenceRecording(room);
    } catch (problem) {
      setError(errorMessage(problem));
      setState('idle');
      return;
    }
    capture.current = current;
    const startedAt = new Date().toISOString();
    void current.output.then(async file => {
      if (!file) return;
      const record = { id: crypto.randomUUID(), owner, title, startedAt, file };
      downloadRecording(record);
      if (mounted.current) setLatest(record);
      try {
        await saveRecording(record);
        if (mounted.current) setStatus('Запис збережено в розділі «Записи».');
      } catch {
        if (mounted.current) setError('Браузер не зміг зберегти запис у кабінеті. Ви можете завантажити файл повторно.');
      }
    }).catch(problem => {
      if (mounted.current) setError(errorMessage(problem));
    }).finally(async () => {
      if (capture.current === current) capture.current = null;
      if (mounted.current) {
        await clearSignal();
        if (mounted.current) setState('idle');
      }
    });

    try {
      shouldClearSignal.current = true;
      await send('moderation:recording', { recording: true });
      if (capture.current !== current || !mounted.current) return;
      await current.start();
      if (capture.current === current && mounted.current) setState('recording');
    } catch (problem) {
      if (mounted.current) setError(errorMessage(problem));
      current.stop();
    }
  }

  return { state, error, status, latest, start, stop };
}
