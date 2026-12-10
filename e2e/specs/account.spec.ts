import { appOrigin } from '../environment';
import { expect } from '@playwright/test';
import { meeting, password, readTestMail, removeTestAccount, result, test, testEmail } from './fixtures';

test('UC-1/2 · реєстрація, оновлення профілю й одноразове відновлення доступу', async ({ request, playwright }, info) => {
  const email = testEmail();
  const register = (pwd: string) => request.post('/api/auth/register', {
    data: { name: 'Ірина', email, password: pwd },
  });
  expect((await register('short')).status()).toBe(400);
  const user = await result(await register(password));
  expect(user.email).toBe(email);
  expect(user.passwordHash).toBeUndefined();
  const cookie = (await request.storageState()).cookies.find(c => c.httpOnly);
  expect(cookie?.secure).toBe(true);
  const independent = await playwright.request.newContext({
    baseURL: appOrigin, ignoreHTTPSErrors: true,
  });
  const newPassword = 'New-Password-747';
  let changed = false;
  try {
    expect((await register(password)).status()).toBe(409);
    await result(await request.patch('/api/users/me', { data: { name: 'Ірина К.' } }));
    expect((await result(await request.get('/api/users/me'))).name).toBe('Ірина К.');
    expect((await request.post('/api/users/me/avatar', {
      multipart: { file: { name: 'spoof.png', mimeType: 'image/png', buffer: Buffer.from('not an image') } },
    })).status()).toBe(400);
    await result(await request.post('/api/auth/forgot-password', { data: { email } }));
    const token = (await readTestMail(request, email, 'Відновлення')).match(/token=([\w-]+)/)?.[1];
    expect(!!token).toBe(true);
    const reset = () => independent.post('/api/auth/reset-password', { data: { token, password: newPassword } });
    const attempts = await Promise.all([reset(), reset()]);
    changed = attempts.some(r => r.ok());
    expect(attempts.map(r => r.status()).sort()).toEqual([200, 400]);
    expect((await request.get('/api/users/me')).status()).toBe(401);
    const login = (pwd: string) => independent.post('/api/auth/login', { data: { email, password: pwd } });
    expect((await login(password)).status()).toBe(401);
    expect((await result(await login(newPassword))).name).toBe('Ірина К.');
  } finally {
    const current = changed ? newPassword : password;
    await independent.post('/api/auth/login', { data: { email, password: current } });
    await removeTestAccount(independent, info, current);
    await independent.dispose();
  }
});

test('UC-3/4 · приватність, планування й запрошення через локальний SMTP', async ({ owner, browser }) => {
  const guest = await browser.newContext();
  try {
    expect((await guest.request.post('/api/rooms', { data: meeting })).status()).toBe(401);
    const privateRoom = await result(await owner.post('/api/rooms', { data: { ...meeting, allowGuests: false } }));
    const join = (code: string) => guest.request.post(`/api/rooms/${code}/join`, { data: { name: 'Гість' } });
    expect((await join(privateRoom.code)).status()).toBe(403);
    const startsAt = new Date(Date.now() + 3_600_000).toISOString();
    const room = await result(await owner.post('/api/rooms', {
      data: { ...meeting, startsAt, generatePassword: true },
    }));
    expect(room.startsAt).toBe(startsAt);
    expect(room.calendarStatus).toBe('disabled');
    expect(room.password).toBeTruthy();
    expect((await join(room.code)).status()).toBe(403);
    const list = await result(await owner.get('/api/rooms'));
    expect(list).toHaveLength(2);
    expect(list.every((entry: object) => !('password' in entry) && !('passwordHash' in entry))).toBe(true);
    const email = testEmail();
    await result(await owner.post(`/api/rooms/${room.code}/invite`, { data: { email, password: room.password } }));
    const text = await readTestMail(owner, email);
    expect(text).toContain(room.inviteUrl);
    expect(text).toContain(room.password);
  } finally {
    await guest.close();
  }
});
