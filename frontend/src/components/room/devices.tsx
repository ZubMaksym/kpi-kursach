'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { explainMediaError } from '@/lib/presentation';

export type CaptureKind = 'videoinput' | 'audioinput';
export type DeviceChoice = Record<CaptureKind, string>;
export type MediaPreferences = { mic: boolean; camera: boolean; devices: DeviceChoice };

export const defaultDevices: DeviceChoice = { videoinput: '', audioinput: '' };

export function useDevices() {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const mounted = useRef(false);
  const refresh = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const result = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    if (mounted.current) setDevices(result);
  }, []);
  useEffect(() => {
    mounted.current = true;
    const media = navigator.mediaDevices;
    function changed() { void refresh(); }
    changed();
    media?.addEventListener('devicechange', changed);
    return () => {
      mounted.current = false;
      media?.removeEventListener('devicechange', changed);
    };
  }, [refresh]);
  return { devices, refresh };
}

export function DeviceFields({ devices, values, onChange, disabled }: {
  devices: MediaDeviceInfo[];
  values: DeviceChoice;
  onChange: (kind: CaptureKind, value: string) => void;
  disabled?: boolean;
}) {
  const fields: { kind: CaptureKind; name: string }[] = [
    { kind: 'videoinput', name: 'Камера' },
    { kind: 'audioinput', name: 'Мікрофон' },
  ];
  return <div className="device-list">{fields.map(({ kind, name }) => {
    const available = devices.filter(device => device.deviceId && device.kind === kind && device.deviceId !== 'default');
    return <label className="field" key={kind}>{name}
      <select className="input" disabled={disabled} value={values[kind]} onChange={event => onChange(kind, event.target.value)}>
        <option value="">Системний пристрій</option>
        {available.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `${name} ${index + 1}`}</option>)}
        {values[kind] && !available.some(device => device.deviceId === values[kind]) && <option value={values[kind]}>Вибраний пристрій недоступний</option>}
      </select>
    </label>;
  })}</div>;
}

export function usePreview() {
  const { devices, refresh } = useDevices();
  const [selected, setSelected] = useState<DeviceChoice>(defaultDevices);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [mic, setMic] = useState(false);
  const [pending, setPending] = useState<CaptureKind | null>(null);
  const [error, setError] = useState('');
  const streams = useRef<Record<CaptureKind, MediaStream | null>>({ videoinput: null, audioinput: null });
  const generation = useRef(0);
  const working = useRef(false);

  const release = useCallback(() => {
    generation.current += 1;
    working.current = false;
    for (const stream of Object.values(streams.current)) stream?.getTracks().forEach(track => track.stop());
    streams.current = { videoinput: null, audioinput: null };
  }, []);

  useEffect(() => release, [release]);

  function replace(kind: CaptureKind, stream: MediaStream | null) {
    streams.current[kind]?.getTracks().forEach(track => track.stop());
    streams.current[kind] = stream;
    if (kind === 'videoinput') setCameraStream(stream);
    else setMic(Boolean(stream));
  }

  async function capture(kind: CaptureKind, deviceId: string) {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(window.isSecureContext
        ? 'Камера й мікрофон недоступні в цьому браузері. Ви можете приєднатися в режимі перегляду.'
        : 'Для доступу до пристроїв відкрийте зустріч через HTTPS. Ви можете приєднатися в режимі перегляду.');
      return false;
    }
    const current = generation.current;
    working.current = true;
    setPending(kind);
    try {
      const constraints = deviceId ? { deviceId: { exact: deviceId } } : true;
      const stream = await navigator.mediaDevices.getUserMedia(kind === 'videoinput'
        ? { video: constraints } : { audio: constraints });
      if (current !== generation.current) {
        stream.getTracks().forEach(track => track.stop());
        return false;
      }
      replace(kind, stream);
      stream.getTracks().forEach(track => track.addEventListener('ended', () => {
        if (streams.current[kind] !== stream) return;
        replace(kind, null);
        setError('Пристрій від’єднався. Виберіть інший або продовжте без нього.');
      }, { once: true }));
      void refresh();
      return true;
    } catch (problem) {
      if (current === generation.current) setError(explainMediaError(problem));
      return false;
    } finally {
      if (current === generation.current) {
        working.current = false;
        setPending(null);
      }
    }
  }

  function toggle(kind: CaptureKind) {
    if (working.current) return;
    setError('');
    if (streams.current[kind]) replace(kind, null);
    else void capture(kind, selected[kind]);
  }

  async function select(kind: CaptureKind, deviceId: string) {
    if (working.current) return;
    setError('');
    if (!streams.current[kind] || await capture(kind, deviceId)) {
      setSelected(previous => ({ ...previous, [kind]: deviceId }));
    }
  }

  return { cameraStream, mic, pending, error, devices, selected, toggle, select, release };
}
