import { expect, type Page } from '@playwright/test';
import { meeting, password, result, test } from './fixtures';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const badge = (page: Page) => page.getByText('Триває запис', { exact: true });

async function enter(page: Page, url: string, guest?: string) {
  await page.goto(url);
  if (guest) await page.getByLabel('Ваше ім’я').fill(guest);
  await button(page, 'Приєднатися до конференції').click();
  await expect(page.getByText('Наживо', { exact: true })).toBeVisible({ timeout: 15_000 });
}

async function startRecording(page: Page) {
  await button(page, 'Розпочати запис').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Розпочати запис' }).click();
  await expect(button(page, 'Зупинити запис')).toBeEnabled();
}

async function waitForVideo(page: Page) {
  const elapsed = () => page.locator('video').first().evaluate((video: HTMLVideoElement) => video.currentTime);
  const start = await elapsed();
  await expect.poll(elapsed).toBeGreaterThan(start + 1);
}

async function stopRecording(page: Page) {
  const downloaded = page.waitForEvent('download');
  await button(page, 'Зупинити запис').click();
  const file = await downloaded;
  expect(await file.failure()).toBeNull();
  await expect(page.getByText(/Запис збережено в розділі/)).toBeVisible();
}

test('QA-04 · учасники бачать запис до зупинки останнього джерела', async ({ owner, browser, page: guest }) => {
  const room = await result(await owner.post('/api/rooms', { data: meeting }));
  const { email } = await result(await owner.get('/api/users/me'));
  const first = await browser.newPage({ storageState: await owner.storageState() });
  const second = await browser.newPage();
  const late = await browser.newPage();
  try {
    await result(await second.request.post('/api/auth/login', { data: { email, password } }));
    await enter(first, room.inviteUrl);
    await enter(second, room.inviteUrl);
    await enter(guest, room.inviteUrl, 'Гість');
    await startRecording(first);
    await expect(badge(guest)).toBeVisible();
    await startRecording(second);
    await button(guest, 'Увімкнути камеру').click();
    await waitForVideo(first);
    await stopRecording(first);

    // A fresh participant also checks the authoritative snapshot, independent of event timing.
    await enter(late, room.inviteUrl, 'Новий учасник');
    await expect(badge(guest)).toBeVisible();
    await expect(badge(late)).toBeVisible();
    await expect(button(second, 'Зупинити запис')).toBeEnabled();
    await stopRecording(second);
    await expect(badge(guest)).toHaveCount(0);
    await expect(badge(late)).toHaveCount(0);
  } finally {
    await Promise.all([first.close(), second.close(), late.close()]);
  }
});

test('Запис · швидке повернення після F5 не відновлює індикатор', async ({ owner, browser, page: guest }) => {
  const room = await result(await owner.post('/api/rooms', { data: meeting }));
  const host = await browser.newPage({ storageState: await owner.storageState() });
  try {
    await enter(host, room.inviteUrl);
    await enter(guest, room.inviteUrl, 'Гість');
    await startRecording(host);
    await expect(badge(guest)).toBeVisible();
    await host.reload();
    await button(host, 'Приєднатися до конференції').click();
    await expect(button(host, 'Розпочати запис')).toBeEnabled();
    await expect(badge(guest)).toHaveCount(0);
    await expect(badge(host)).toHaveCount(0);
    await startRecording(host);
    await expect(badge(guest)).toBeVisible();
    await button(host, 'Увімкнути камеру').click();
    await waitForVideo(host);
    await stopRecording(host);
    await expect(badge(guest)).toHaveCount(0);
  } finally {
    await host.close();
  }
});

test('QA-02 · вихід в іншій вкладці закриває доступ до записів, але зберігає файл власнику', async ({ owner, page }) => {
  const { email } = await result(await owner.get('/api/users/me'));
  const room = await result(await owner.post('/api/rooms', { data: meeting }));
  const login = () => page.request.post('/api/auth/login', { data: { email, password } }).then(result);
  await login();
  await enter(page, room.inviteUrl);
  await button(page, 'Увімкнути камеру').click();
  await startRecording(page);
  await waitForVideo(page);
  await stopRecording(page);
  await page.goto('/dashboard/recordings');
  const download = button(page, 'Завантажити');
  await expect(download).toBeEnabled();
  const tab = await page.context().newPage();
  await tab.goto('/dashboard');
  await button(tab, 'Вийти').click();
  await expect(button(tab, 'Увійти в систему')).toBeVisible();
  await page.bringToFront();
  await expect(download).toHaveCount(0);
  await expect(page.getByText(room.title, { exact: true })).toHaveCount(0);
  await login();
  await page.goto('/dashboard/recordings');
  await expect(download).toBeEnabled();
  const saved = page.waitForEvent('download');
  await download.click();
  expect(await (await saved).failure()).toBeNull();

  // An expired cookie can arrive without any storage event, even with a dialog open.
  await page.getByRole('button', { name: /Видалити запис/ }).click();
  const confirm = page.getByRole('dialog').getByRole('button', { name: 'Видалити', exact: true });
  await expect(confirm).toBeVisible();
  await result(await page.request.post('/api/auth/logout', { data: {} }));
  await confirm.click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText(/обліковий запис/i);
  await login();
  await page.goto('/dashboard/recordings');
  await expect(download).toBeEnabled();
  await page.getByRole('button', { name: /Видалити запис/ }).click();
  await confirm.click();
  await expect(page.getByText('Ще немає записів')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Ще немає записів')).toBeVisible();
});
