import { expect, type Page, type Route } from '@playwright/test';
import { setTimeout as delay } from 'node:timers/promises';
import { appOrigin } from '../environment';
import { meeting, password, readTestMail, removeTestAccount, result, test, testEmail } from './fixtures';

const verificationSubject = 'Підтвердження електронної пошти';
const invitationSubject = 'Запрошення на відеозустріч';
const saveMeeting = 'Зберегти та згенерувати посилання';

test.use({ timezoneId: 'UTC' });

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

function link(page: Page, name: string) {
  return page.getByRole('link', { name, exact: true });
}

function meetingRow(page: Page, title: string) {
  return page.getByRole('row').filter({ hasText: title });
}

function statistic(page: Page, label: string) {
  return page.locator('dl[aria-label] > div')
    .filter({ has: page.getByText(label, { exact: true }) }).locator('dd');
}

async function register(page: Page, name: string, email: string) {
  await page.goto('/register');
  await page.getByLabel('Ім’я', { exact: true }).fill(name);
  await page.getByLabel('Електронна пошта', { exact: true }).fill(email);
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await button(page, 'Створити акаунт').click();
}

async function readVerification(page: Page, email: string) {
  const body = await readTestMail(page.request, email, verificationSubject);
  const value = body.match(/https?:\/\/\S+\/verify-email\?\S+/)?.[0];
  expect(Boolean(value), 'лист містить посилання підтвердження').toBe(true);
  const url = new URL(value!);
  expect(url.origin).toBe(appOrigin);
  expect(url.pathname).toBe('/verify-email');
  return url;
}

async function verifyEmail(page: Page, url: URL) {
  await page.goto(url.href);
  await button(page, 'Підтвердити пошту').click();
  await expect(page.getByText('Електронну пошту підтверджено.', { exact: true })).toBeVisible();
}

function localTimeAfter(minutes: number) {
  return new Date(Date.now() + minutes * 60_000).toISOString().slice(0, 16);
}

test('Кабінет · підтверджена адреса бачить запрошення до скасування зустрічі', async ({ browser, page }, info) => {
  test.setTimeout(90_000);
  const inviteeContext = await browser.newContext({ baseURL: appOrigin, ignoreHTTPSErrors: true });
  const outsiderContext = await browser.newContext({ baseURL: appOrigin, ignoreHTTPSErrors: true });
  const invitee = await inviteeContext.newPage();
  const outsider = await outsiderContext.newPage();
  const inviteeEmail = testEmail();
  const outsiderEmail = testEmail();
  const organizerEmail = testEmail();
  const accounts: Page[] = [];
  const title = 'Заплановане інтерв’ю';

  try {
    for (const [account, name, email] of [
      [page, 'Організатор', organizerEmail], [invitee, 'Запрошена', inviteeEmail], [outsider, 'Сторонній', outsiderEmail],
    ] as const) {
      await register(account, name, email);
      await expect(account).toHaveURL(/\/dashboard$/);
      accounts.push(account);
    }

    const organizerVerification = await readVerification(page, organizerEmail);
    const inviteeVerification = await readVerification(invitee, inviteeEmail);
    const outsiderVerification = await readVerification(outsider, outsiderEmail);
    await verifyEmail(page, organizerVerification);
    await verifyEmail(outsider, outsiderVerification);

    await page.goto('/dashboard');
    await expect(statistic(page, 'Заплановано')).toHaveText('0');
    await link(page, 'Запланувати конференцію').click();
    await page.getByLabel('Назва конференції').fill(title);
    await page.getByLabel('Тип зустрічі').selectOption({ label: 'Інтерв’ю' });
    const start = localTimeAfter(45);
    const end = localTimeAfter(75);
    await page.getByLabel('Дата й час початку').fill(start);
    await page.getByLabel('Дата й час завершення').fill(end);
    await button(page, saveMeeting).click();
    await expect(page.getByRole('heading', { name: 'Зустріч заплановано' })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Тип зустрічі' })).toContainText('Інтерв’ю');
    const roomUrl = await page.getByLabel('Посилання для запрошення').inputValue();
    expect(new URL(roomUrl).origin).toBe(appOrigin);
    await page.getByLabel('Електронна пошта учасника').fill(inviteeEmail);
    await button(page, 'Надіслати запрошення').click();
    await expect(page.getByText(/Запрошення надіслано/)).toBeVisible();
    const invitation = await readTestMail(page.request, inviteeEmail, invitationSubject);
    expect(invitation.includes(roomUrl), 'лист містить посилання на заплановану кімнату').toBe(true);
    expect(invitation.includes(title), 'лист містить назву зустрічі').toBe(true);
    expect(invitation.includes(`Початок (UTC): ${start}:00.000Z`), 'початок у листі збігається з формою').toBe(true);
    expect(invitation.includes(`Кінець (UTC): ${end}:00.000Z`), 'кінець у листі збігається з формою').toBe(true);

    await invitee.reload();
    await expect(invitee.getByRole('heading', { name: 'Немає майбутніх зустрічей' })).toBeVisible();
    await verifyEmail(invitee, inviteeVerification);
    await invitee.goto('/dashboard/meetings');
    const invitedRow = meetingRow(invitee, title);
    await expect(invitedRow).toContainText('Учасник');
    await expect(invitedRow).toContainText('Інтерв’ю');
    await expect(invitedRow.getByRole('link', { name: /^Приєднатися/ })).toBeVisible();
    await expect(invitedRow.getByRole('button')).toHaveCount(0);

    await outsider.goto('/dashboard/meetings');
    await expect(outsider.getByRole('heading', { name: 'Немає майбутніх зустрічей' })).toBeVisible();
    await expect(meetingRow(outsider, title)).toHaveCount(0);

    await page.goto('/dashboard');
    const ownedRow = meetingRow(page, title);
    await expect(ownedRow).toContainText('Організатор');
    await expect(statistic(page, 'Заплановано')).toHaveText('1');
    await expect(statistic(page, 'Проведені інтерв’ю')).toHaveText('0');
    await ownedRow.getByRole('button', { name: /^Скасувати зустріч/ }).click();
    const cancelDialog = page.getByRole('dialog', { name: 'Скасувати зустріч?' });
    await cancelDialog.getByRole('button', { name: 'Скасувати зустріч', exact: true }).click();
    await expect(page.getByText('Зустріч скасовано.', { exact: true })).toBeVisible();
    await expect(statistic(page, 'Заплановано')).toHaveText('0');
    await invitee.reload();
    await expect(invitee.getByRole('heading', { name: 'Немає майбутніх зустрічей' })).toBeVisible();
    await expect(invitedRow).toHaveCount(0);
    await invitee.goto(roomUrl);
    await expect(invitee.getByText(/Кімнату не знайдено/)).toBeVisible();
  } finally {
    try {
      const cleanup = await Promise.allSettled(accounts.map(account => removeTestAccount(account.request, info)));
      for (const status of cleanup) {
        if (status.status === 'rejected') throw status.reason;
      }
    } finally {
      await Promise.all([inviteeContext.close(), outsiderContext.close()]);
    }
  }
});

test('Профіль · повторне надсилання замінює посилання для підтвердження пошти', async ({ page }, info) => {
  test.setTimeout(100_000);
  const email = testEmail();
  await register(page, 'Запит повторного листа', email);
  await expect(page).toHaveURL(/\/dashboard$/);
  try {
    const original = await readVerification(page, email);
    const resendAfter = Date.now() + 61_000;
    await link(page, 'Налаштування').click();
    const resend = page.getByRole('button', { name: /надіслати.*лист|повторно надіслати/i });
    await expect(resend).toBeVisible();
    // The server's one-minute resend cooldown cannot be advanced by the browser clock.
    await delay(Math.max(0, resendAfter - Date.now()));
    await resend.click();
    const replacement = await readVerification(page, email);
    expect(replacement.href !== original.href, 'повторний лист містить нове посилання').toBe(true);
    await page.goto(original.href);
    await button(page, 'Підтвердити пошту').click();
    await expect(page.getByText(/Посилання для підтвердження недійсне або прострочене/)).toBeVisible();
    await verifyEmail(page, replacement);
  } finally {
    await removeTestAccount(page.request, info);
  }
});

test('Кабінет · завершене інтерв’ю враховується в статистиці та історії', async ({ owner, page, browser }) => {
  const account = await result(await owner.get('/api/users/me'));
  await readTestMail(owner, account.email, verificationSubject);
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto('/dashboard');
  await expect(statistic(page, 'Проведені інтерв’ю')).toHaveText('0');
  await expect(statistic(page, 'Години у зустрічах')).toHaveText('0');
  await expect(statistic(page, 'Локальні записи')).toHaveText('0');

  const title = 'Проведене інтерв’ю';
  await link(page, 'Створити швидку зустріч').click();
  await page.getByLabel('Назва конференції').fill(title);
  await page.getByLabel('Тип зустрічі').selectOption({ label: 'Інтерв’ю' });
  await button(page, saveMeeting).click();
  const roomUrl = await page.getByLabel('Посилання для запрошення').inputValue();
  expect(new URL(roomUrl).origin).toBe(appOrigin);
  await link(page, 'Приєднатися до зустрічі').click();
  await button(page, 'Приєднатися до конференції').click();
  await expect(page.getByText('Наживо', { exact: true })).toBeVisible();
  await expect(button(page, 'Прикріпити файл')).toBeEnabled();
  const guest = await browser.newPage({ baseURL: appOrigin, ignoreHTTPSErrors: true });
  try {
    await guest.goto(roomUrl);
    await guest.getByLabel('Ваше ім’я').fill('Гість інтерв’ю');
    await button(guest, 'Приєднатися до конференції').click();
    await expect(guest.getByText('Наживо', { exact: true })).toBeVisible();
    await expect(page.getByText('Гість інтерв’ю', { exact: true }).first()).toBeVisible();
    await button(page, 'Покинути зустріч').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Завершити для всіх', exact: true }).click();
    await link(page, 'До кабінету').click();
  } finally {
    await guest.close();
  }
  await expect(statistic(page, 'Проведені інтерв’ю')).toHaveText('1');
  await expect(statistic(page, 'Завершено')).toHaveText('1');
  await link(page, 'Історія').click();
  await expect(meetingRow(page, title)).toContainText('Інтерв’ю');
});

test('Гостьовий вхід · обидві форми чекають на JavaScript', async ({ owner, page }) => {
  const account = await result(await owner.get('/api/users/me'));
  await readTestMail(owner, account.email, verificationSubject);
  const room = await result(await owner.post('/api/rooms', { data: meeting }));
  const scripts = /\/_next\/static\/.*\.js(?:\?|$)/;
  const posts: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST') posts.push(new URL(request.url()).pathname);
  });
  for (const path of ['/', '/join']) {
    let held = 0;
    let resume!: () => void;
    const ready = new Promise<void>(resolve => { resume = resolve; });
    const hold = async (route: Route) => {
      held++;
      await ready;
      await route.fallback();
    };
    await page.route(scripts, hold);
    try {
      await page.goto(path, { waitUntil: 'commit' });
      await expect.poll(() => held).toBeGreaterThan(0);
      const entry = page.getByLabel('Код або посилання', { exact: true });
      const submit = button(page, 'Далі');
      await expect(entry).toBeDisabled();
      await expect(submit).toBeDisabled();
      await submit.evaluate((control: HTMLButtonElement) => control.click());
      expect(posts).toEqual([]);

      resume();
      await entry.fill(path === '/' ? room.code : room.inviteUrl);
      await entry.press('Enter');
      await expect(page).toHaveURL(room.inviteUrl);
      await expect(page.getByRole('heading', { name: 'Підготовка до входу' })).toBeVisible();
      expect(posts).toEqual([]);
    } finally {
      resume();
      await page.unroute(scripts, hold);
    }
  }
});

test('Реєстрація · зайнята адреса позначається і блокує повторне надсилання', async ({ owner, page }, info) => {
  const account = await result(await owner.get('/api/users/me'));
  await readTestMail(owner, account.email, verificationSubject);
  const newAddress = testEmail();
  const email = page.getByLabel('Електронна пошта', { exact: true });
  const submit = button(page, 'Створити акаунт');
  await register(page, 'Тест дубля', account.email);
  await expect(page.getByText(/Цю електронну адресу вже зареєстровано/)).toBeVisible();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(submit).toBeDisabled();
  await email.fill(account.email.toUpperCase());
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(submit).toBeDisabled();
  await email.fill(newAddress);
  await expect(submit).toBeEnabled();
  await expect(email).not.toHaveAttribute('aria-invalid', 'true');
  await submit.click();
  await expect(page).toHaveURL(/\/dashboard$/);
  try {
    await readTestMail(page.request, newAddress, verificationSubject);
  } finally {
    await removeTestAccount(page.request, info);
  }
});
