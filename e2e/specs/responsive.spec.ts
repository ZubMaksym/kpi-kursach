import { expect, type Page } from '@playwright/test';
import { meeting, result, test } from './fixtures';

const viewports = [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 820, height: 1180 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
];

async function checkPageWidth(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    // A media query can reveal text that requests another font subset on the next frame.
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth), {
      message: `${new URL(page.url()).pathname} at ${viewport.width}px`,
      timeout: 2000,
    }).toBeLessThanOrEqual(0);
  }
}

test('Вхід і реєстрація · клавіатура, зменшена анімація й вузький екран', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const password = page.getByLabel('Пароль', { exact: true });
  await expect(password).toBeVisible();
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'До основного вмісту' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await page.setViewportSize(viewports[0]);
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole('link', { name: 'Забули пароль?' })).toBeInViewport({ ratio: 1 });
  await checkPageWidth(page);
  const joinByCode = page.getByRole('link', { name: 'Вхід за кодом' });
  await joinByCode.press('Enter');
  await expect(page.getByLabel('Код або посилання')).toBeFocused();
  await password.focus();
  await page.keyboard.press('Tab');
  const toggle = page.getByRole('button', { name: 'Показати пароль' });
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Space');
  await expect(password).toHaveAttribute('type', 'text');
  await page.keyboard.press('Space');
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('link', { name: 'Реєстрація' }).click();
  await expect(page.getByLabel('Ім’я', { exact: true })).toBeVisible();
  await checkPageWidth(page);
  await page.setViewportSize(viewports[1]);
  await joinByCode.click();
  await expect(page).toHaveURL(/\/join$/);
  const entry = page.getByLabel('Код або посилання');
  await entry.fill('це не код');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: /Перевірте код/ })).toBeVisible();
  await expect(entry).toHaveAttribute('aria-invalid', 'true');
  await expect(page).toHaveURL(/\/join$/);
  await checkPageWidth(page);
});

test('Довга назва кімнати · запрошення з клавіатури й мобільна модерація', async ({ owner, browser }) => {
  const title = 'Конференція'.repeat(10);
  const room = await result(await owner.post('/api/rooms', { data: { ...meeting, title } }));
  const page = await browser.newPage({ storageState: await owner.storageState(), reducedMotion: 'reduce' });
  try {
    await page.goto('/dashboard');
    const invite = page.getByRole('button', { name: /Запросити/ }).first();
    await expect(invite).toBeVisible();
    await checkPageWidth(page);
    await page.setViewportSize(viewports[0]);
    await invite.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Посилання для запрошення')).toHaveValue(room.inviteUrl);
    await expect.poll(() => dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect.soft(invite).toBeFocused({ timeout: 1500 });

    await page.goto(room.inviteUrl);
    const enter = page.getByRole('button', { name: 'Приєднатися до конференції' });
    await expect(enter).toBeVisible();
    await checkPageWidth(page);
    await page.setViewportSize(viewports[0]);
    await enter.click();
    await expect(page.getByText('Наживо', { exact: true })).toBeVisible();
    const participants = page.getByRole('button', { name: 'Панель керування учасниками' });
    await expect(participants).toBeInViewport({ ratio: 1 });
    await participants.focus();
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('button', { name: 'Заблокувати вхід' })).toBeEnabled();
    await expect.poll(() => dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await page.keyboard.press('Escape');
    await expect.soft(participants).toBeFocused({ timeout: 1500 });
    await checkPageWidth(page);
  } finally {
    await page.close();
  }
});
