import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { NestFactory } from '@nestjs/core';
import { AuthModule } from '../src/iam/auth.module';
import { accountCookie, SessionService } from '../src/iam/session.service';
import { PersonalCalendarModule } from '../src/modules/calendar/personal-calendar.module';
import { PersonalCalendarService } from '../src/modules/calendar/personal-calendar.service';
import { AuditModule } from '../src/audit/audit.module';
import { PrismaModule } from '../src/database/prisma.module';
import { PrismaService } from '../src/database/prisma.service';
import { SettingsModule } from '../src/config/settings.module';
import { TransportEventsModule } from '../src/common/events/transport-events.module';
import { CalendarService } from '../src/modules/rooms/calendar/calendar.service';
import { LiveKitService } from '../src/modules/rooms/livekit.service';
import { RoomModule } from '../src/modules/rooms/room.module';
import { RoomService } from '../src/modules/rooms/room.service';

const databaseUrl = process.env.TEST_DATABASE_URL;
const appOrigin = 'http://localhost:3001';
const eventsScope = 'https://www.googleapis.com/auth/calendar.events.owned';
const metadataScope = 'https://www.googleapis.com/auth/calendar.calendars.readonly';
const calendarRoute = '/api/users/me/calendar';
const callbackRoute = `${calendarRoute}/callback`;
const eventsUrl = 'https://www.googleapis.com/calendar/v3/calendars';

test('Персональний Google Calendar через HTTP і PostgreSQL', { skip: !databaseUrl, timeout: 30000 }, async t => {
  Object.assign(process.env, {
    DATABASE_URL: databaseUrl, APP_URL: appOrigin,
    JWT_SECRET: 'jwt-key-for-local-calendar-0123456789abcdef',
    LIVEKIT_URL: 'http://localhost:7880', LIVEKIT_PUBLIC_URL: 'ws://localhost:3001/livekit',
    LIVEKIT_API_KEY: 'local-key', LIVEKIT_API_SECRET: 'local-calendar-livekit-secret',
    GOOGLE_CALENDAR_ID: 'shared@example.test', GOOGLE_CALENDAR_ACCESS_TOKEN: 'shared-token',
    GOOGLE_CALENDAR_OAUTH_CLIENT_ID: 'personal-client', GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: 'personal-secret',
    GOOGLE_CALENDAR_OAUTH_REDIRECT_URI: appOrigin + callbackRoute,
    GOOGLE_CALENDAR_TOKEN_KEY: Buffer.alloc(32, 10).toString('base64'),
    LOG_DIR: '.test-runtime/test-logs',
  });
  class CalendarTestModule {}
  const app = await NestFactory.create({
    module: CalendarTestModule,
    imports: [SettingsModule, AuditModule, PrismaModule, TransportEventsModule, AuthModule, PersonalCalendarModule, RoomModule],
  }, { logger: false, abortOnError: false });
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  const db = app.get(PrismaService);
  const sessions = app.get(SessionService);
  const personal = app.get(PersonalCalendarService);
  const rooms = app.get(RoomService);
  t.mock.method(app.get(LiveKitService), 'end', async () => {});
  const calendar = new CalendarService(personal);
  const users: string[] = [];
  t.after(async () => {
    await db.user.deleteMany({ where: { id: { in: users } } });
    await app.close();
  });
  const createUser = async () => {
    const user = await db.user.create({ data: {
      email: `calendar-${randomUUID()}@example.test`, name: 'Організатор', passwordHash: 'test',
    } });
    users.push(user.id);
    return user.id;
  };
  const cookieFor = async (userId: string) => {
    const session = await db.session.create({ data: { userId, expiresAt: new Date(Date.now() + 60_000) } });
    return `${accountCookie}=${await sessions.accountToken(userId, session)}`;
  };
  const userA = await createUser();
  const userB = await createUser();
  const cookieA = await cookieFor(userA);
  const cookieB = await cookieFor(userB);
  const otherSessionOfA = await cookieFor(userA);

  const challenges = new Map<string, string>();
  const eventRequests: [string, string, string | null][] = [];
  const exchanges: string[] = [];
  let exchangeStarted!: () => void;
  let resolveExchange!: () => void;
  const exchanging = new Promise<void>(resolve => { exchangeStarted = resolve; });
  const exchangeCanFinish = new Promise<void>(resolve => { resolveExchange = resolve; });
  const fetchHttp = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.startsWith('http://127.0.0.1:')) return fetchHttp(url, init);
    if (url === 'https://oauth2.googleapis.com/token') {
      const form = init.body as URLSearchParams;
      if (form.get('grant_type') === 'refresh_token') {
        const refresh = form.get('refresh_token');
        assert.match(refresh!, /^refresh-(first|second)$/);
        return Response.json({ access_token: refresh!.replace('refresh-', 'access-'), expires_in: 3600 });
      }
      const code = form.get('code')!;
      exchanges.push(code);
      if (code === 'in-flight') {
        exchangeStarted();
        await exchangeCanFinish;
      }
      assert.equal(form.get('client_id'), 'personal-client');
      assert.equal(form.get('redirect_uri'), appOrigin + callbackRoute);
      assert.equal(createHash('sha256').update(form.get('code_verifier')!).digest('base64url'), challenges.get(code));
      return Response.json({ refresh_token: `refresh-${code}`, access_token: `access-${code}`, scope: `${eventsScope} ${metadataScope}` });
    }
    const bearer = new Headers(init.headers).get('authorization');
    if (url === `${eventsUrl}/primary`) {
      return Response.json({ id: `${bearer?.replace('Bearer access-', '')}@example.test` });
    }
    assert.ok(url.startsWith(eventsUrl + '/'));
    eventRequests.push([init.method!, url, bearer]);
    return new Response(null, { status: 204 });
  });

  const http = (path: string, cookie = '', method = 'GET', extraHeaders: Record<string, string> = {}) => fetch(
    `http://127.0.0.1:${port}${path}`, { redirect: 'manual', method, headers: { cookie, ...extraHeaders } },
  );
  const begin = async (cookie: string, code: string) => {
    const response = await http(calendarRoute + '/connect', cookie, 'POST');
    assert.equal(response.status, 201);
    const url = new URL((await response.json()).url);
    assert.equal(url.origin, 'https://accounts.google.com');
    assert.equal(url.searchParams.get('scope'), `${eventsScope} ${metadataScope}`);
    assert.equal(url.searchParams.get('access_type'), 'offline');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    const challenge = url.searchParams.get('code_challenge')!;
    assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
    challenges.set(code, challenge);
    return url.searchParams.get('state')!;
  };
  const callback = async (state: string, code: string, cookie: string, result: 'connected' | 'error') => {
    const response = await http(`${callbackRoute}?${new URLSearchParams({ state, code })}`, cookie);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), `${appOrigin}/dashboard/profile?calendar=${result}`);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  };

  assert.equal((await http(calendarRoute)).status, 401);
  assert.deepEqual(await (await http(calendarRoute, cookieA)).json(), { connected: false, available: true });
  assert.equal((await http(calendarRoute + '/connect', cookieA, 'POST', { 'x-expected-user-id': userB })).status, 409);

  const expired = await begin(cookieA, 'expired');
  await db.calendarOAuthState.update({ where: { userId: userA }, data: { expiresAt: new Date(0) } });
  await callback(expired, 'expired', cookieA, 'error');

  const first = await begin(cookieA, 'first');
  const storedState = await db.calendarOAuthState.findUniqueOrThrow({ where: { userId: userA } });
  assert.equal(storedState.digest, createHash('sha256').update(first).digest('hex'));
  await callback(first, 'first', cookieB, 'error');
  await callback(first, 'first', otherSessionOfA, 'error');
  await callback(first, 'first', '', 'error');
  await callback(first, 'first', cookieA, 'connected');
  await callback(first, 'first', cookieA, 'error');
  assert.deepEqual(exchanges, ['first']);
  assert.deepEqual(await (await http(calendarRoute, cookieA)).json(), { connected: true, available: true });
  assert.deepEqual(await (await http(calendarRoute, cookieB)).json(), { connected: false, available: true });
  const connection = await db.calendarConnection.findUniqueOrThrow({ where: { userId: userA } });
  assert.equal(connection.calendarId, 'first@example.test');
  assert.ok(Buffer.from(connection.encryptedRefreshToken, 'base64').length > 28);
  assert.notEqual(connection.encryptedRefreshToken, 'refresh-first');

  const targetA = await calendar.targetFor(userA);
  const targetB = await calendar.targetFor(userB);
  assert.equal(targetA?.calendarId, 'first@example.test');
  assert.equal(targetB?.calendarId, 'shared@example.test');
  const created = await rooms.create(userA, {
    title: 'Особиста зустріч', startsAt: new Date(Date.now() + 3600_000).toISOString(),
    allowGuests: true, generatePassword: false,
  });
  const storedRoom = await db.room.findUniqueOrThrow({ where: { code: created.code } });
  assert.equal(created.calendarStatus, 'synced');
  assert.equal(storedRoom.calendarId, 'first@example.test');
  assert.equal(storedRoom.calendarPersonal, true);
  assert.equal(storedRoom.calendarEventId, storedRoom.id.replaceAll('-', ''));
  const room = { id: storedRoom.id, title: storedRoom.title };
  const invite = 'https://conference.test/rooms/test';
  const eventId = storedRoom.calendarEventId;
  await rooms.deleteRoom(created.code, userA);
  assert.equal(await db.roomCleanup.findUnique({ where: { code: created.code } }), null);
  assert.equal(await calendar.removeStored(room.id, userB, targetA!, invite), false);

  const cancelled = await begin(cookieA, 'cancelled');
  assert.deepEqual(await (await http(calendarRoute, cookieA, 'DELETE')).json(), { ok: true });
  await callback(cancelled, 'cancelled', cookieA, 'error');
  assert.equal(await calendar.removeStored(room.id, userA, targetA!, invite), false);
  assert.equal((await calendar.targetFor(userA))?.calendarId, 'shared@example.test');
  const second = await begin(cookieA, 'second');
  await callback(second, 'second', cookieA, 'connected');
  assert.equal(await calendar.removeStored(room.id, userA, targetA!, invite), false);
  assert.equal((await calendar.targetFor(userA))?.calendarId, 'second@example.test');
  const inFlight = await begin(cookieA, 'in-flight');
  const completing = callback(inFlight, 'in-flight', cookieA, 'error');
  await exchanging;
  try {
    await callback(inFlight, 'in-flight', cookieA, 'error');
    assert.deepEqual(await (await http(calendarRoute, cookieA, 'DELETE')).json(), { ok: true });
  } finally {
    resolveExchange();
    await completing;
  }
  assert.deepEqual(await (await http(calendarRoute, cookieA)).json(), { connected: false, available: true });
  assert.deepEqual(exchanges, ['first', 'second', 'in-flight']);
  assert.deepEqual(eventRequests, [
    ['POST', `${eventsUrl}/first%40example.test/events`, 'Bearer access-first'],
    ['DELETE', `${eventsUrl}/first%40example.test/events/${eventId}`, 'Bearer access-first'],
  ]);
});
