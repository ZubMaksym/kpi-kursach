import { expect } from '@playwright/test';
import { meeting, result, test } from './fixtures';

test('Шлюз · перевірка JWT, джерела запиту й закритих маршрутів SFU', async ({ owner }) => {
  const session = (await owner.storageState()).cookies.find(cookie => cookie.name === 'conference_session');
  expect(!!session).toBe(true);
  const tampered = session!.value.split('.');
  tampered[1] = 'e30';
  const spoof = await owner.post('/api/rooms', {
    data: meeting, headers: { Cookie: `conference_session=${tampered.join('.')}` },
  });
  expect(spoof.status()).toBe(401);
  const crossSite = await owner.post('/api/rooms', {
    data: meeting, headers: { Origin: 'https://example.invalid' },
  });
  expect(crossSite.status()).toBe(403);
  expect(await result(await owner.get('/api/rooms'))).toEqual([]);
  expect((await owner.get('/api/auth/verify')).status()).toBe(404);
  expect((await owner.get('/livekit/rtc/validate')).status()).toBe(401);
  expect((await owner.get('/livekit/twirp/livekit.RoomService/ListRooms')).status()).toBe(404);
  const { code } = await result(await owner.post('/api/rooms', { data: meeting }));
  const admission = await result(await owner.post(`/api/rooms/${code}/join`, { data: {} }));
  const validation = await owner.get('/livekit/rtc/validate', {
    headers: { Authorization: `Bearer ${admission.livekitToken}` },
  });
  expect(validation.status()).toBe(200);
});

test('Кімната · відхилення чужого посилання й відновлення після помилки', async ({ page }) => {
  await page.goto('/join');
  const field = page.getByLabel(/Код або посилання/);
  await field.fill('https://example.invalid/settings');
  await field.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: /перевірте код/i })).toBeVisible();
  await field.fill('0000000000000000');
  await field.press('Enter');
  await expect(page).toHaveURL(/rooms\/0000000000000000$/);
  await expect(page.getByRole('alert').filter({ hasText: /не знайдено/i })).toBeVisible();
});
