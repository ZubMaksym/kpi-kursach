'use client';

import { ConnectionState, DisconnectReason, Room, RoomEvent, Track, VideoPresets, type Participant as LiveParticipant } from 'livekit-client';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { type Admission } from '@/lib/api';
import { explainMediaError } from '@/lib/presentation';
import { type CaptureKind, type MediaPreferences } from './devices';

export type MediaMember = {
  id: string;
  name: string;
  local: boolean;
  camera: Track | null;
  screen: Track | null;
  screenAudio: boolean;
  mic: boolean;
  speaking: boolean;
};

function readMedia(participant: LiveParticipant, local: boolean, speaking: boolean): MediaMember {
  const camera = participant.getTrackPublication(Track.Source.Camera);
  const screen = participant.getTrackPublication(Track.Source.ScreenShare);
  const screenAudio = participant.getTrackPublication(Track.Source.ScreenShareAudio);
  return {
    id: participant.identity,
    name: participant.name || 'Учасник',
    local,
    camera: camera && !camera.isMuted ? camera.track ?? null : null,
    screen: screen && !screen.isMuted ? screen.track ?? null : null,
    screenAudio: Boolean(screenAudio?.track && !screenAudio.isMuted),
    mic: participant.isMicrophoneEnabled,
    speaking,
  };
}

function snapshot(room: Room) {
  const speakers = new Set(room.activeSpeakers.map(participant => participant.identity));
  const members = [
    readMedia(room.localParticipant, true, speakers.has(room.localParticipant.identity)),
    ...[...room.remoteParticipants.values()].map(participant => readMedia(participant, false, speakers.has(participant.identity))),
  ];
  return {
    mediaConnection: room.state,
    audioAvailable: room.canPlaybackAudio,
    members: members.filter(member => member.id),
    audio: [...room.remoteParticipants.values()].flatMap(participant =>
      [...participant.audioTrackPublications.values()].flatMap(publication => publication.track ? [publication.track] : [])),
    mic: room.localParticipant.isMicrophoneEnabled,
    camera: room.localParticipant.isCameraEnabled,
    sharing: room.localParticipant.isScreenShareEnabled,
  };
}

type MediaAction = 'mic' | 'camera' | 'screen';

async function toggle(room: Room, target: MediaAction, enabled: boolean) {
  if (target === 'mic') await room.localParticipant.setMicrophoneEnabled(enabled);
  else if (target === 'camera') await room.localParticipant.setCameraEnabled(enabled);
  else await room.localParticipant.setScreenShareEnabled(enabled, {
    audio: { restrictOwnAudio: true },
    systemAudio: 'include',
    selfBrowserSurface: 'exclude',
  });
}

export function useLiveKit(admission: Admission, preferences: MediaPreferences, onExit: (reason: string) => void) {
  const [media, setMedia] = useState<ReturnType<typeof snapshot>>({
    mediaConnection: ConnectionState.Connecting, audioAvailable: true, members: [], audio: [], mic: false, camera: false, sharing: false,
  });
  const [error, setError] = useState('');
  const [devices, setDevices] = useState(preferences.devices);
  const [pending, setPending] = useState<MediaAction | 'device' | null>(null);
  const roomRef = useRef<Room | null>(null);
  const operation = useRef<Promise<unknown> | null>(null);
  const terminal = useEffectEvent(onExit);

  useEffect(() => {
    let active = true;
    let connected = false;
    const room = new Room({
      adaptiveStream: { pixelDensity: 'screen' },
      dynacast: true,
      stopLocalTrackOnUnpublish: true,
      audioCaptureDefaults: { deviceId: preferences.devices.audioinput ? { exact: preferences.devices.audioinput } : undefined },
      videoCaptureDefaults: {
        deviceId: preferences.devices.videoinput ? { exact: preferences.devices.videoinput } : undefined,
        resolution: VideoPresets.h720.resolution,
      },
      publishDefaults: { simulcast: true },
    });
    roomRef.current = room;
    const update = () => { if (active) setMedia(snapshot(room)); };
    // LiveKit emits unsubscribe before clearing the previous track from its publication.
    const afterRemoval = () => queueMicrotask(update);
    room
      .on(RoomEvent.ConnectionStateChanged, update)
      .on(RoomEvent.Connected, update)
      .on(RoomEvent.Reconnected, update)
      .on(RoomEvent.ParticipantConnected, update)
      .on(RoomEvent.ParticipantDisconnected, update)
      .on(RoomEvent.TrackSubscribed, update)
      .on(RoomEvent.TrackUnsubscribed, afterRemoval)
      .on(RoomEvent.TrackMuted, update)
      .on(RoomEvent.TrackUnmuted, update)
      .on(RoomEvent.LocalTrackPublished, update)
      .on(RoomEvent.LocalTrackUnpublished, afterRemoval)
      .on(RoomEvent.ActiveSpeakersChanged, update)
      .on(RoomEvent.AudioPlaybackStatusChanged, update)
      .on(RoomEvent.Disconnected, reason => {
        if (!active || !connected) return;
        if (reason === DisconnectReason.PARTICIPANT_REMOVED) terminal('Вас видалено із зустрічі');
        else if (reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.ROOM_CLOSED) terminal('Зустріч завершено для всіх');
        else terminal('Відеозв’язок перервався. Спробуйте приєднатися знову.');
      });
    void room.connect(admission.livekitUrl, admission.livekitToken).then(() => {
      if (!active) {
        void room.disconnect(true).catch(() => {});
        return;
      }
      connected = true;
      update();
    }).catch(() => {
      if (active) terminal('Не вдалося під’єднатися до відеозв’язку. Спробуйте ще раз.');
    });
    return () => {
      active = false;
      roomRef.current = null;
      operation.current = null;
      room.removeAllListeners();
      void room.disconnect(true).catch(() => {});
    };
  }, [admission.livekitUrl, admission.livekitToken, preferences.devices]);

  const setEnabled = useCallback(async (target: MediaAction, enabled: boolean) => {
    const room = roomRef.current;
    if (!room || room.state !== ConnectionState.Connected || operation.current) return;
    setError('');
    setPending(target);
    const work = toggle(room, target, enabled);
    operation.current = work;
    try {
      await work;
    } catch (problem) {
      if (roomRef.current === room) {
        setError(target === 'screen' ? 'Не вдалося почати або зупинити демонстрацію екрана.' : explainMediaError(problem));
      }
    } finally {
      if (roomRef.current === room && operation.current === work) {
        operation.current = null;
        setPending(null);
        setMedia(snapshot(room));
      }
    }
  }, []);

  const forceMute = useCallback((source: 'mic' | 'camera') => {
    const room = roomRef.current;
    if (!room) return;
    const work = operation.current;
    const mute = () => { if (roomRef.current === room) return toggle(room, source, false); };
    void (work ? work.catch(() => {}).then(mute) : Promise.resolve(mute())).then(() => {
      if (roomRef.current === room) setMedia(snapshot(room));
    }).catch(() => {});
  }, []);

  async function changeDevice(kind: CaptureKind, id: string) {
    const room = roomRef.current;
    if (!room || operation.current) return;
    setError('');
    setPending('device');
    const work = room.switchActiveDevice(kind, id || 'default', Boolean(id));
    operation.current = work;
    try {
      if (!await work) throw new Error('The requested media device could not be selected.');
      if (roomRef.current === room) setDevices(current => ({ ...current, [kind]: id }));
    } catch (problem) {
      if (roomRef.current === room) setError(explainMediaError(problem));
    } finally {
      if (roomRef.current === room && work === operation.current) {
        operation.current = null;
        setPending(null);
      }
    }
  }

  async function startAudio() {
    const room = roomRef.current;
    try {
      await room?.startAudio();
    } catch {
      setError('Браузер призупинив відтворення. Натисніть «Увімкнути звук» ще раз.');
    }
  }

  return { ...media, roomRef, error, devices, pending, setEnabled, forceMute, changeDevice, startAudio };
}
