import { expect, type Route } from '@playwright/test';
import { password, removeTestAccount, test, testEmail } from './fixtures';

test('Реєстрація чекає на JavaScript за повільного завантаження', async ({ page }, info) => {
  const scripts = /\/_next\/static\/.*\.js(?:\?|$)/;
  let held = 0;
  let resume!: () => void;
  const ready = new Promise<void>(resolve => { resume = resolve; });
  const hold = async (route: Route) => {
    held++;
    await ready;
    await route.fulfill({ response: await route.fetch() });
  };
  await page.route(scripts, hold);
  const postPaths: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST') postPaths.push(new URL(request.url()).pathname);
  });

  let registered = false;
  try {
    await page.goto('/register', { waitUntil: 'commit' });
    await expect.poll(() => held).toBeGreaterThan(0);
    const loading = page.getByRole('button', { name: 'Завантажуємо форму…', exact: true });
    const name = page.getByLabel('Ім’я', { exact: true });
    await expect(loading).toBeDisabled();
    await expect(name).toBeDisabled();
    await loading.evaluate((button: HTMLButtonElement) => button.click());
    expect(postPaths).toEqual([]);

    resume();
    await name.fill('Тест повільної сторінки');
    await page.getByLabel('Електронна пошта', { exact: true }).fill(testEmail());
    await page.getByLabel('Пароль', { exact: true }).fill(password);
    const sent = page.waitForResponse(response =>
      response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/auth/register',
    );
    await page.getByRole('button', { name: 'Створити акаунт', exact: true }).click();
    const response = await sent;
    registered = response.status() === 201;
    expect(response.status()).toBe(201);
    await expect(page).toHaveURL(/\/dashboard$/);
    expect(postPaths).not.toContain('/register');
  } finally {
    resume();
    if (registered) await removeTestAccount(page.request, info);
  }
});
