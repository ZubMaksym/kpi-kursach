import { appOrigin } from '../environment';
import { expect, type APIRequestContext } from '@playwright/test';
import type { Room } from 'livekit-client';
import { resolve } from 'node:path';
import { meeting, result, test } from './fixtures';

type Admission = { livekitUrl: string; livekitToken: string; identity: string };
const allPublish = process.env.ALL_PUBLISH === '1';
const scenario = allPublish
  ? 'SFU · 15 одночасних трансляцій аудіо та відео'
  : 'SFU · один транслятор і 14 отримувачів реального WebRTC-потоку';
declare global {
  interface Window {
    LivekitClient: typeof import('livekit-client');
    testRooms: Room[];
  }
}

test(scenario, async ({ owner, page, playwright }) => {
  if (allPublish) test.setTimeout(120_000);
  const guests: APIRequestContext[] = [];
  try {
    const room = await result(await owner.post('/api/rooms', { data: meeting }));
    for (let n = 0; n < 14; n++) {
      guests.push(await playwright.request.newContext({ baseURL: appOrigin, ignoreHTTPSErrors: true }));
    }
    const admissions: Admission[] = await Promise.all([owner, ...guests].map(async (client, index) => {
      const { livekitUrl, livekitToken, participant } = await result(await client.post(`/api/rooms/${room.code}/join`, {
        data: { name: `Гість ${index}` },
      }));
      return { livekitUrl, livekitToken, identity: participant.id };
    }));

    // The SDK runs in a secure browser context. Only capture devices are synthetic.
    await page.goto('/join');
    await page.addScriptTag({ path: resolve('node_modules/livekit-client/dist/livekit-client.umd.js') });
    await page.evaluate(async ({ tickets, allPublish }) => {
      window.testRooms = tickets.map(() => new window.LivekitClient.Room({
        videoCaptureDefaults: { resolution: { width: 320, height: 180, frameRate: 10 } },
        publishDefaults: { simulcast: false },
      }));
      await Promise.all(window.testRooms.map(async (peer, i) => {
        // Play one remote pair per client. Check every other subscription via WebRTC statistics.
        const source = allPublish ? tickets[(i + 1) % tickets.length] : tickets[0];
        peer.on(window.LivekitClient.RoomEvent.TrackSubscribed, (track, _publication, sender) => {
          if (sender.identity !== source.identity) return;
          const element = track.attach();
          element.dataset.peer = String(i);
          document.body.append(element);
        });
        await peer.connect(tickets[i].livekitUrl, tickets[i].livekitToken);
      }));
      const senders = allPublish ? window.testRooms : window.testRooms.slice(0, 1);
      await Promise.all(senders.map(peer => peer.localParticipant.enableCameraAndMicrophone()));
    }, { tickets: admissions, allPublish });
    await expect.poll(() => page.evaluate(() => window.testRooms.filter(r => r.remoteParticipants.size === 14).length))
      .toBe(15);
    await expect.poll(() => page.evaluate(() => window.testRooms.filter((_, index) => {
      const query = `[data-peer="${index}"]`;
      const video = document.querySelector<HTMLVideoElement>('video' + query);
      const audio = document.querySelector<HTMLAudioElement>('audio' + query);
      return video && video.videoWidth > 0 && video.currentTime > 0 && audio && audio.currentTime > 0;
    }).length), { timeout: 30_000 }).toBe(allPublish ? 15 : 14);
    if (allPublish) {
      await expect.poll(() => page.evaluate(async () => {
        const participants = window.testRooms.flatMap(peer => [...peer.remoteParticipants.values()]);
        const received = await Promise.all(participants.map(async sender => {
          const kinds = await Promise.all([...sender.trackPublications.values()].map(async publication => {
            const stats = await publication.track?.getRTCStatsReport();
            if (!stats) return;
            for (const row of stats.values()) {
              if (row.type === 'inbound-rtp' && row.packetsReceived > 0) return row.kind;
            }
          }));
          return kinds.includes('video') && kinds.includes('audio');
        }));
        return received.filter(Boolean).length;
      }), { timeout: 45_000, intervals: [1000, 2000] }).toBe(15 * 14);
    }
  } finally {
    await page.evaluate(() => Promise.all((window.testRooms ?? []).map(room => room.disconnect()))).catch(() => {});
    await Promise.all(guests.map(context => context.dispose()));
  }
});
