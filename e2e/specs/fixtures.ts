import { mailboxApi } from '../environment';
import { expect, test as base, type APIRequestContext, type APIResponse, type TestInfo } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export const password = 'Local-Test-840';
export function testEmail() { return `test-${randomUUID()}@example.test`; }

export async function result(response: APIResponse) {
  expect(response.ok(), `${response.status()} ${new URL(response.url()).pathname}`).toBeTruthy();
  return response.json();
}

// Respect production limits during setup and teardown. Do not replay ambiguous failures.
async function provision(info: TestInfo, operation: () => Promise<APIResponse>) {
  const response = await operation();
  if (response.status() !== 429) return result(response);
  const seconds = Number(response.headers()['retry-after'] ?? 60);
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 60) return result(response);
  info.setTimeout(info.timeout + 65_000);
  await delay((seconds + 1) * 1000);
  return result(await operation());
}

export async function removeTestAccount(client: APIRequestContext, info: TestInfo, currentPassword = password) {
  await provision(info, () => client.delete('/api/users/me', { data: { password: currentPassword } }));
}

export function registerTestAccount(client: APIRequestContext, info: TestInfo, name: string) {
  const data = { email: testEmail(), name, password };
  return provision(info, () => client.post('/api/auth/register', { data }));
}

export const test = base.extend<{ owner: APIRequestContext }>({
  owner: async ({ request }, use, info) => {
    await registerTestAccount(request, info, 'Організатор');
    try {
      await use(request);
    } finally {
      await removeTestAccount(request, info);
    }
  },
});

export const meeting = { title: 'Командний дзвінок', allowGuests: true, generatePassword: false };

type Letter = { ID: string; Subject: string; To: { Address: string }[] };

export async function readTestMail(client: APIRequestContext, email: string, subject?: string) {
  let id: string | undefined;
  await expect.poll(async () => {
    const box = await result(await client.get(`${mailboxApi}/messages`));
    id = box.messages.find((letter: Letter) => letter.To.some(to => to.Address === email)
      && (!subject || letter.Subject.includes(subject)))?.ID;
    return !!id;
  }).toBe(true);
  const mail = await result(await client.get(`${mailboxApi}/message/${id}`));
  await client.delete(`${mailboxApi}/messages`, { data: { IDs: [id] } });
  return mail.Text as string;
}
