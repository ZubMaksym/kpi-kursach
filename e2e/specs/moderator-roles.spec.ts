import { expect, test, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const moderatorPanel = 'Панель керування учасниками';
const participantPanel = 'Учасники зустрічі';
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const panel = (page: Page, name = moderatorPanel) => page.getByRole('dialog', { name });
const member = (scope: Locator, name: string) => scope.getByRole('listitem').filter({ hasText: name });
const action = (scope: Locator, verb: string, name: string) => button(scope, `${verb} · ${name}`);
const quickMeeting = (page: Page) => page.getByRole('link', { name: 'Створити швидку зустріч' });

async function submitAccountForm(page: Page, submit: Locator, method: string, pathname: string) {
  const submitAndObserve = async () => {
    const [response] = await Promise.all([
      page.waitForResponse(response => response.request().method() === method && new URL(response.url()).pathname === pathname),
      submit.click(),
    ]);
    return response;
  };
  let response = await submitAndObserve();
  const statuses = [response.status()];
  if (response.status() === 429) {
    const seconds = Number(await response.headerValue('retry-after') ?? 60);
    if (Number.isFinite(seconds) && seconds >= 0 && seconds <= 60) {
      const info = test.info();
      info.setTimeout(info.timeout + 65_000);
      await delay((seconds + 1) * 1000);
      response = await submitAndObserve();
      statuses.push(response.status());
    }
  }
  if (method === 'DELETE') {
    await test.info().attach('Статуси видалення профілю', { body: statuses.join(' → '), contentType: 'text/plain' });
  }
  expect(response.ok(), `${method} ${pathname}: HTTP ${response.status()}`).toBe(true);
}

async function register(page: Page, name: string, password: string) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Реєстрація', exact: true }).click();
  await page.getByLabel('Ім’я', { exact: true }).fill(name);
  await page.getByLabel('Електронна пошта', { exact: true }).fill(`${name}@example.test`);
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await submitAccountForm(page, button(page, 'Створити акаунт'), 'POST', '/api/auth/register');
}

async function removeAccount(page: Page, name: string, password: string) {
  await page.goto('/dashboard/profile');
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await button(page, 'Видалити профіль').click();
  const dialog = page.getByRole('dialog', { name: 'Видалити профіль?' });
  await dialog.getByLabel('Пароль', { exact: true }).fill(password);
  await submitAccountForm(page, button(dialog, 'Видалити профіль'), 'DELETE', '/api/users/me');
  await expect(button(page, 'Увійти в систему')).toBeVisible();
}

async function enter(page: Page, invitation: string, guest?: string) {
  await page.goto(invitation);
  if (guest) await page.getByLabel('Ваше ім’я', { exact: true }).fill(guest);
  await button(page, 'Приєднатися до конференції').click();
  await expect(page.getByText('Наживо', { exact: true })).toBeVisible({ timeout: 15_000 });
}

async function expectProtectedMember(scope: Locator, name: string, role: string) {
  const row = member(scope, name);
  await expect(row.getByText(role, { exact: true })).toBeVisible();
  await expect(row.getByText('Увімкнено', { exact: true })).toBeVisible();
  await expect(row.getByRole('button')).toHaveCount(0);
}

test('UC-07 · призначення і відкликання модератора, межі ролі та запит на мікрофон', async ({ browser, browserName, baseURL }) => {
  test.skip(browserName !== 'chromium', 'Для перевірки потрібен синтетичний мікрофон Chromium.');
  test.setTimeout(120_000);
  const run = `qa-roles-${randomUUID().slice(0, 8)}`;
  const password = `Local-Test-8-${randomUUID()}`;
  const owner = `${run}-owner`;
  const moderator = `${run}-mod`;
  const peer = `${run}-peer`;
  const guest = `${run}-guest`;
  const [ownerContext, moderatorContext, peerContext, guestContext] = await Promise.all(
    Array.from({ length: 4 }, () => browser.newContext({ baseURL, ignoreHTTPSErrors: true, locale: 'uk-UA' })),
  );
  const [ownerPage, modPage, peerPage, guestPage] = await Promise.all(
    [ownerContext, moderatorContext, peerContext, guestContext].map(context => context.newPage()),
  );
  const accounts: { page: Page; name: string }[] = [];
  const cleanupErrors: unknown[] = [];

  try {
    for (const [page, name] of [[ownerPage, owner], [modPage, moderator], [peerPage, peer]] as const) {
      await register(page, name, password);
      accounts.push({ page, name });
      await expect(quickMeeting(page)).toBeVisible();
    }

    await quickMeeting(ownerPage).click();
    await ownerPage.getByLabel('Назва конференції').fill(run);
    await expect(ownerPage.getByRole('checkbox', { name: 'Дозволити вхід гостям без акаунта' })).toBeChecked();
    await button(ownerPage, 'Зберегти та згенерувати посилання').click();
    const invitation = await ownerPage.getByRole('link', { name: 'Приєднатися до зустрічі' }).getAttribute('href');
    expect(invitation).toBeTruthy();

    await enter(ownerPage, invitation!);
    await enter(modPage, invitation!);
    await enter(peerPage, invitation!);
    await enter(guestPage, invitation!, guest);
    await button(ownerPage, 'Увімкнути мікрофон').click();
    await button(peerPage, 'Увімкнути мікрофон').click();
    await button(guestPage, 'Увімкнути мікрофон').click();

    await test.step('Підвищення оновлює відкриту панель і зберігається після повторного входу', async () => {
      await button(ownerPage, moderatorPanel).click();
      await button(modPage, participantPanel).click();
      await expect(panel(modPage, participantPanel).getByRole('button', { name: /^Видалити/ })).toHaveCount(0);
      await action(panel(ownerPage), 'Призначити модератором', moderator).click();
      await action(panel(ownerPage), 'Призначити модератором', peer).click();
      await expect(panel(modPage)).toBeVisible();
      await expect(member(panel(modPage), moderator).getByText('Модератор', { exact: true })).toBeVisible();
      await button(panel(modPage), 'Закрити').click();
      await button(modPage, 'Покинути зустріч').click();
      await expect(modPage.getByRole('heading', { name: 'Ви покинули зустріч' })).toBeVisible();
      await expect(button(modPage, 'Завершити для всіх')).toHaveCount(0);
      await expect(member(panel(ownerPage), moderator)).toHaveCount(0);
      await expect(peerPage.getByText('Наживо', { exact: true })).toBeVisible();
      await enter(modPage, invitation!);
      await button(modPage, moderatorPanel).click();
      await expect(member(panel(modPage), moderator).getByText('Модератор', { exact: true })).toBeVisible();
    });

    await test.step('Модератор має дії лише щодо звичайного учасника', async () => {
      await expectProtectedMember(panel(modPage), owner, 'Організатор');
      await expectProtectedMember(panel(modPage), peer, 'Модератор');
      await expect(action(panel(modPage), 'Призначити модератором', guest)).toHaveCount(0);
      await expect(button(panel(modPage), 'Заблокувати вхід')).toHaveCount(0);
      await expect(button(panel(modPage), 'Вимкнути мікрофони всім')).toHaveCount(0);
      await action(panel(modPage), 'Вимкнути звук', guest).click();

      const request = button(guestPage, 'Запросити дозвіл на мікрофон');
      await request.click();
      await expect(button(guestPage, 'Запит на мікрофон надіслано')).toBeDisabled();
      await action(panel(modPage), 'Відхилити запит на мікрофон', guest).click();
      await expect(request).toBeEnabled();
      await request.click();
      await action(panel(modPage), 'Дозволити мікрофон', guest).click();
      await button(guestPage, 'Увімкнути мікрофон').click();
      await expect(action(panel(modPage), 'Вимкнути звук', guest)).toBeEnabled();
    });

    await test.step('Пониження діє у відкритій панелі та після перепідключення', async () => {
      await action(panel(ownerPage), 'Відкликати роль модератора', moderator).click();
      const readOnly = panel(modPage, participantPanel);
      await expect(readOnly).toBeVisible();
      await expect(member(readOnly, guest)).toBeVisible();
      await expect(readOnly.getByRole('button', { name: /^(Видалити|Вимкнути|Дозволити|Запросити звук)/ })).toHaveCount(0);
      await expect(member(readOnly, moderator).getByText('Модератор', { exact: true })).toHaveCount(0);
      await modPage.reload();
      await button(modPage, 'Приєднатися до конференції').click();
      await expect(modPage.getByText('Наживо', { exact: true })).toBeVisible();
      await expect(button(modPage, moderatorPanel)).toHaveCount(0);
      await button(modPage, participantPanel).click();
      await expect(member(readOnly, guest).getByRole('button')).toHaveCount(0);
    });

    await test.step('Повторне призначення повертає видалення звичайного учасника', async () => {
      await action(panel(ownerPage), 'Призначити модератором', moderator).click();
      await action(panel(modPage), 'Видалити', guest).click();
      await button(panel(modPage), 'Підтвердити видалення').click();
      await expect(guestPage.getByRole('heading', { name: 'Вас видалено із зустрічі' })).toBeVisible();
      await expect(member(panel(modPage), guest)).toHaveCount(0);
    });

    await test.step('Власник може видалити модератора після відкликання ролі', async () => {
      const ownerPanel = panel(ownerPage);
      const revoke = action(ownerPanel, 'Відкликати роль модератора', peer);
      const remove = action(ownerPanel, 'Видалити', peer);
      await expect(member(ownerPanel, peer).getByText('Модератор', { exact: true })).toBeVisible();
      await expect(revoke).toBeEnabled();
      await expect(remove).toHaveCount(0);
      await revoke.click();
      await expect(remove).toBeEnabled();
      await remove.click();
      await button(ownerPanel, 'Підтвердити видалення').click();
      await expect(peerPage.getByRole('heading', { name: 'Вас видалено із зустрічі' })).toBeVisible();
      await expect(member(ownerPanel, peer)).toHaveCount(0);
    });

    await button(panel(ownerPage), 'Закрити').click();
    await button(ownerPage, 'Покинути зустріч').click();
    await button(ownerPage.getByRole('dialog', { name: 'Покинути зустріч?' }), 'Завершити для всіх').click();
    await expect(modPage.getByRole('heading', { name: 'Зустріч завершено для всіх' })).toBeVisible();
  } finally {
    for (const { page, name } of accounts.reverse()) {
      try {
        await removeAccount(page, name, password);
      } catch (error) {
        cleanupErrors.push(new Error(`${name}@example.test: ${String(error)}`));
      }
    }
    await Promise.all([ownerContext, moderatorContext, peerContext, guestContext].map(context => context.close()));
    if (cleanupErrors.length) {
      await test.info().attach('Помилки очищення тестових акаунтів', { body: cleanupErrors.map(String).join('\n'), contentType: 'text/plain' });
      expect.soft(cleanupErrors, 'Усі створені акаунти мають бути видалені').toEqual([]);
    }
  }
});
