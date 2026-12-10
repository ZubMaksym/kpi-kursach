import { expect, type Page } from '@playwright/test';
import { meeting, result, test } from './fixtures';

async function confirmRemoval(page: Page, title: string, action: RegExp) {
  const row = page.getByRole('row').filter({ hasText: title });
  await row.getByRole('button', { name: action }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(title);
  await dialog.getByRole('button', { name: action }).click();
  await expect(row).toHaveCount(0);
}

test('Планування через північ, скасування запланованої та видалення швидкої зустрічі', async ({ owner, browser }) => {
  const page = await browser.newPage({ storageState: await owner.storageState(), timezoneId: 'UTC' });
  try {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const nextDay = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const title = 'Нічна зустріч';
    await page.goto('/dashboard/schedule');
    await page.getByLabel('Назва конференції').fill(title);
    await page.getByLabel(/Дата й час початку/).fill(tomorrow + 'T23:45');
    const end = page.getByLabel(/Дата й час завершення/);
    await end.fill(tomorrow + 'T23:30');
    await page.getByRole('button', { name: /Зберегти та згенерувати/ }).click();
    expect(await result(await owner.get('/api/rooms'))).toHaveLength(0);
    await end.fill(nextDay + 'T00:30');
    await page.getByRole('button', { name: /Зберегти та згенерувати/ }).click();
    await expect(page.getByRole('heading', { name: 'Зустріч заплановано' })).toBeVisible();
    const [scheduled] = await result(await owner.get('/api/rooms'));
    expect(scheduled.endsAt).toBe(nextDay + 'T00:30:00.000Z');
    const quick = await result(await owner.post('/api/rooms', { data: meeting }));
    expect(quick.endsAt).toBeNull();
    await page.goto('/dashboard/meetings');
    const row = page.getByRole('row').filter({ hasText: title });
    await expect(row).toContainText('23:45');
    await expect(row).toContainText('00:30');
    await row.getByRole('button', { name: /Скасувати/ }).click();
    await page.keyboard.press('Escape');
    await expect(row).toBeVisible();
    await confirmRemoval(page, title, /Скасувати зустріч/);
    await confirmRemoval(page, meeting.title, /Видалити/);
    await page.reload();
    await expect(page.getByRole('row').filter({ hasText: title })).toHaveCount(0);
    for (const room of [quick, scheduled]) {
      expect((await owner.get(`/api/rooms/${room.code}`)).status()).toBe(404);
    }
  } finally {
    await page.close();
  }
});

test('Після кінця вікна порожні кімнати закриваються, зайнята приймає учасників до останнього виходу', async ({ owner, browser, page: guest }) => {
  test.setTimeout(100_000);
  const start = Date.now() + 9000;
  const end = start + 7000;
  const data = { ...meeting, startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString() };
  const create = () => owner.post('/api/rooms', { data }).then(result);
  const [open, empty, quick] = await Promise.all([create(), create(), owner.post('/api/rooms', { data: meeting }).then(result)]);
  const hostContext = await browser.newContext({ storageState: await owner.storageState() });
  const host = await hostContext.newPage();
  try {
    await host.goto(open.inviteUrl);
    await host.getByRole('button', { name: 'Приєднатися до конференції' }).click();
    await expect(host.getByText('Наживо', { exact: true })).toBeVisible();
    const dashboard = await host.context().newPage();
    await dashboard.goto('/dashboard/meetings');
    const expiredRow = dashboard.getByRole('row').filter({ hasText: empty.code });
    await expect(expiredRow).toBeVisible();
    const state = async (code: string) => (await result(await owner.get('/api/rooms'))).find((room: { code: string }) => room.code === code);
    await expect.poll(async () => (await state(empty.code)).endedAt, { timeout: 65_000 }).toBeTruthy();
    await expect(expiredRow).toHaveCount(0, { timeout: 40_000 });
    await expect(dashboard.getByRole('row').filter({ hasText: open.code })).toBeVisible();
    expect((await state(quick.code)).endedAt).toBeNull();
    expect((await state(open.code)).endedAt).toBeNull();
    await guest.goto(open.inviteUrl);
    await guest.getByLabel('Ваше ім’я').fill('Слухач');
    await guest.getByRole('button', { name: 'Приєднатися до конференції' }).click();
    await expect(guest.getByText('Наживо', { exact: true })).toBeVisible();
    await host.close();
    await expect(guest.getByText('Наживо', { exact: true })).toBeVisible();
    expect((await state(open.code)).endedAt).toBeNull();
    await guest.close();
    await expect.poll(async () => (await state(open.code)).endedAt, { timeout: 65_000 }).toBeTruthy();
    expect((await owner.post(`/api/rooms/${open.code}/join`, { data: {} })).status()).toBe(410);
    const history = await browser.newPage({ storageState: await owner.storageState() });
    try {
      await history.goto('/dashboard/history');
      await expect(history.getByRole('row').filter({ hasText: open.code })).toBeVisible();
      await history.getByRole('row').filter({ hasText: open.code }).getByRole('button', { name: /Видалити/ }).click();
      await history.getByRole('dialog').getByRole('button', { name: /Видалити/ }).click();
      await expect(history.getByRole('row').filter({ hasText: open.code })).toHaveCount(0);
    } finally { await history.close(); }
  } finally {
    await hostContext.close();
  }
});
