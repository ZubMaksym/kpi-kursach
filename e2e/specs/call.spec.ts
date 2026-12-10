import { expect, type Page, type WebSocketRoute } from '@playwright/test';
import { meeting, result, test } from './fixtures';

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

async function enter(page: Page) {
  await button(page, 'Приєднатися до конференції').click();
  await expect(page.getByText('Наживо', { exact: true })).toBeVisible({ timeout: 15_000 });
}

async function verifyShareModes(page: Page) {
  const tile = page.locator('.tile-screen');
  const expand = tile.getByRole('button', { name: 'Повноекранний режим', exact: true });
  const collapse = tile.getByRole('button', { name: 'Вийти з повноекранного режиму', exact: true });
  const videos = await tile.evaluateHandle(element => ({
    screen: element.querySelector<HTMLVideoElement>(':scope > video')!,
    camera: element.querySelector<HTMLVideoElement>('.screen-camera video')!,
  }));
  try {
    const checkPlayback = async () => {
      const start = await videos.evaluate(({ screen, camera }) => [screen.currentTime, camera.currentTime]);
      await expect.poll(() => videos.evaluate(({ screen, camera }, times) =>
        [screen, camera].every((video, i) => video?.isConnected && video.videoWidth > 0 && video.currentTime > times[i]), start)).toBe(true);
      await expect(tile.locator(':scope > video')).toHaveCSS('object-fit', 'contain');
      await expect(tile.locator('.tile-label')).toHaveText(/Демонстрація екрана · Організатор/);
    };
    await checkPlayback();
    for (const native of [true, false]) {
      if (!native) await page.evaluate(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false, configurable: true }));
      await expand.click();
      await expect(collapse).toBeVisible();
      await expect.poll(() => tile.evaluate((element, useNative) => {
        const bounds = element.getBoundingClientRect();
        const active = useNative ? document.fullscreenElement === element : !!element.closest('dialog:modal');
        return active && Math.abs(bounds.width - innerWidth) <= 1 && Math.abs(bounds.height - innerHeight) <= 1;
      }, native)).toBe(true);
      await checkPlayback();
      if (native) await page.keyboard.press('Escape');
      else await collapse.click();
      await expect(expand).toBeFocused();
      await checkPlayback();
    }
  } finally {
    await page.evaluate(() => Reflect.deleteProperty(document, 'fullscreenEnabled'));
    await videos.dispose();
  }
}

test('Після розриву сигналінгу клієнт повторює підключення без перезавантаження', async ({ owner, browser }) => {
  const room = await result(await owner.post('/api/rooms', { data: meeting }));
  const page = await browser.newPage({ storageState: await owner.storageState() });
  const bridges: { client: WebSocketRoute; server: WebSocketRoute }[] = [];
  try {
    await page.routeWebSocket(/\/livekit\/rtc/, client => {
      bridges.push({ client, server: client.connectToServer() });
    });
    await page.goto(room.inviteUrl);
    await enter(page);
    const count = bridges.length;
    const { client, server } = bridges[count - 1];
    await Promise.all([client.close({ code: 4001 }), server.close({ code: 4001 })]);
    await expect.poll(() => bridges.length, { timeout: 5000 }).toBeGreaterThan(count);
    await expect(page.getByText('Наживо', { exact: true })).toBeVisible();
    await button(page, 'Увімкнути камеру').click();
    await expect.poll(() => page.evaluate(() => document.querySelector('video')?.videoWidth ?? 0)).toBeGreaterThan(0);
  } finally {
    await page.close();
  }
});

test('UC-4–7 · дзвінок в інтерфейсі, чат, демонстрація, запис, модерація й завершення', async ({ owner, browser }) => {
  test.setTimeout(90_000);
  const room = await result(await owner.post('/api/rooms', { data: meeting }));
  const host = await browser.newPage({ storageState: await owner.storageState() });
  const guest = await browser.newPage();
  const errors: string[] = [];
  for (const page of [host, guest]) page.on('pageerror', e => errors.push(e.message));
  try {
    await Promise.all([host, guest].map(page => page.setViewportSize({ width: 1280, height: 720 })));
    await host.goto(room.inviteUrl);
    await guest.goto('/join');
    await guest.getByLabel('Код або посилання').fill(room.code);
    await button(guest, 'Далі').click();
    await guest.getByLabel('Ваше ім’я').fill('Софія');
    await button(guest, 'Увімкнути мікрофон').click();
    await button(guest, 'Увімкнути камеру').click();
    await expect(guest.getByLabel('Зображення з вашої камери')).toBeVisible();
    for (const page of [host, guest]) {
      await expect(button(page, 'Приєднатися до конференції')).toBeInViewport({ ratio: 1 });
    }
    await enter(host);
    await enter(guest);
    await expect(host.getByText('Софія', { exact: true })).toBeVisible();
    await expect.poll(() => host.evaluate(() => {
      const video = document.querySelector('video');
      const audio = document.querySelector('audio');
      return !!(video?.videoWidth && audio && audio.currentTime > 0);
    })).toBe(true);
    await guest.getByRole('textbox', { name: 'Повідомлення' }).fill('Чи видно екран?');
    await button(guest, 'Надіслати повідомлення').click();
    await expect(host.getByRole('log')).toContainText('Чи видно екран?');
    const notes = Buffer.from('Порядок денний зустрічі');
    await guest.getByLabel('Вибрати файл для чату').setInputFiles({
      name: 'план.txt', mimeType: 'text/plain', buffer: notes,
    });
    const attachment = host.waitForEvent('download');
    await host.getByRole('button', { name: /план\.txt/ }).click();
    const saved = await attachment;
    expect(saved.suggestedFilename()).toBe('план.txt');
    const content: Buffer[] = [];
    for await (const part of await saved.createReadStream()) content.push(part);
    expect(Buffer.concat(content)).toEqual(notes);
    await button(host, 'Увімкнути камеру').click();
    await expect(button(host, 'Вимкнути камеру')).toBeEnabled();
    await button(host, 'Демонструвати екран').click();
    await expect(guest.getByText(/Демонстрація екрана · Організатор/)).toBeVisible();
    await expect(button(host, 'Вимкнути камеру')).toBeEnabled();
    await expect.poll(() => guest.locator('video').evaluateAll(nodes =>
      nodes.filter(node => node instanceof HTMLVideoElement && node.videoWidth > 0 && node.currentTime > 0).length)).toBeGreaterThanOrEqual(3);
    await expect.poll(() => guest.locator('.tile-screen video').evaluateAll(nodes =>
      nodes.filter(node => node instanceof HTMLVideoElement && node.videoWidth > 0).length)).toBe(2);
    for (const page of [host, guest]) await verifyShareModes(page);
    const expand = button(guest, 'Повноекранний режим');
    const collapse = button(guest, 'Вийти з повноекранного режиму');
    await guest.evaluate(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false, configurable: true }));
    await expand.click();
    const fallback = guest.getByRole('dialog', { name: 'Повноекранний перегляд' });
    await expect(fallback.locator('video').first()).toBeVisible();
    await guest.keyboard.press('Escape');
    await expect(fallback).toHaveCount(0);
    await expect(expand).toBeFocused();
    await guest.evaluate(() => Reflect.deleteProperty(document, 'fullscreenEnabled'));
    await expand.click();
    await expect(collapse).toBeVisible();
    const presenterCamera = guest.locator('.tile-screen .screen-camera');
    await button(host, 'Вимкнути камеру').click();
    await expect(presenterCamera.locator('.avatar')).toBeVisible();
    await button(host, 'Увімкнути камеру').click();
    await expect.poll(() => presenterCamera.locator('video').evaluate((video: HTMLVideoElement) => video.videoWidth)).toBeGreaterThan(0);
    await expect(collapse).toBeVisible();
    await button(host, 'Зупинити демонстрацію екрана').click();
    await expect(guest.getByText(/Демонстрація екрана · Організатор/)).toHaveCount(0);
    await expect.poll(() => guest.evaluate(() => document.fullscreenElement === null)).toBe(true);
    await expect(button(guest, 'Покинути зустріч')).toBeInViewport();

    await button(host, 'Розпочати запис').click();
    await host.getByRole('dialog').getByRole('button', { name: 'Розпочати запис' }).click();
    await expect(guest.getByText('Триває запис')).toBeVisible();
    const playback = () => host.locator('video').first().evaluate((v: HTMLVideoElement) => v.currentTime);
    const mediaTime = await playback();
    await expect.poll(playback).toBeGreaterThan(mediaTime + 1);
    const downloaded = host.waitForEvent('download');
    await button(host, 'Зупинити запис').click();
    const file = await downloaded;
    expect(await file.failure()).toBeNull();
    const stream = await file.createReadStream();
    let bytes = 0;
    for await (const chunk of stream) bytes += chunk.length;
    expect(bytes).toBeGreaterThan(1024);
    await expect(guest.getByText('Триває запис')).toHaveCount(0);

    await button(host, 'Панель керування учасниками').click();
    const panel = host.getByRole('dialog');
    await panel.getByRole('button', { name: /Вимкнути звук.*Софія/ }).click();
    await panel.getByRole('button', { name: /Вимкнути камеру.*Софія/ }).click();
    const micRequest = button(guest, 'Запросити дозвіл на мікрофон');
    const cameraRequest = button(guest, 'Запросити дозвіл на камеру');
    await panel.getByRole('button', { name: 'Закрити' }).click();
    await micRequest.click();
    await cameraRequest.click();
    const review = button(host, 'Розглянути запити');
    await expect(review).toBeVisible();
    await expect(button(guest, 'Розглянути запити')).toHaveCount(0);
    await review.click();
    await panel.getByRole('button', { name: /Відхилити запит на камеру/ }).click();
    await expect(cameraRequest).toBeEnabled();
    await panel.getByRole('button', { name: /Дозволити мікрофон/ }).click();
    await expect(button(guest, 'Увімкнути мікрофон')).toBeEnabled();
    await expect(review).toHaveCount(0);
    await expect(cameraRequest).toBeEnabled();
    await panel.getByRole('button', { name: /Запросити звук.*Софія/ }).click();
    await guest.getByRole('dialog').getByRole('button', { name: 'Не зараз' }).click();
    await button(guest, 'Увімкнути мікрофон').click();
    await cameraRequest.click();
    await panel.getByRole('button', { name: /Дозволити камеру/ }).click();
    await button(guest, 'Увімкнути камеру').click();
    await expect(panel.getByRole('button', { name: /Вимкнути камеру.*Софія/ })).toBeEnabled();
    await button(host, 'Вимкнути мікрофони всім').click();
    await expect(micRequest).toBeEnabled();
    await panel.getByRole('button', { name: /Видалити.*Софія/ }).click();
    await panel.getByRole('button', { name: 'Підтвердити видалення' }).click();
    await expect(guest.getByRole('heading', { name: /Вас видалено/ })).toBeVisible();
    await panel.getByRole('button', { name: 'Закрити' }).click();
    await button(host, 'Покинути зустріч').click();
    await button(host, 'Завершити для всіх').click();
    await expect(host.getByRole('heading', { name: 'Зустріч завершено для всіх' })).toBeVisible();
    await host.goto('/dashboard/recordings');
    await expect(host.getByText(meeting.title, { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([host.close(), guest.close()]);
  }
});
