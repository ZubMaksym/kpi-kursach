import { expect, type Locator, type Page } from '@playwright/test';
import { meeting, result, test } from './fixtures';

// Keep the native display picker unselected if the synthetic capture setup fails.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] } });

type CaptureCall = {
  options?: DisplayMediaStreamOptions;
  stream: MediaStream;
};

declare global {
  interface Window {
    shareAudioTestCaptures: CaptureCall[];
  }
}

const toneHz = 750;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function installSyntheticDisplay(page: Page) {
  await page.addInitScript(frequency => {
    if (window !== window.top || !navigator.mediaDevices) return;
    const calls: CaptureCall[] = [];
    window.shareAudioTestCaptures = calls;

    // Replace only the capture device. Publishing, subscribing, and playback use the real browser and SFU.
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
      configurable: true,
      value: async (options?: DisplayMediaStreamOptions) => {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 360;
        const context = canvas.getContext('2d')!;
        let frame = 0;
        const draw = () => {
          context.fillStyle = '#214b68';
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.fillStyle = '#d9b37a';
          context.fillRect(frame++ % 560, 120, 80, 120);
        };
        draw();

        const stream = canvas.captureStream(15);
        const video = stream.getVideoTracks()[0];
        let audioContext: AudioContext | undefined;
        // The second capture models a source that supplies video and no audio.
        if (calls.length === 0 && options?.audio) {
          audioContext = new AudioContext();
          const output = audioContext.createMediaStreamDestination();
          const oscillator = audioContext.createOscillator();
          const volume = audioContext.createGain();
          oscillator.frequency.value = frequency;
          volume.gain.value = 0.2;
          oscillator.connect(volume).connect(output);
          oscillator.start();
          await audioContext.resume();
          stream.addTrack(output.stream.getAudioTracks()[0]);
        }
        const timer = window.setInterval(() => {
          if (video.readyState === 'live') {
            draw();
          } else {
            window.clearInterval(timer);
            if (audioContext) void audioContext.close();
          }
        }, 67);
        calls.push({ options, stream });
        return stream;
      },
    });
  }, toneHz);
}

function captureCalls(page: Page) {
  return page.evaluate(() => window.shareAudioTestCaptures.map(({ options, stream }) => ({
    options,
    video: stream.getVideoTracks().map(track => track.readyState),
    audio: stream.getAudioTracks().map(track => track.readyState),
  })));
}

async function enter(page: Page, invitation: string, guest?: string) {
  await page.goto(invitation);
  if (guest) await page.getByLabel('Ваше ім’я', { exact: true }).fill(guest);
  await button(page, 'Приєднатися до конференції').click();
  await expect(page.getByText('Наживо', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(button(page, 'Увімкнути мікрофон')).toBeEnabled();
}

async function measureRemoteTone(audio: Locator) {
  return audio.evaluate(async (element: HTMLAudioElement) => {
    const track = (element.srcObject as MediaStream).getAudioTracks()[0];
    const context = new AudioContext();
    try {
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      const samples = new Float32Array(analyser.fftSize);
      const spectrum = new Float32Array(analyser.frequencyBinCount);
      const silent = context.createGain();
      silent.gain.value = 0;
      context.createMediaStreamSource(new MediaStream([track])).connect(analyser).connect(silent).connect(context.destination);
      await context.resume();

      let rms = 0;
      let frequency = 0;
      for (let i = 0; i < 20; i++) {
        await new Promise<void>(resolve => window.setTimeout(resolve, 50));
        analyser.getFloatTimeDomainData(samples);
        const level = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
        if (level <= rms) continue;
        rms = level;
        analyser.getFloatFrequencyData(spectrum);
        const peak = spectrum.reduce((best, amplitude, index) => amplitude > spectrum[best] ? index : best, 0);
        frequency = peak * context.sampleRate / analyser.fftSize;
      }
      return { rms, frequency };
    } finally {
      await context.close();
    }
  });
}

test('Демонстрація екрана передає тон, очищає аудіо після зупинки й пояснює відсутність звуку', async ({
  owner, browser, browserName,
}, info) => {
  test.skip(browserName !== 'chromium', 'Перевірка параметрів вибору джерела демонстрації Chromium.');
  const room = await result(await owner.post('/api/rooms', { data: { ...meeting, title: 'Перевірка звуку демонстрації' } }));
  const presenter = await browser.newPage({ storageState: await owner.storageState() });
  const viewer = await browser.newPage();
  const share = button(presenter, 'Демонструвати екран');
  const stop = button(presenter, 'Зупинити демонстрацію екрана');
  const remoteVideo = viewer.locator('.tile-screen video').first();
  const remoteAudio = viewer.locator('audio');
  const localShare = presenter.locator('[data-local-share]');

  try {
    await installSyntheticDisplay(presenter);
    await Promise.all([enter(presenter, room.inviteUrl), enter(viewer, room.inviteUrl, 'Глядач')]);
    await expect(remoteAudio).toHaveCount(0);

    await test.step('Параметри браузера та віддалений аудіосигнал з вимкненим мікрофоном', async () => {
      await share.click();
      await expect(stop).toBeEnabled();
      await expect.poll(() => captureCalls(presenter)).toMatchObject([{
        options: { audio: expect.anything(), systemAudio: 'include', selfBrowserSurface: 'exclude' },
        video: ['live'],
        audio: ['live'],
      }]);
      await expect(button(presenter, 'Увімкнути мікрофон')).toBeEnabled();
      await expect(button(viewer, 'Увімкнути мікрофон')).toBeEnabled();
      await expect(localShare).toBeVisible();
      await expect(localShare).toContainText('Звук трансляції увімкнено');
      await expect(remoteVideo).toBeVisible();
      await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => video.videoWidth > 0 && video.currentTime > 0.25))
        .toBe(true);
      await expect(remoteAudio).toHaveCount(1);
      await expect.poll(() => remoteAudio.evaluate((audio: HTMLAudioElement) => !audio.muted && !audio.paused
        && audio.currentTime > 0
        && (audio.srcObject as MediaStream | null)?.getAudioTracks().some(track => track.readyState === 'live' && !track.muted)))
        .toBe(true);
      const signal = await measureRemoteTone(remoteAudio);
      await info.attach('Віддалений сигнал', { body: JSON.stringify({ ...signal, expectedHz: toneHz }), contentType: 'application/json' });
      expect(signal.rms).toBeGreaterThan(0.01);
      expect(Math.abs(signal.frequency - toneHz)).toBeLessThanOrEqual(60);
    });

    await test.step('Зупинка закінчує захоплені доріжки й прибирає віддалені аудіо та відео', async () => {
      await stop.click();
      await expect(share).toBeEnabled();
      await expect.soft(remoteAudio).toHaveCount(0);
      await expect.soft(remoteVideo).toHaveCount(0);
      await expect.poll(() => captureCalls(presenter)).toMatchObject([{ video: ['ended'], audio: ['ended'] }]);
      const remainingAudio = await remoteAudio.evaluateAll((elements: HTMLAudioElement[]) => elements.map(audio => ({
        paused: audio.paused,
        tracks: (audio.srcObject instanceof MediaStream ? audio.srcObject.getAudioTracks() : [])
          .map(track => ({ readyState: track.readyState, muted: track.muted })),
      })));
      if (remainingAudio.length) {
        await info.attach('Аудіоелементи після зупинки', { body: JSON.stringify(remainingAudio), contentType: 'application/json' });
      }
    });

    await test.step('Повторна демонстрація без звуку, пояснення та завершення з боку джерела', async () => {
      await share.click();
      await expect(stop).toBeEnabled();
      await expect.poll(() => captureCalls(presenter)).toMatchObject([
        { video: ['ended'], audio: ['ended'] },
        { options: { systemAudio: 'include', selfBrowserSurface: 'exclude' }, video: ['live'], audio: [] },
      ]);
      await expect(remoteVideo).toBeVisible();
      await expect.poll(() => remoteVideo.evaluate((video: HTMLVideoElement) => video.videoWidth > 0 && video.currentTime > 0.25))
        .toBe(true);
      await expect(localShare.getByText('Демонстрація без звуку', { exact: true })).toBeVisible();
      await expect(localShare).toContainText(/(?:обер|вибер|познач|увімкн).*(?:звуком|звук|аудіо)/i);
      await expect(remoteAudio).toHaveCount(0);
      await presenter.evaluate(() => {
        const video = window.shareAudioTestCaptures[1].stream.getVideoTracks()[0];
        video.stop();
        // stop() itself does not emit ended. The native picker emits it when access is revoked.
        video.dispatchEvent(new Event('ended'));
      });
      await expect(share).toBeEnabled();
      await expect(localShare).toHaveCount(0);
      await expect(remoteVideo).toHaveCount(0);
      await expect(remoteAudio).toHaveCount(0);
    });
  } finally {
    await Promise.all([presenter.close(), viewer.close()]);
  }
});
