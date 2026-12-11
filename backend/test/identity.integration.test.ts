import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { test } from 'node:test';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { createClient } from 'redis';
import type { Request } from 'express';
import { AuthModule } from '../src/iam/auth.module';
import { accountCookie, SessionService } from '../src/iam/session.service';
import { Audit } from '../src/audit/audit.service';
import { AuditModule } from '../src/audit/audit.module';
import { HttpErrors } from '../src/common/filters/http-errors.filter';
import { Mail } from '../src/integrations/mail/mail.service';
import { PrismaModule } from '../src/database/prisma.module';
import { PrismaService } from '../src/database/prisma.service';
import { SettingsModule } from '../src/config/settings.module';
import { TransportEventsModule } from '../src/common/events/transport-events.module';
import { UserModule } from '../src/modules/users/user.module';

@Module({ imports: [SettingsModule, PrismaModule, AuditModule, TransportEventsModule, AuthModule, UserModule] })
class IdentityTestModule {}

const databaseUrl = process.env.TEST_DATABASE_URL;
const redisUrl = process.env.TEST_AUTH_REDIS_URL;

// Each test uses a unique account. The optional Redis endpoint belongs to the isolated test environment.
test('email confirmation and session revocation across identity service instances', { skip: !databaseUrl, timeout: 30000 }, async t => {
  Object.assign(process.env, {
    DATABASE_URL: databaseUrl,
    APP_URL: 'http://localhost:3001', LIVEKIT_URL: 'http://localhost:7880',
    LIVEKIT_PUBLIC_URL: 'ws://localhost:3001/livekit', LIVEKIT_API_KEY: 'test',
    LIVEKIT_API_SECRET: 'test-secret',
    JWT_SECRET: 'identity-integration-key-0123456789abcdef',
    LOG_DIR: '.test-runtime/identity-logs',
  });
  if (redisUrl) process.env.AUTH_REDIS_URL = redisUrl;
  else delete process.env.AUTH_REDIS_URL;

  const mail: { to: string; text: string }[] = [];
  t.mock.method(Mail.prototype, 'send', async (to: string, _subject: string, text: string) => {
    mail.push({ to, text });
  });

  const launch = async () => {
    const app = await NestFactory.create(IdentityTestModule, { logger: false, abortOnError: false });
    t.after(() => app.close());
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new HttpErrors(app.get(Audit)));
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
    await app.listen(0, '127.0.0.1');
    const port = (app.getHttpServer().address() as AddressInfo).port;
    const request = (path: string, options: { cookie?: string; expected?: string; method?: string; body?: object } = {}) => {
      const headers = new Headers();
      if (options.cookie) headers.set('Cookie', options.cookie);
      if (options.expected) headers.set('X-Expected-User-Id', options.expected);
      if (options.body) headers.set('Content-Type', 'application/json');
      return fetch(`http://127.0.0.1:${port}/api${path}`, {
        method: options.method ?? (options.body ? 'POST' : 'GET'),
        headers, body: options.body ? JSON.stringify(options.body) : undefined,
      });
    };
    return { app, request };
  };

  const primary = await launch();
  const secondary = await launch();
  const db = primary.app.get(PrismaService);
  const email = `identity-${randomUUID()}@example.test`;
  const password = 'СильнийТест2026';
  const claims = (cookie: string) => primary.app.get(SessionService).accountClaims({ headers: { cookie } } as Request)!;

  const registration = await primary.request('/auth/register', { body: { email, password, name: 'Тест' } });
  const account = await payload(registration, 201);
  const cookie = sessionCookie(registration);
  const subject = account.id;
  assert.match(subject, /^[0-9a-f-]{36}$/);
  assert.equal(account.emailVerified, false);
  assert.equal((await payload(await secondary.request('/users/me', { cookie }), 200)).emailVerified, false);
  assert.equal((await secondary.request('/auth/resend-verification', { body: {} })).status, 401);
  assert.equal((await secondary.request('/auth/resend-verification', { cookie, body: {}, expected: randomUUID() })).status, 409);
  assert.equal((await payload(await secondary.request('/auth/resend-verification', { cookie, body: {} }), 429)).code,
    'VERIFICATION_RATE_LIMITED');
  assert.equal(mail.length, 1);
  assert.equal(mail[0].to, email);

  const token = mailToken(mail[0].text, 'verify-email');
  const stored = await db.emailVerification.findUniqueOrThrow({ where: { userId: subject } });
  assert.equal(stored.digest, createHash('sha256').update(token).digest('hex'));
  await db.emailVerification.update({
    where: { userId: subject }, data: { sentAt: new Date(0), expiresAt: new Date(0) },
  });
  const verify = (token: string) => secondary.request('/auth/verify-email', { body: { token } });
  assert.equal((await payload(await verify(token), 400)).code, 'INVALID_VERIFICATION_TOKEN');

  const resend = (app: typeof primary) => app.request('/auth/resend-verification', { cookie, body: {}, expected: subject });
  assert.deepEqual((await Promise.all([resend(primary), resend(secondary)])).map(result => result.status).sort(), [200, 429]);
  assert.equal(mail.length, 2);
  assert.equal(mail[1].to, email);
  assert.equal((await verify(token)).status, 400);
  const nextToken = mailToken(mail[1].text, 'verify-email');
  const confirmations = await Promise.all([verify(nextToken), verify(nextToken)]);
  assert.deepEqual(confirmations.map(result => result.status), [200, 200]);
  assert.equal((await payload(await secondary.request('/users/me', { cookie }), 200)).emailVerified, true);
  assert.equal((await resend(primary)).status, 200);
  assert.equal(mail.length, 2);

  const login = (password: string) => primary.request('/auth/login', { body: { email, password } });
  let loginResponse = await login(password);
  assert.equal((await payload(loginResponse, 200)).emailVerified, true);
  let signedCookie = sessionCookie(loginResponse);
  if (redisUrl) {
    // Issuance can safely fall back while Redis connects. Wait for the positive-cache path.
    for (let attempt = 0; claims(signedCookie).v !== 3 && attempt < 10; attempt++) {
      await wait(100);
      loginResponse = await login(password);
      signedCookie = sessionCookie(loginResponse);
    }
  }

  assert.equal(claims(signedCookie).v, redisUrl ? 3 : 2);
  const secondSessions = secondary.app.get(SessionService);
  const query = t.mock.method(secondSessions as unknown as { activeAccount: () => unknown }, 'activeAccount');
  const identity = () => secondSessions.readIdentity({ headers: { cookie: signedCookie } } as Request);
  assert.deepEqual(await identity(), { id: claims(signedCookie).sid, user: { id: subject } });
  assert.equal(query.mock.callCount(), redisUrl ? 0 : 1);

  const logout = (cookie: string) => primary.request('/auth/logout', { cookie, body: {}, expected: subject });
  assert.equal((await logout(signedCookie)).status, 200);
  // The edge admission check is cryptographic only. The application guard rejects the revoked token.
  assert.equal((await secondary.request('/auth/verify', { cookie: signedCookie })).status, 204);
  assert.equal(await identity(), null);
  assert.equal((await secondary.request('/users/me/avatar', { cookie: signedCookie })).status, 401);
  assert.equal((await secondary.request('/users/me', { cookie })).status, 200);

  if (redisUrl) {
    const cache = createClient({ url: redisUrl });
    await cache.connect();
    t.after(() => cache.destroy());
    const key = `conference:auth:session:${claims(cookie).sid}`;
    await cache.del(key);
    assert.equal((await secondary.request('/users/me/avatar', { cookie })).status, 404);
    assert.equal(await cache.exists(key), 0, 'SQL fallback must not repopulate Redis grants');
  }

  const oldSession = await db.session.create({ data: { userId: subject, expiresAt: new Date(Date.now() + 60000) } });
  const legacyJwt = primary.app.get(JwtService).sign({ sub: subject, sid: oldSession.id }, {
    issuer: 'conference-backend', audience: 'account', expiresIn: 60,
  });
  const legacy = `${accountCookie}=${legacyJwt}`;
  assert.equal(claims(legacy).v, 1);
  assert.equal((await secondary.request('/users/me/avatar', { cookie: legacy })).status, 404);
  const beforeReset = sessionCookie(await login(password));
  assert.equal(claims(beforeReset).v, redisUrl ? 3 : 2);
  assert.equal((await primary.request('/auth/forgot-password', { body: { email } })).status, 200);
  const resetToken = mailToken(mail.at(-1)!.text, 'reset-password');
  const newPassword = 'НовийПароль2026';
  assert.equal((await primary.request('/auth/reset-password', { body: { token: resetToken, password: newPassword } })).status, 200);
  assert.equal((await secondary.request('/users/me/avatar', { cookie: legacy })).status, 401);
  assert.equal((await secondary.request('/users/me/avatar', { cookie })).status, 401);

  assert.equal((await secondary.request('/users/me/avatar', { cookie: beforeReset })).status, 401);

  const postResetLogin = await login(newPassword);
  assert.equal(postResetLogin.status, 200);
  const afterReset = sessionCookie(postResetLogin);
  // Force a PostgreSQL deadlock error on the first deletion attempt. Sequences keep their advances
  // across rollbacks, so the second attempt must run the full account transaction and commit.
  const checkpoint = `test_identity_${randomUUID().replaceAll('-', '')}`;
  await db.$executeRawUnsafe(`CREATE SEQUENCE ${checkpoint}`);
  try {
    await db.$executeRawUnsafe(`
      CREATE FUNCTION ${checkpoint}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD.id = '${subject}'::uuid AND nextval('${checkpoint}') = 1 THEN
          RAISE EXCEPTION 'Test account-delete deadlock' USING ERRCODE = '40P01';
        END IF;
        RETURN OLD;
      END $$`);
    await db.$executeRawUnsafe(`CREATE TRIGGER ${checkpoint} BEFORE DELETE ON "User"
      FOR EACH ROW EXECUTE FUNCTION ${checkpoint}()`);
    assert.equal((await primary.request('/users/me', {
      cookie: afterReset, body: { password: newPassword }, method: 'DELETE',
    })).status, 200);
    const [sequence] = await db.$queryRawUnsafe<{ last_value: bigint }[]>(`SELECT last_value FROM ${checkpoint}`);
    assert.equal(sequence.last_value, 2n);
  } finally {
    await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${checkpoint} ON "User"`);
    await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${checkpoint}()`);
    await db.$executeRawUnsafe(`DROP SEQUENCE IF EXISTS ${checkpoint}`);
  }
  assert.equal((await secondary.request('/users/me/avatar', { cookie: afterReset })).status, 401);
  assert.equal(await db.user.findUnique({ where: { id: subject } }), null);
});

async function payload(response: Response, expected: number) {
  const body = await response.json();
  assert.equal(response.status, expected, JSON.stringify(body));
  return body;
}

function sessionCookie(response: Response) {
  const cookie = response.headers.getSetCookie().find(value => value.startsWith(`${accountCookie}=`))?.split(';')[0];
  assert.ok(cookie);
  return cookie;
}

function mailToken(text: string, action: 'verify-email' | 'reset-password') {
  const token = text.match(new RegExp(`/${action}\\?token=([\\w-]{43})`))?.[1];
  assert.ok(token);
  return token;
}
