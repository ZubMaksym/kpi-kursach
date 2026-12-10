import { expect, type Page, type WebSocketRoute } from '@playwright/test';
import { meeting, result, test, testEmail } from './fixtures';

test('Аватар організатора й піднята рука видимі в іншого учасника', async ({ owner, browser, page: guest }) => {
  await guest.setContent('<div style="width:48px;height:48px;background:#155a8c"></div>');
  const avatar = await guest.locator('div').screenshot();
  await result(await owner.post('/api/users/me/avatar', {
    multipart: { file: { name: 'avatar.png', mimeType: 'image/png', buffer: avatar } },
  }));
  const room = await result(await owner.post('/api/rooms', { data: meeting }));
  const host = await browser.newPage({ storageState: await owner.storageState() });
  try {
    await host.goto(room.inviteUrl);
    await host.getByRole('button', { name: 'Приєднатися до конференції' }).click();
    await expect(host.getByText('Наживо', { exact: true })).toBeVisible();
    await guest.goto(room.inviteUrl);
    await guest.getByLabel('Ваше ім’я').fill('Гість із запитанням');
    await guest.getByRole('button', { name: 'Приєднатися до конференції' }).click();
    for (const page of [host, guest]) {
      const photo = page.locator('.tile .avatar img').first();
      await expect(photo).toBeVisible();
      await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    }
    await guest.getByRole('button', { name: /Підняти руку/ }).click();
    await host.getByRole('button', { name: 'Панель керування учасниками' }).click();
    const row = host.getByRole('dialog').getByRole('listitem').filter({ hasText: 'Гість із запитанням' });
    await expect(row).toContainText(/рук[ау]|руку/i);
    await guest.getByRole('button', { name: /Опустити руку/ }).click();
    await expect(row).not.toContainText(/рук[ау]|руку/i);
  } finally {
    await host.close();
  }
});

declare global {
  interface Window {
    handChimes: number;
    endedHandChimes: number;
  }
}

async function watchHandChimes(page: Page) {
  await page.addInitScript(() => {
    window.handChimes = 0;
    window.endedHandChimes = 0;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (at?: number) {
      if (this.frequency.value === 660) {
        window.handChimes += 1;
        this.addEventListener('ended', () => { window.endedHandChimes += 1; }, { once: true });
      }
      start.call(this, at);
    };
  });
  return () => page.evaluate(() => window.handChimes);
}

test('Сигнал піднятої руки звучить тільки після нової дії іншого учасника', async ({ owner, browser, page: guest }) => {
  const room = await result(await owner.post('/api/rooms', { data: meeting }));
  const host = await browser.newPage({ storageState: await owner.storageState() });
  const lateGuest = await browser.newPage();
  const upgraded: { client: WebSocketRoute; server: WebSocketRoute }[] = [];
  try {
    await host.routeWebSocket(/\/socket\.io\/\?.*transport=websocket/, client => {
      const server = client.connectToServer();
      client.onMessage(message => {
        server.send(message);
        if (message === '5') upgraded.push({ client, server });
      });
    });
    const [hostChimes, guestChimes, lateChimes] = await Promise.all(
      [host, guest, lateGuest].map(watchHandChimes),
    );

    async function enter(page: Page, guestName?: string) {
      await page.goto(room.inviteUrl);
      if (guestName) await page.getByLabel('Ваше ім’я').fill(guestName);
      await page.getByRole('button', { name: 'Приєднатися до конференції' }).click();
      await expect(page.getByText('Наживо', { exact: true })).toBeVisible();
      // A gesture in the active room also unlocks audio on browsers requiring fresh activation.
      await page.getByRole('heading', { name: room.title, exact: true }).click();
    }

    await enter(host);
    await enter(guest, 'Гість із запитанням');
    await expect.poll(() => upgraded.length).toBeGreaterThan(0);
    const raise = guest.getByRole('button', { name: 'Підняти руку', exact: true });
    const lower = guest.getByRole('button', { name: 'Опустити руку', exact: true });

    await raise.click();
    await expect(lower).toBeVisible();
    await expect.poll(hostChimes).toBe(1);
    expect(await guestChimes()).toBe(0);

    // The initial state and the join broadcast both carry the already raised hand.
    await enter(lateGuest, 'Новий гість');
    await expect(lateGuest.locator('.tile-hand')).toHaveCount(1);
    expect(await lateChimes()).toBe(0);

    const previousConnections = upgraded.length;
    const { client, server } = upgraded[previousConnections - 1];
    await Promise.all([client.close({ code: 4001 }), server.close({ code: 4001 })]);
    await expect.poll(() => upgraded.length).toBeGreaterThan(previousConnections);
    await expect(host.getByText('Наживо', { exact: true })).toBeVisible();
    await expect(host.locator('.tile-hand')).toHaveCount(1);
    expect(await hostChimes()).toBe(1);

    await lower.click();
    await expect(host.locator('.tile-hand')).toHaveCount(0);
    await expect(lateGuest.locator('.tile-hand')).toHaveCount(0);
    expect(await hostChimes()).toBe(1);
    expect(await lateChimes()).toBe(0);

    await expect.poll(() => host.evaluate(() => window.endedHandChimes)).toBe(1);
    await raise.click();
    await expect.poll(hostChimes).toBe(2);
    await expect.poll(lateChimes).toBe(1);
    expect(await guestChimes()).toBe(0);
  } finally {
    await Promise.all([host.close(), lateGuest.close()]);
  }
});

test('Діагностика API англійською, повідомлення про довгий пароль у формі зрозуміле українською', async ({ page }) => {
  const password = 'ДовгийПароль8'.repeat(9);
  const email = testEmail();
  const response = await page.request.post('/api/auth/register', { data: { email, name: 'Леся', password } });
  expect(response.status()).toBe(400);
  const diagnostic = await response.json();
  expect(diagnostic.code).toMatch(/^[A-Z][A-Z0-9_]+$/);
  expect(diagnostic.message).toMatch(/[a-z]/i);
  expect(diagnostic.message).not.toMatch(/[а-яіїє]/iu);
  await page.goto('/register');
  await page.getByLabel('Ім’я', { exact: true }).fill('Леся');
  await page.getByLabel('Електронна пошта', { exact: true }).fill(email);
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Створити акаунт' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText(/парол/i);
  await expect(page.getByRole('main')).not.toContainText(/байт|UTF-?8|bcrypt|\b72\b/i);
});
