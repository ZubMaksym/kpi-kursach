import { expect } from '@playwright/test';
import { meeting, registerTestAccount, removeTestAccount, result, test } from './fixtures';

test('QA-01 · відкрита форма не змінює профіль іншої людини', async ({ owner, page }, info) => {
  const first = await result(await owner.get('/api/users/me'));
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto('/dashboard/profile');
  const name = page.getByLabel('Ім’я', { exact: true });
  await expect(name).toHaveValue(first.name);
  await name.fill('Редагування старої форми');

  // Replace the cookie without a client-side notification to exercise missed events.
  const second = await registerTestAccount(page.request, info, 'Інший користувач');
  try {
    await page.getByRole('button', { name: 'Зберегти ім’я' }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText(/обліковий запис змінився/i);
    await expect(page.getByText('Ім’я збережено.', { exact: true })).toHaveCount(0);
    expect((await result(await page.request.get('/api/users/me'))).name).toBe(second.name);
    expect((await result(await owner.get('/api/users/me'))).name).toBe(first.name);
    await page.goto('/dashboard/profile');
    await expect(name).toHaveValue(second.name);
    await name.fill('Нове ім’я');
    await page.getByRole('button', { name: 'Зберегти ім’я' }).click();
    await expect(page.getByText('Ім’я збережено.', { exact: true })).toBeVisible();
    await page.reload();
    await expect(name).toHaveValue('Нове ім’я');
  } finally {
    await removeTestAccount(page.request, info);
  }
});

test('QA-03 · зміна гостьової сесії потребує повторного підтвердження імені', async ({ owner, page }) => {
  const room = await result(await owner.post('/api/rooms', { data: meeting }));
  await page.goto(room.inviteUrl);
  await page.getByLabel('Ваше ім’я').fill('Псевдонім');
  await page.context().addCookies((await owner.storageState()).cookies);
  const admissions: number[] = [];
  page.on('response', response => {
    if (response.ok() && response.url().endsWith('/join')) admissions.push(response.status());
  });
  await page.getByRole('button', { name: 'Приєднатися до конференції' }).click();
  await expect(page.getByText(/Перевірте ім’я перед приєднанням/)).toBeVisible();
  expect(admissions).toHaveLength(0);
  await expect(page.getByRole('heading', { name: 'Підготовка до входу' })).toBeVisible();
  await expect(page.getByText('Наживо', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Організатор', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Приєднатися до конференції' }).click();
  await expect(page.getByText('Наживо', { exact: true })).toBeVisible();
  expect(admissions).toHaveLength(1);
});

test('API · ідентичність із форми перевіряється до зміни даних і входу', async ({ owner, page }) => {
  const me = await result(await owner.get('/api/users/me'));
  const stale = { 'X-Expected-User-Id': '07a2ca45-0b37-495b-8827-b480045fe494' };
  const current = { 'X-Expected-User-Id': me.id };
  const guest = { 'X-Expected-User-Id': 'guest' };
  const patch = await owner.patch('/api/users/me', { data: { name: 'Інше ім’я' }, headers: stale });
  expect(patch.status()).toBe(409);
  expect((await result(await owner.get('/api/users/me'))).name).toBe(me.name);
  expect((await owner.post('/api/rooms', { data: meeting, headers: stale })).status()).toBe(409);
  expect(await result(await owner.get('/api/rooms'))).toEqual([]);
  const room = await result(await owner.post('/api/rooms', { data: meeting, headers: current }));
  const join = `/api/rooms/${room.code}/join`;
  const data = { name: 'Псевдонім' };
  expect((await owner.post(join, { data, headers: guest })).status()).toBe(409);
  expect((await page.request.post(join, { data, headers: current })).status()).toBe(409);
  const admitted = await result(await page.request.post(join, { data, headers: guest }));
  expect(admitted.participant).toMatchObject({ name: data.name, isHost: false });
});

test('Планування · неіснуючий місцевий час не змінює годину зустрічі', async ({ owner, browser }) => {
  const page = await browser.newPage({ storageState: await owner.storageState(), timezoneId: 'Europe/Kyiv' });
  try {
    // Use a known spring gap, independent of when the suite is run.
    await page.clock.setFixedTime(new Date('2025-01-01T10:00:00Z'));
    await page.goto('/dashboard/schedule');
    await page.getByLabel('Назва конференції').fill('Зміна часу');
    await page.getByLabel(/Дата й час початку/).fill('2025-03-30T03:30');
    const creates: string[] = [];
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().endsWith('/api/rooms')) creates.push(request.url());
    });
    await page.getByRole('button', { name: /Зберегти та згенерувати/ }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText(/час не існує/i);
    expect(creates).toHaveLength(0);
    expect(await result(await owner.get('/api/rooms'))).toEqual([]);
  } finally {
    await page.close();
  }
});
