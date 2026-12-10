import { Track, type Room } from 'livekit-client';

type VideoSource = {
  id: string;
  name: string;
  screen: boolean;
  track?: MediaStreamTrack;
};

function roomVideo(room: Room): VideoSource[] {
  const screens: VideoSource[] = [];
  const cameras: VideoSource[] = [];
  for (const participant of [room.localParticipant, ...room.remoteParticipants.values()]) {
    const name = participant.name || 'Учасник';
    const camera = participant.getTrackPublication(Track.Source.Camera);
    const screen = participant.getTrackPublication(Track.Source.ScreenShare);
    if (screen?.track && !screen.isMuted) {
      screens.push({ id: screen.trackSid, name: `Демонстрація екрана · ${name}`, screen: true, track: screen.track.mediaStreamTrack });
      continue;
    }
    cameras.push({ id: participant.identity, name, screen: false, track: camera?.isMuted ? undefined : camera?.track?.mediaStreamTrack });
  }
  return [...screens, ...cameras];
}

function roomAudio(room: Room) {
  return [room.localParticipant, ...room.remoteParticipants.values()].flatMap(participant =>
    [...participant.audioTrackPublications.values()]
      .filter(publication => !publication.isMuted && publication.track?.mediaStreamTrack.readyState === 'live')
      .map(publication => publication.track!.mediaStreamTrack),
  );
}

function drawTile(context: CanvasRenderingContext2D, source: VideoSource, video: HTMLVideoElement | undefined,
  x: number, y: number, width: number, height: number) {
  context.fillStyle = '#24344e';
  context.fillRect(x, y, width, height);
  if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0) {
    const scale = (source.screen ? Math.min : Math.max)(width / video.videoWidth, height / video.videoHeight);
    const w = video.videoWidth * scale;
    const h = video.videoHeight * scale;
    context.save();
    context.beginPath();
    context.rect(x, y, width, height);
    context.clip();
    context.drawImage(video, x + (width - w) / 2, y + (height - h) / 2, w, h);
    context.restore();
  }
  context.font = '600 16px system-ui';
  const labelWidth = Math.min(context.measureText(source.name).width + 20, width - 16);
  context.fillStyle = '#101b2de6';
  context.fillRect(x + 8, y + height - 33, labelWidth, 24);
  context.fillStyle = '#fff';
  context.fillText(source.name, x + 18, y + height - 16, labelWidth - 14);
}

export type ConferenceRecording = {
  start: (canCapture: () => boolean) => Promise<void>;
  stop: () => void;
  output: Promise<Blob | null>;
};

export function prepareConferenceRecording(room: Room, onChunk: (file: Blob) => void): ConferenceRecording {
  if (!globalThis.MediaRecorder || !globalThis.AudioContext || !HTMLCanvasElement.prototype.captureStream) {
    throw new Error('Цей браузер не підтримує локальний запис конференції.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Не вдалося підготувати відео до запису.');
  const canvasStream = canvas.captureStream(24);
  const audio = new AudioContext();
  // Resume while the user gesture is active. No mixed audio is played locally.
  const audioReady = audio.resume().then(() => true, () => false);
  const destination = audio.createMediaStreamDestination();
  const limiter = audio.createDynamicsCompressor();
  limiter.connect(destination);
  const outputStream = new MediaStream([...canvasStream.getVideoTracks(), ...destination.stream.getAudioTracks()]);
  const videos = new Map<MediaStreamTrack, HTMLVideoElement>();
  const microphones = new Map<MediaStreamTrack, MediaStreamAudioSourceNode>();
  let sources: VideoSource[] = [];
  let drawTimer: number | undefined;
  let trackTimer: number | undefined;
  let closed = false;

  function cleanup() {
    if (closed) return;
    closed = true;
    window.clearInterval(drawTimer);
    window.clearInterval(trackTimer);
    for (const video of videos.values()) video.srcObject = null;
    for (const node of microphones.values()) node.disconnect();
    videos.clear();
    microphones.clear();
    limiter.disconnect();
    for (const track of outputStream.getTracks()) track.stop();
    void audio.close().catch(() => {});
  }

  const preferredMime = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find(format => MediaRecorder.isTypeSupported(format));
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(outputStream, { mimeType: preferredMime, videoBitsPerSecond: 2_000_000 });
  } catch {
    cleanup();
    throw new Error('Не вдалося підготувати локальний запис.');
  }

  function refreshSources() {
    sources = roomVideo(room);
    const videoTracks = new Set(sources.flatMap(source => source.track ? [source.track] : []));
    for (const [track, video] of videos) {
      if (!videoTracks.has(track)) {
        video.srcObject = null;
        videos.delete(track);
      }
    }
    for (const track of videoTracks) {
      if (videos.has(track)) continue;
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = new MediaStream([track]);
      videos.set(track, video);
      void video.play().catch(() => {});
    }
    const audioTracks = new Set(roomAudio(room));
    for (const [track, node] of microphones) {
      if (!audioTracks.has(track)) {
        node.disconnect();
        microphones.delete(track);
      }
    }
    for (const track of audioTracks) {
      if (microphones.has(track)) continue;
      const node = audio.createMediaStreamSource(new MediaStream([track]));
      node.connect(limiter);
      microphones.set(track, node);
    }
  }

  function draw() {
    if (!context) return;
    context.fillStyle = '#121d30';
    context.fillRect(0, 0, canvas.width, canvas.height);
    if (!sources.length) return;
    const gap = 10;
    const screens = sources.filter(source => source.screen);
    const cameras = sources.filter(source => !source.screen);
    const screenHeight = cameras.length ? 478 : canvas.height - 2 * gap;
    screens.forEach((source, index) => {
      const width = (canvas.width - (screens.length + 1) * gap) / screens.length;
      drawTile(context, source, source.track && videos.get(source.track), gap + index * (width + gap), gap, width, screenHeight);
    });
    if (!cameras.length) return;
    const top = screens.length ? screenHeight + gap : 0;
    const columns = cameras.length <= 4 ? Math.ceil(Math.sqrt(cameras.length)) : Math.min(5, cameras.length);
    const rows = Math.ceil(cameras.length / columns);
    const width = (canvas.width - (columns + 1) * gap) / columns;
    const height = (canvas.height - top - (rows + 1) * gap) / rows;
    cameras.forEach((source, index) => drawTile(
      context, source, source.track && videos.get(source.track),
      gap + (index % columns) * (width + gap), top + gap + Math.floor(index / columns) * (height + gap), width, height,
    ));
  }

  let settle: (result: Blob | null) => void;
  let rejectOutput: (error: Error) => void;
  const chunks: Blob[] = [];
  let started = false;
  const output = new Promise<Blob | null>((resolve, reject) => { settle = resolve; rejectOutput = reject; });
  recorder.ondataavailable = event => {
    if (!event.data.size) return;
    chunks.push(event.data);
    onChunk(event.data);
  };
  recorder.onstop = () => {
    cleanup();
    const blob = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type });
    settle(blob.size ? blob : null);
  };
  recorder.onerror = () => {
    cleanup();
    rejectOutput(new Error('Запис перервано через помилку браузера.'));
  };

  function stop() {
    if (recorder.state !== 'inactive') {
      recorder.stop();
      cleanup();
    } else if (!started) {
      cleanup();
      settle(null);
    }
  }

  return {
    async start(canCapture) {
      if (!await audioReady || closed) throw new Error('Не вдалося ввімкнути звук для запису.');
      if (!canCapture()) throw new Error('Запис неможливий без підтвердженого індикатора.');
      refreshSources();
      draw();
      recorder.start(1000);
      started = true;
      trackTimer = window.setInterval(refreshSources, 180);
      drawTimer = window.setInterval(() => canCapture() ? draw() : stop(), 1000 / 24);
    },
    stop,
    output,
  };
}
