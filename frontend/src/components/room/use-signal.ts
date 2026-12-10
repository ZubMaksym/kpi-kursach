'use client';

import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { type Admission, type Message, type Participant } from '@/lib/api';

type RoomState = { participants: Participant[]; messages: Message[]; recording: boolean; locked: boolean };
type Ack = { ok: boolean; message?: string };
type Source = 'mic' | 'camera';
type Events = {
  'room:state': (value: RoomState) => void;
  'room:participants': (value: Participant[]) => void;
  'chat:message': (value: Message) => void;
  'room:muted': (value: { source: Source }) => void;
  'room:unmute-request': () => void;
  'room:kicked': () => void;
  'room:ended': () => void;
  'room:recording': (value: { recording: boolean }) => void;
  'room:locked': (value: { locked: boolean }) => void;
};

export type Commands = {
  'media:state': { mic: boolean; camera: boolean };
  'chat:send': { text: string };
  'moderation:mute': { id: string; source: Source };
  'moderation:mute-all': Record<string, never>;
  'moderation:request-unmute': { id: string };
  'moderation:kick': { id: string };
  'moderation:end': Record<string, never>;
  'moderation:recording': { recording: boolean };
  'moderation:lock': { locked: boolean };
};

export type SendCommand = <Name extends keyof Commands>(name: Name, input: Commands[Name]) => Promise<void>;
type RoomSocket = Socket<Events, Record<keyof Commands, (input: Commands[keyof Commands], acknowledge: (response: Ack) => void) => void>>;

function chronological(messages: Message[]) {
  return [...new Map(messages.map(message => [message.id, message])).values()].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

export function useSignal(admission: Admission, callbacks: {
  onExit: (reason: string) => void;
  onMute: (source: Source) => void;
  onUnmuteRequest: () => void;
  onConnectionLost: () => void;
  onRecordingHidden: () => void;
}) {
  const [connection, setConnection] = useState({ ready: false, version: 0, error: '' });
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [recording, setRecording] = useState(false);
  const [locked, setLocked] = useState(admission.room.locked);
  const socketRef = useRef<RoomSocket | null>(null);
  const ready = useRef(false);
  const recordingIndicator = useRef(false);
  const generation = useRef(0);
  const queue = useRef(Promise.resolve());
  const terminal = useEffectEvent((reason: string) => callbacks.onExit(reason));
  const mute = useEffectEvent((source: Source) => callbacks.onMute(source));
  const unmuteRequest = useEffectEvent(() => callbacks.onUnmuteRequest());
  const connectionLost = useEffectEvent(() => callbacks.onConnectionLost());
  const recordingHidden = useEffectEvent(() => callbacks.onRecordingHidden());

  const rememberMessage = useCallback((message: Message) => {
    setMessages(current => current.some(item => item.id === message.id) ? current : chronological([...current, message]));
  }, []);

  useEffect(() => {
    const socket: RoomSocket = io({
      autoConnect: false,
      path: '/socket.io',
      auth: { token: admission.roomToken },
      reconnectionDelay: 500,
      reconnectionDelayMax: 4000,
    });
    socketRef.current = socket;

    function unavailable(error: string) {
      ready.current = false;
      recordingIndicator.current = false;
      generation.current += 1;
      queue.current = Promise.resolve();
      connectionLost();
      setConnection(current => ({ ...current, ready: false, error }));
    }

    function publishRecording(recording: boolean) {
      recordingIndicator.current = recording;
      setRecording(recording);
      if (!recording) recordingHidden();
    }

    function closeRoom(reason: string) {
      unavailable('');
      terminal(reason);
    }

    function pageHidden() {
      // A reload creates a new socket. End this socket's recording source before it can be restored.
      socket.disconnect();
    }

    function pageRestored(event: PageTransitionEvent) {
      if (event.persisted && !socket.active) socket.connect();
    }

    socket.on('room:state', state => {
      ready.current = true;
      setParticipants(state.participants);
      setMessages(chronological(state.messages));
      publishRecording(state.recording);
      setLocked(state.locked);
      setConnection(current => ({ ready: true, version: current.version + 1, error: '' }));
    });
    socket.on('room:participants', setParticipants);
    socket.on('chat:message', rememberMessage);
    socket.on('room:recording', value => publishRecording(value.recording));
    socket.on('room:locked', value => setLocked(value.locked));
    socket.on('room:muted', value => mute(value.source));
    socket.on('room:unmute-request', () => unmuteRequest());
    socket.on('room:kicked', () => closeRoom('Вас видалено із зустрічі'));
    socket.on('room:ended', () => closeRoom('Зустріч завершено для всіх'));
    socket.on('disconnect', reason => {
      if (reason === 'io server disconnect') closeRoom('Сесію кімнати закрито. Перевірте доступ до зустрічі.');
      else unavailable('Відновлюємо зв’язок із чатом та учасниками…');
    });
    socket.on('connect_error', problem => {
      if (!socket.active) closeRoom(problem.message || 'Сервер відхилив підключення до кімнати.');
      else unavailable('Встановлюємо зв’язок із чатом та учасниками…');
    });
    window.addEventListener('pagehide', pageHidden);
    window.addEventListener('pageshow', pageRestored);
    socket.connect();
    return () => {
      window.removeEventListener('pagehide', pageHidden);
      window.removeEventListener('pageshow', pageRestored);
      ready.current = false;
      recordingIndicator.current = false;
      generation.current += 1;
      queue.current = Promise.resolve();
      socketRef.current = null;
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [admission.roomToken, rememberMessage]);

  const send: SendCommand = useCallback((name: keyof Commands, input: Commands[keyof Commands]) => {
    if (!ready.current || !socketRef.current?.connected) return Promise.reject(new Error('Зачекайте, поки відновиться зв’язок із кімнатою.'));
    const connectionGeneration = generation.current;
    const wait = queue.current.then(async () => {
      const socket = socketRef.current;
      if (!ready.current || !socket?.connected || connectionGeneration !== generation.current) {
        throw new Error('Зв’язок із кімнатою перервався. Повторіть дію після підключення.');
      }
      let response: Ack;
      try {
        response = await socket.timeout(7000).emitWithAck(name, input) as Ack;
      } catch {
        throw new Error('Сервер не підтвердив дію. Перевірте стан кімнати перед повторною спробою.');
      }
      if (!response?.ok) throw new Error(response?.message || 'Сервер відхилив дію.');
      if (!ready.current || !socket.connected || connectionGeneration !== generation.current) {
        throw new Error('Зв’язок із кімнатою перервався. Повторіть дію після підключення.');
      }
    });
    queue.current = wait.catch(() => {});
    return wait;
  }, []);

  const hasRecordingIndicator = useCallback(
    () => ready.current && socketRef.current?.connected === true && recordingIndicator.current, [],
  );

  return { ...connection, participants, messages, recording, locked, rememberMessage, send, hasRecordingIndicator };
}
