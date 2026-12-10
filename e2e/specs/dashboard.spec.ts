import { appOrigin } from '../environment';
import { expect, type Page } from '@playwright/test';
import { meeting, password, removeTestAccount, result, test, testEmail } from './fixtures';

async function assertWidth(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('Підготовка · гостьовий вхід із паролем та відмова у доступі до камери', async ({ owner, page }) => {
  const room = await result(await owner.post('/api/rooms', { data: { ...meeting, generatePassword: true } }));
  // Simulate a browser permission denial without touching real capture devices.
  await page.addInitScript(() => {
    if (navigator.mediaDevices) {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        value: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')),
      });
    }
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  await page.getByLabel('Код або посилання').fill(room.inviteUrl);
  await page.getByRole('button', { name: 'Далі', exact: true }).click();
  await expect(page).toHaveURL(room.inviteUrl);
  await page.getByLabel('Ваше ім’я').fill('Світлана');
  await page.getByLabel('Пароль зустрічі', { exact: true }).fill('wrong');
  const join = page.getByRole('button', { name: 'Приєднатися до конференції' });
  await expect(join).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Увімкнути камеру' }).click();
  const mediaError = await page.evaluate(() => window.isSecureContext
    ? (typeof navigator.mediaDevices?.getUserMedia === 'function' ? 'Браузер не надав доступ' : 'недоступні в цьому браузері')
    : 'відкрийте зустріч через HTTPS');
  await expect(page.getByRole('alert').filter({ hasText: mediaError })).toBeVisible();
  await expect(page.getByText(/Режим перегляду. Камера й мікрофон вимкнені/)).toBeVisible();
  await join.click();
  await expect(page.getByText(/правильний пароль кімнати/)).toBeVisible();
  await expect(join).toBeEnabled();
  await page.setViewportSize({ width: 375, height: 812 });
  await assertWidth(page);
});

test('Кабінет · реєстрація, планування, повторний вхід і мобільний вигляд', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const email = testEmail();
  await page.goto('/');
  await page.getByRole('link', { name: 'Реєстрація' }).click();
  await page.getByLabel('Ім’я', { exact: true }).fill('Леся');
  await page.getByLabel('Електронна пошта', { exact: true }).fill(email);
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Створити акаунт' }).click();
  await expect(page).toHaveURL(/dashboard$/);
  try {
    await page.getByRole('link', { name: /Запланувати конференцію/ }).click();
    await page.getByLabel('Назва конференції').fill('Рев’ю проєкту');
    const start = new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
    await page.getByLabel(/Дата й час початку/).fill(start);
    await page.getByRole('button', { name: /Зберегти та згенерувати/ }).click();
    await expect(page.getByRole('heading', { name: 'Зустріч заплановано' })).toBeVisible();
    const link = await page.getByLabel('Посилання для запрошення').inputValue();
    expect(new URL(link).origin).toBe(appOrigin);
    expect(new URL(link).pathname).toMatch(/^\/rooms\/[a-f0-9]{16}$/);
    await page.getByRole('button', { name: 'Вийти' }).click();
    await expect(page).toHaveURL(appOrigin + '/');
    await page.setViewportSize({ width: 375, height: 812 });
    await assertWidth(page);
    await page.getByLabel('Електронна пошта', { exact: true }).fill(email);
    await page.getByLabel('Пароль', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Увійти в систему' }).click();
    const hostedMeeting = page.getByRole('cell', { name: 'Рев’ю проєкту Організатор', exact: true });
    await expect(hostedMeeting).toBeVisible();
    await page.reload();
    await expect(hostedMeeting).toBeVisible();
    await assertWidth(page);
    const code = page.getByText(link.split('/').pop()!, { exact: true });
    await expect(code).toBeVisible();
    const lines = await code.evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getClientRects().length;
    });
    expect(lines).toBe(1);
  } finally {
    if (!(await page.request.get('/api/users/me')).ok()) {
      await page.request.post('/api/auth/login', { data: { email, password } });
    }
    await removeTestAccount(page.request, info);
  }
});
