'use client';

import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { errorMessage, type Admission, type MediaSource, type Message, type Participant } from '@/lib/api';
import { UiError } from '@/lib/errors';
import { createHandChime } from './hand-chime';

type RoomState = { participants: Participant[]; messages: Message[]; recording: boolean; locked: boolean };
type Ack = { ok: true } | { ok: false; code?: string; message?: string };
type Events = {
  'room:state': (value: RoomState) => void;
  'room:participants': (value: Participant[]) => void;
  'chat:message': (value: Message) => void;
  'room:muted': (value: { source: MediaSource }) => void;
  'room:media-permission': (value: { source: MediaSource; allow: boolean }) => void;
  'room:unmute-request': () => void;
  'room:kicked': () => void;
  'room:ended': () => void;
  'room:recording': (value: { recording: boolean }) => void;
  'room:locked': (value: { locked: boolean }) => void;
};

export type Commands = {
  'media:state': { mic: boolean; camera: boolean };
  'hand:set': { raised: boolean };
  'media:request-enable': { source: MediaSource };
  'chat:send': { text: string };
  'moderation:mute': { id: string; source: MediaSource };
  'moderation:grant-media': { id: string; source: MediaSource; allow: boolean };
  'moderation:set-moderator': { targetId: string; enabled: boolean };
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
  onMute: (source: MediaSource) => void;
  onMediaPermission: (source: MediaSource, allow: boolean) => void;
  onSelfChanged: (self: Participant, previous: Participant | undefined, resync: boolean) => void;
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
  const self = useRef<Participant | undefined>(undefined);
  const recordingIndicator = useRef(false);
  const generation = useRef(0);
  const queue = useRef(Promise.resolve());
  const terminal = useEffectEvent((reason: string) => callbacks.onExit(reason));
  const mute = useEffectEvent((source: MediaSource) => callbacks.onMute(source));
  const mediaPermission = useEffectEvent((source: MediaSource, allow: boolean) => callbacks.onMediaPermission(source, allow));
  const selfChanged = useEffectEvent((next: Participant, previous: Participant | undefined, resync: boolean) =>
    callbacks.onSelfChanged(next, previous, resync));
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
    const handChime = createHandChime();
    let hands = new Map<string, boolean>();

    function unavailable(error: string) {
      ready.current = false;
      hands.clear();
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

    function publishParticipants(next: Participant[], resync = false) {
      const raised = !resync && ready.current && next.some(member =>
        member.id !== admission.participant.id && member.handRaised && hands.get(member.id) === false);
      hands = new Map(next.map(member => [member.id, member.handRaised]));
      const previous = self.current;
      self.current = next.find(member => member.id === admission.participant.id);
      if (self.current) selfChanged(self.current, previous, resync);
      setParticipants(next);
      if (raised) handChime.play();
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
      publishParticipants(state.participants, true);
      setMessages(chronological(state.messages));
      publishRecording(state.recording);
      setLocked(state.locked);
      setConnection(current => ({ ready: true, version: current.version + 1, error: '' }));
    });
    socket.on('room:participants', next => publishParticipants(next));
    socket.on('chat:message', rememberMessage);
    socket.on('room:recording', value => publishRecording(value.recording));
    socket.on('room:locked', value => setLocked(value.locked));
    socket.on('room:muted', ({ source }) => {
      if (self.current) self.current = { ...self.current, [source]: false, [`${source}Locked`]: true, [`${source}Requested`]: false };
      mute(source);
    });
    socket.on('room:media-permission', ({ source, allow }) => mediaPermission(source, allow));
    socket.on('room:unmute-request', () => unmuteRequest());
    socket.on('room:kicked', () => closeRoom('Вас видалено із зустрічі'));
    socket.on('room:ended', () => closeRoom('Зустріч завершено для всіх'));
    socket.on('disconnect', reason => {
      if (reason === 'io server disconnect') closeRoom('Сесію кімнати закрито. Перевірте доступ до зустрічі.');
      else unavailable('Відновлюємо зв’язок із чатом та учасниками…');
    });
    socket.on('connect_error', problem => {
      const data = (problem as Error & { data?: { code?: string } }).data;
      if (!socket.active) closeRoom(errorMessage(new UiError(data?.code, problem.message), 'Сервер відхилив підключення до кімнати.'));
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
      self.current = undefined;
      socketRef.current = null;
      socket.removeAllListeners();
      socket.disconnect();
      handChime.dispose();
    };
  }, [admission.participant.id, admission.roomToken, rememberMessage]);

  const send: SendCommand = useCallback((name: keyof Commands, input: Commands[keyof Commands]) => {
    if (!ready.current || !socketRef.current?.connected) {
      return Promise.reject(new UiError('SIGNAL_UNAVAILABLE', 'Room signaling is not ready.'));
    }
    const connectionGeneration = generation.current;
    const wait = queue.current.then(async () => {
      const socket = socketRef.current;
      if (!ready.current || !socket?.connected || connectionGeneration !== generation.current) {
        throw new UiError('SIGNAL_UNAVAILABLE', 'Room signaling disconnected before the command was sent.');
      }
      let response: Ack;
      try {
        response = await socket.timeout(7000).emitWithAck(name, input) as Ack;
      } catch {
        throw new UiError('SIGNAL_TIMEOUT', 'The server did not acknowledge the command.');
      }
      if (!response?.ok) throw new UiError(response?.code, response?.message ?? 'The server rejected the command.');
      if (!ready.current || !socket.connected || connectionGeneration !== generation.current) {
        throw new UiError('SIGNAL_UNAVAILABLE', 'Room signaling disconnected before the command completed.');
      }
    });
    queue.current = wait.catch(() => {});
    return wait;
  }, []);

  const hasRecordingIndicator = useCallback(
    () => ready.current && socketRef.current?.connected === true && recordingIndicator.current, [],
  );
  const getSelf = useCallback(() => ready.current ? self.current : undefined, []);

  return { ...connection, participants, messages, recording, locked, rememberMessage, send, hasRecordingIndicator, getSelf };
}
