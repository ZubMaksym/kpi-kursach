import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer as http } from 'node:http';
import { createServer as net, type AddressInfo, type Socket as NetSocket } from 'node:net';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { test } from 'node:test';
import sharp from 'sharp';
import { NestFactory } from '@nestjs/core';
import { io, type Socket } from 'socket.io-client';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { configureApp } from '../src/main';
import { RoomAccess } from '../src/modules/rooms/room-access';
import { RoomService } from '../src/modules/rooms/room.service';

const databaseUrl = process.env.TEST_DATABASE_URL;
const appOrigin = 'http://localhost:3001';

type Ack = { ok: boolean; code?: string; message?: string };
type Message = { text: string | null; senderName: string; file?: { id: string; name: string } };
type State = {
  messages: Message[]; recording: boolean; locked: boolean;
  participants: {
    id: string; handRaised: boolean; micLocked: boolean; cameraLocked: boolean; micRequested: boolean;
    isHost: boolean; isModerator: boolean; isGuest: boolean;
  }[];
};

test('PostgreSQL, HTTP, Socket.IO та проксі LiveKit', { skip: !databaseUrl, timeout: 45000 }, async t => {
  const mail: string[] = [];
  const mailByRecipient = new Map<string, string[]>();
  const smtp = net(socket => {
    socket.setEncoding('utf8');
    socket.write('220 smtp.test ready\r\n');
    let pending = '';
    let body: string | null = null;
    let recipient = '';
    socket.on('data', (chunk: string) => {
      pending += chunk;
      const lines = pending.split('\r\n');
      pending = lines.pop()!;
      for (const line of lines) {
        if (body !== null) {
          if (line === '.') {
            const boundary = body.indexOf('\r\n\r\n');
            const headers = body.slice(0, boundary);
            const content = body.slice(boundary + 4);
            const decoded = /content-transfer-encoding:\s*base64/i.test(headers)
              ? Buffer.from(content, 'base64').toString('utf8')
              : content.replace(/=\r\n/g, '').replace(/=3D/g, '=');
            mail.push(decoded);
            const mailbox = mailByRecipient.get(recipient) ?? [];
            mailbox.push(decoded);
            mailByRecipient.set(recipient, mailbox);
            body = null;
            socket.write('250 accepted\r\n');
          } else {
            body += line + '\r\n';
          }
        } else if (/^RCPT TO:/i.test(line)) {
          recipient = /^RCPT TO:<([^>]+)>/i.exec(line)?.[1] ?? '';
          socket.write(recipient.startsWith('reject-') ? '550 recipient rejected\r\n' : '250 smtp.test\r\n');
        } else if (line === 'DATA') {
          body = '';
          socket.write('354 ready\r\n');
        } else if (line === 'QUIT') {
          socket.end('221 bye\r\n');
        } else {
          socket.write('250 smtp.test\r\n');
        }
      }
    });
  });
  const seen: { path: string; cookie?: string }[] = [];
  const sfu = http((request, response) => {
    const path = request.url!;
    seen.push({ path, cookie: request.headers.cookie });
    if (path.endsWith('/ListParticipants')) {
      response.writeHead(404, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ code: 'not_found', msg: 'room does not exist' }));
      return;
    }
    if (path === '/rtc/validate' || path.startsWith('/rtc/validate?')) {
      response.writeHead(200, { 'Set-Cookie': 'upstream=forbidden', 'Content-Type': 'text/plain' }).end('valid');
      return;
    }
    request.resume();
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(path.endsWith('/GetParticipant')
      ? JSON.stringify({ tracks: [{ sid: 'test-track', source: 'MICROPHONE' }] })
      : '{}');
  });
  sfu.on('upgrade', (request, socket) => {
    seen.push({ path: request.url!, cookie: request.headers.cookie });
    const accept = createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.write(Buffer.from([0x81, 0x03, 0x53, 0x44, 0x50]));
    socket.on('data', () => socket.end(Buffer.from([0x88, 0x02, 0x03, 0xe8])));
  });
  const upstreamSockets = new Set<NetSocket>();
  for (const server of [smtp, sfu]) {
    server.on('connection', socket => {
      upstreamSockets.add(socket);
      socket.once('close', () => upstreamSockets.delete(socket));
    });
  }
  await Promise.all([start(smtp), start(sfu)]);
  Object.assign(process.env, {
    DATABASE_URL: databaseUrl, APP_URL: appOrigin,
    JWT_SECRET: 'jwt-key-for-local-integration-0123456789abcdef',
    LIVEKIT_URL: address(sfu), LIVEKIT_PUBLIC_URL: 'ws://localhost:3001/livekit',
    LIVEKIT_API_KEY: 'local-integration-key',
    LIVEKIT_API_SECRET: 'livekit-local-integration-secret-0123456789abcdef',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: (smtp.address() as AddressInfo).port.toString(),
    SMTP_FROM: 'conference@example.test', SMTP_USER: '', SMTP_PASS: '',
    SMTP_SECURE: 'false', SMTP_REQUIRE_TLS: 'false', LOG_DIR: '.test-runtime/test-logs',
    GOOGLE_CALENDAR_ID: '', GOOGLE_CALENDAR_ACCESS_TOKEN: '',
  });
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  const sockets: Socket[] = [];
  t.after(async () => {
    sockets.forEach(socket => socket.disconnect());
    for (const socket of upstreamSockets) socket.destroy();
    await app.close();
    await Promise.all([new Promise<void>(resolve => smtp.close(() => resolve())), new Promise<void>(resolve => sfu.close(() => resolve()))]);
  });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  const base = address(app.getHttpServer());
  const unique = randomUUID();
  const email = `member-${unique}@example.test`;
  const initialPassword = 'Початковий2026';
  const changedPassword = 'Оновлений2026';
  const owner = requestClient(base);
  const guest = requestClient(base);
  const stranger = requestClient(base);
  const meeting = { title: 'Інтеграційна зустріч', allowGuests: true, generatePassword: true };

  assert.equal((await owner('/api/health')).status, 200);
  assert.equal((await owner('/api/users/me')).status, 401);
  assert.equal((await owner('/api/auth/register', { body: { name: 'Організатор', email, password: 'wrong' } })).status, 400);
  const registration = await owner('/api/auth/register', { body: { name: 'Організатор', email, password: initialPassword } });
  assert.equal(registration.status, 201);
  assert.match(registration.headers.get('set-cookie')!, /HttpOnly/i);
  assert.equal((await owner('/api/auth/verify')).status, 204);
  const ownerProfile = await registration.json();
  assert.equal(ownerProfile.email, email);
  assert.deepEqual(Object.keys(ownerProfile).sort(), ['avatarUrl', 'email', 'emailVerified', 'id', 'name']);
  assert.equal((await owner('/api/rooms', { body: meeting, headers: { Origin: 'https://foreign.test' } })).status, 403);

  assert.equal(ownerProfile.emailVerified, false);
  const signupToken = await receivedToken(mail, 'verify-email');
  assert.equal((await guest('/api/auth/verify-email', { body: { token: signupToken } })).status, 200);
  assert.equal((await guest('/api/auth/verify-email', { body: { token: signupToken } })).status, 200);
  assert.equal((await payload(await owner('/api/users/me'), 200)).emailVerified, true);

  const room = await payload(await owner('/api/rooms', { body: meeting }), 201);
  assert.equal(room.calendarStatus, 'disabled');
  assert.deepEqual(await payload(await owner('/api/rooms'), 200), [{
    code: room.code, title: room.title, startsAt: null, endsAt: null, endedAt: null, allowGuests: true,
    hasPassword: true, isHost: true, isModerator: false, kind: 'meeting', locked: false, inviteUrl: room.inviteUrl,
  }]);
  const future = await payload(await owner('/api/rooms', {
    body: { ...meeting, startsAt: new Date(Date.now() + 3600000).toISOString() },
  }), 201);
  assert.equal(Date.parse(future.endsAt) - Date.parse(future.startsAt), 3600000);
  assert.equal((await guest(`/api/rooms/${future.code}/join`, { body: { name: 'Марія', password: future.password } })).status, 403);
  const path = `/api/rooms/${room.code}`;
  assert.equal((await guest(`${path}/join`, { body: { name: 'Марія', password: 'invalid' } })).status, 403);
  const host = await payload(await owner(`${path}/join`, { body: {} }), 201);
  const member = await payload(await guest(`${path}/join`, {
    body: { name: 'Марія', password: room.password }, headers: expectedAccount('guest'),
  }), 201);
  assert.equal(member.participant.name, 'Марія');
  assert.equal((await owner(`${path}/invite`, { body: { email: 'guest@example.test', password: 'invalid' } })).status, 400);
  assert.equal((await owner(`${path}/invite`, { body: { email: 'guest@example.test', password: room.password } })).status, 201);
  assert.ok(mail.some(body => body.includes(room.code)));
  assert.doesNotMatch(mail.at(-1)!, /videoconf\.ics/);

  const calendarInvite = await owner(`/api/rooms/${future.code}/invite`, {
    body: { email: 'guest@example.test', password: future.password },
  });
  assert.equal(calendarInvite.status, 201);
  const calendarMail = mail.at(-1)!;
  assert.match(calendarMail, /filename=videoconf\.ics/);
  const templateText = calendarMail.match(/https:\/\/calendar\.google\.com\/calendar\/render\?[^\r\n]+/)?.[0];
  assert.ok(templateText);
  assert.equal(new URL(templateText).searchParams.get('location'), future.inviteUrl);
  assert.ok(calendarMail.includes(future.password));
  assert.ok(!templateText.includes(future.password));

  await t.test('QA-01/03: очікуваний акаунт перевіряється до змін профілю, кімнати, запрошення та входу', async () => {
    const changed = requestClient(base);
    const newUser = await payload(await changed('/api/auth/register', {
      body: { name: 'Інший організатор', email: `other-${unique}@example.test`, password: initialPassword },
    }), 201);
    const stale = expectedAccount(ownerProfile.id);
    const current = expectedAccount(newUser.id);
    const newRoom = await payload(await changed('/api/rooms', { body: meeting, headers: current }), 201);
    const sent = mail.length;

    await accountConflict(await changed('/api/users/me', {
      method: 'PATCH', body: { name: 'Не змінювати' }, headers: stale,
    }));
    await accountConflict(await changed('/api/users/me/avatar', { body: new FormData(), headers: stale }));
    await accountConflict(await changed('/api/users/me', {
      method: 'DELETE', body: { password: initialPassword }, headers: stale,
    }));
    await accountConflict(await changed('/api/rooms', { body: meeting, headers: stale }));
    await accountConflict(await changed(`/api/rooms/${newRoom.code}/invite`, {
      body: { email: 'stale@example.test' }, headers: stale,
    }));
    await accountConflict(await changed(`${path}/join`, {
      body: { name: 'Гість із відкритої форми', password: room.password }, headers: expectedAccount('guest'),
    }));

    const noSession = requestClient(base);
    await accountConflict(await noSession('/api/users/me', {
      method: 'PATCH', body: { name: 'Після виходу' }, headers: stale,
    }));
    assert.equal((await noSession('/api/users/me', {
      method: 'PATCH', body: { name: 'Перевірка авторизації' }, headers: expectedAccount('guest'),
    })).status, 401);
    const guestConflict = await noSession(`${path}/join`, { body: { name: 'Гість' }, headers: stale });
    assert.equal(guestConflict.headers.has('set-cookie'), false);
    await accountConflict(guestConflict);

    assert.deepEqual(await payload(await changed('/api/users/me'), 200), newUser);
    const createdRooms = await payload(await changed('/api/rooms'), 200);
    assert.deepEqual(createdRooms.map(({ code }: { code: string }) => code), [newRoom.code]);
    assert.equal(mail.length, sent);
    const db = app.get(PrismaService);
    assert.equal(await db.roomMember.count({ where: { userId: newUser.id, room: { code: room.code } } }), 0);

    const updated = await payload(await changed('/api/users/me', {
      method: 'PATCH', body: { name: 'Підтверджене ім’я' }, headers: current,
    }), 200);
    assert.equal(updated.name, 'Підтверджене ім’я');
    const authenticatedJoin = await payload(await changed(`${path}/join`, {
      body: { password: room.password }, headers: current,
    }), 201);
    assert.equal(authenticatedJoin.participant.name, updated.name);
    assert.equal((await changed('/api/users/me', {
      method: 'DELETE', body: { password: initialPassword }, headers: current,
    })).status, 200);
  });

  const connect = (token: string, origin = base) => {
    const socket = io(origin, { auth: { token }, transports: ['websocket'], reconnection: false, autoConnect: false, forceNew: true });
    sockets.push(socket);
    const state = stateOf(socket);
    socket.connect();
    return { socket, state };
  };
  let h = connect(host.roomToken);
  const g = connect(member.roomToken);
  assert.deepEqual((await h.state).messages, []);
  assert.deepEqual((await g.state).messages, []);
  assert.equal((await command(g.socket, 'moderation:end')).ok, false);
  assert.equal((await command(g.socket, 'moderation:recording', { recording: true })).ok, false);

  await t.test('запрошення до реєстрації видно лише після підтвердження адреси та успішного приймання поштою', async () => {
    const inviteeEmail = `invitee-${unique}@example.test`;
    const failedEmail = `reject-${unique}@example.test`;
    const database = app.get(PrismaService);
    assert.equal((await owner(`${path}/invite`, { body: { email: failedEmail } })).status, 503);
    assert.equal(await database.roomInvitation.count({ where: { email: failedEmail } }), 0);
    assert.equal((await owner(`${path}/invite`, { body: { email: inviteeEmail.toUpperCase() } })).status, 201);
    assert.equal(await database.roomInvitation.count({ where: { email: inviteeEmail } }), 1);

    const invitee = requestClient(base);
    await payload(await invitee('/api/auth/register', {
      body: { name: 'Запрошений учасник', email: inviteeEmail, password: initialPassword },
    }), 201);
    const own = await payload(await invitee('/api/rooms', { body: meeting }), 201);
    assert.deepEqual((await payload(await invitee('/api/rooms'), 200)).map((entry: { code: string }) => entry.code), [own.code]);
    for (let attempt = 0; attempt < 40 && !mailByRecipient.has(inviteeEmail); attempt++) await wait(50);
    const token = await receivedToken(mailByRecipient.get(inviteeEmail) ?? [], 'verify-email');
    await payload(await invitee('/api/auth/verify-email', { body: { token } }), 200);
    const listed = await payload(await invitee('/api/rooms'), 200);
    assert.deepEqual(listed.map((entry: { code: string }) => entry.code).sort(), [room.code, own.code].sort());
    const invited = listed.find((entry: { code: string }) => entry.code === room.code);
    assert.equal(invited.isHost, false);
    assert.equal(invited.isModerator, false);
    assert.equal(invited.hasPassword, true);
    for (const privateField of ['password', 'passwordHash', 'calendarEventId', 'ownerId', 'invitations']) {
      assert.ok(!Object.hasOwn(invited, privateField));
    }
  });

  await t.test('роль модератора синхронізується між сеансами й обмежує всі команди керування учасниками', async () => {
    const interview = await payload(await owner('/api/rooms', {
      body: { ...meeting, kind: 'interview', generatePassword: false },
    }), 201);
    const route = `/api/rooms/${interview.code}`;
    assert.equal(interview.kind, 'interview');
    assert.equal((await guest('/api/rooms/stats')).status, 401);
    const organizer = connect((await payload(await owner(`${route}/join`, { body: {} }), 201)).roomToken);
    const organizerState = await organizer.state;
    const organizerId = organizerState.participants.find(entry => entry.isHost)!.id;

    const firstEmail = `first-moderator-${unique}@example.test`;
    const secondEmail = `second-moderator-${unique}@example.test`;
    const first = requestClient(base);
    const second = requestClient(base);
    const firstUser = await payload(await first('/api/auth/register', {
      body: { name: 'Перший модератор', email: firstEmail, password: initialPassword },
    }), 201);
    await payload(await second('/api/auth/register', {
      body: { name: 'Другий модератор', email: secondEmail, password: initialPassword },
    }), 201);
    const firstAdmission = await payload(await first(`${route}/join`, { body: {} }), 201);
    const secondAdmission = await payload(await second(`${route}/join`, { body: {} }), 201);
    const guestAdmission = await payload(await guest(`${route}/join`, { body: { name: 'Гість' } }), 201);
    const [a, b, visitor] = [firstAdmission, secondAdmission, guestAdmission].map(entry => connect(entry.roomToken));
    const [registeredState, , visitorState] = await Promise.all([a.state, b.state, visitor.state]);
    const [aId, bId, guestId] = [firstAdmission, secondAdmission, guestAdmission].map(entry => entry.participant.id);
    const assign = (socket: Socket, targetId: string, enabled: boolean) =>
      command(socket, 'moderation:set-moderator', { targetId, enabled });

    assert.equal(guestAdmission.participant.isGuest, true);
    assert.equal(firstAdmission.participant.isGuest, false);
    assert.ok(!Object.hasOwn(firstAdmission.participant, 'isRegistered'));
    assert.equal(visitorState.participants.find(entry => entry.id === guestId)?.isGuest, true);
    assert.equal(registeredState.participants.find(entry => entry.id === aId)?.isGuest, false);
    assert.deepEqual(await payload(await first('/api/rooms'), 200), []);
    assert.equal((await assign(organizer.socket, guestId, true)).code, 'INVALID_MODERATOR_TARGET');
    assert.equal((await assign(a.socket, bId, true)).code, 'HOST_REQUIRED');
    assert.equal((await command(a.socket, 'moderation:mute-all')).code, 'MODERATOR_REQUIRED');
    const change = socketEvent(a.socket, 'room:participants');
    assert.deepEqual(await assign(organizer.socket, aId, true), { ok: true });
    assert.equal((await change as State['participants']).find(entry => entry.id === aId)?.isModerator, true);
    const delegated = await payload(await first('/api/rooms'), 200);
    assert.equal(delegated.length, 1);
    assert.equal(delegated[0].code, interview.code);
    assert.equal(delegated[0].isModerator, true);
    assert.equal(delegated[0].isHost, false);
    assert.deepEqual(await assign(organizer.socket, bId, true), { ok: true });

    const anotherTab = requestClient(base);
    await payload(await anotherTab('/api/auth/login', { body: { email: firstEmail, password: initialPassword } }), 200);
    const anotherAdmission = await payload(await anotherTab(`${route}/join`, { body: {} }), 201);
    assert.notEqual(anotherAdmission.participant.id, aId);
    assert.equal(anotherAdmission.participant.isModerator, true);
    const again = connect(anotherAdmission.roomToken);
    const againState = await again.state;
    assert.equal(againState.participants.find(entry => entry.id === anotherAdmission.participant.id)?.isModerator, true);
    assert.equal((await command(organizer.socket, 'moderation:kick', { id: aId })).code, 'PROTECTED_PARTICIPANT');
    assert.equal((await command(organizer.socket, 'moderation:kick', { id: anotherAdmission.participant.id })).code, 'PROTECTED_PARTICIPANT');

    for (const id of [organizerId, bId]) {
      assert.equal((await command(a.socket, 'moderation:kick', { id })).code, 'PROTECTED_PARTICIPANT');
      assert.equal((await command(a.socket, 'moderation:mute', { id, source: 'camera' })).code, 'PROTECTED_PARTICIPANT');
      assert.equal((await command(a.socket, 'moderation:request-unmute', { id })).code, 'PROTECTED_PARTICIPANT');
      assert.equal((await command(a.socket, 'moderation:grant-media', { id, source: 'mic', allow: true })).code, 'PROTECTED_PARTICIPANT');
    }
    assert.equal((await command(a.socket, 'moderation:end')).code, 'HOST_REQUIRED');
    assert.equal((await first(route, { method: 'DELETE' })).status, 403);
    const muted = socketEvent(visitor.socket, 'room:muted');
    assert.deepEqual(await command(a.socket, 'moderation:mute-all'), { ok: true });
    assert.deepEqual(await muted, { source: 'mic' });
    const database = app.get(PrismaService);
    const protectedIds = [organizerId, aId, bId, anotherAdmission.participant.id];
    assert.equal(await database.roomMember.count({ where: { id: { in: protectedIds }, micLocked: true } }), 0);
    assert.deepEqual(await command(visitor.socket, 'media:request-enable', { source: 'mic' }), { ok: true });
    assert.deepEqual(await command(a.socket, 'moderation:grant-media', { id: guestId, source: 'mic', allow: true }), { ok: true });
    const kicked = socketEvent(visitor.socket, 'room:kicked');
    assert.deepEqual(await command(a.socket, 'moderation:kick', { id: guestId }), { ok: true });
    await kicked;
    assert.equal((await guest(`${route}/join`, { body: { name: 'Гість' } })).status, 403);

    const removal = socketEvent(again.socket, 'room:participants');
    assert.deepEqual(await assign(organizer.socket, aId, false), { ok: true });
    const updated = await removal as State['participants'];
    assert.ok(protectedIds.every(id => updated.some(entry => entry.id === id)));
    assert.ok(updated.filter(entry => [aId, anotherAdmission.participant.id].includes(entry.id)).every(entry => !entry.isModerator));
    assert.equal((await command(again.socket, 'moderation:mute-all')).code, 'MODERATOR_REQUIRED');
    assert.deepEqual(await payload(await first('/api/rooms'), 200), []);

    await payload(await owner(`${route}/invite`, { body: { email: secondEmail } }), 201);
    const verificationToken = await receivedToken(mailByRecipient.get(secondEmail) ?? [], 'verify-email');
    await payload(await second('/api/auth/verify-email', { body: { token: verificationToken } }), 200);
    assert.deepEqual(await assign(organizer.socket, bId, false), { ok: true });
    const stillInvited = await payload(await second('/api/rooms'), 200);
    assert.equal(stillInvited.length, 1);
    assert.equal(stillInvited[0].code, interview.code);
    assert.equal(stillInvited[0].isModerator, false);

    // Keep independent sockets open for the same account long enough to overlap by at least a full second.
    await wait(1200);
    const stats = await payload(await first('/api/rooms/stats'), 200);
    const intervals = await database.attendanceInterval.findMany({
      where: { userId: firstUser.id }, orderBy: { startedAt: 'asc' },
    });
    assert.equal(intervals.length, 2);
    const [left, right] = intervals;
    const independentSum = (left.observedUntil.getTime() - left.startedAt.getTime()
      + right.observedUntil.getTime() - right.startedAt.getTime()) / 1000;
    assert.ok(stats.attendedSeconds > 0);
    assert.ok(left.observedUntil >= right.startedAt);
    assert.equal(stats.attendedSeconds, Math.floor((right.observedUntil.getTime() - left.startedAt.getTime()) / 1000));
    assert.ok(stats.attendedSeconds < Math.floor(independentSum));
    assert.equal(stats.hostedInterviews, 0);
    assert.equal((await payload(await owner('/api/rooms/stats'), 200)).hostedInterviews, 0);
    const formerModeratorKicked = socketEvent(again.socket, 'room:kicked');
    assert.deepEqual(await command(organizer.socket, 'moderation:kick', { id: aId }), { ok: true });
    await formerModeratorKicked;
    assert.equal((await first(`${route}/join`, { body: {} })).status, 403);
    assert.deepEqual(await payload(await first('/api/rooms'), 200), []);
    assert.deepEqual(await command(organizer.socket, 'moderation:end'), { ok: true });
    assert.equal((await payload(await owner('/api/rooms/stats'), 200)).hostedInterviews, 1);

    const unattended = await payload(await owner('/api/rooms', {
      body: { ...meeting, kind: 'interview', startsAt: new Date(Date.now() + 3600000).toISOString() },
    }), 201);
    await database.room.update({
      where: { code: unattended.code },
      data: { scheduledAt: new Date(Date.now() - 3600000), endsAt: new Date(Date.now() - 1000) },
    });
    await app.get(RoomService).expireIfEmpty(unattended.code);
    assert.ok((await database.room.findUniqueOrThrow({ where: { code: unattended.code } })).endedAt);
    assert.equal((await payload(await owner('/api/rooms/stats'), 200)).hostedInterviews, 1);
  });

  await t.test('завершене інтерв’ю з одним організатором враховується у статистиці', async () => {
    const before = await payload(await owner('/api/rooms/stats'), 200);
    const interview = await payload(await owner('/api/rooms', {
      body: { ...meeting, kind: 'interview', generatePassword: false },
    }), 201);
    const route = `/api/rooms/${interview.code}`;
    const database = app.get(PrismaService);
    const getRoom = () => database.room.findUniqueOrThrow({ where: { code: interview.code } });
    const admission = await payload(await owner(`${route}/join`, { body: {} }), 201);
    assert.equal((await getRoom()).conductedAt, null);

    const solo = connect(admission.roomToken);
    const state = await solo.state;
    assert.deepEqual(state.participants.map(entry => entry.id), [admission.participant.id]);
    assert.ok((await getRoom()).conductedAt);
    assert.equal((await payload(await owner('/api/rooms/stats'), 200)).hostedInterviews, before.hostedInterviews);

    assert.deepEqual(await command(solo.socket, 'moderation:end'), { ok: true });
    assert.ok((await getRoom()).endedAt);
    assert.equal((await payload(await owner('/api/rooms/stats'), 200)).hostedInterviews, before.hostedInterviews + 1);
  });

  const recorder = requestClient(base);
  const recorderAdmission = async () => {
    await payload(await recorder('/api/auth/login', { body: { email, password: initialPassword } }), 200);
    return payload(await recorder(`${path}/join`, { body: {} }), 201);
  };

  await t.test('QA-04: обидва порядки зупинки, повторний stop та пізній вхід', async () => {
    const secondAdmission = await recorderAdmission();
    const second = connect(secondAdmission.roomToken);
    assert.equal((await second.state).recording, false);
    const transitions: boolean[] = [];
    const listen = (value: { recording: boolean }) => transitions.push(value.recording);
    g.socket.on('room:recording', listen);
    try {
      for (const [first, last] of [[h.socket, second.socket], [second.socket, h.socket]]) {
        transitions.length = 0;
        await setRecording(first, true);
        await setRecording(last, true);
        await setRecording(first, false);
        await setRecording(first, false);
        const lateGuest = requestClient(base);
        const admission = await payload(await lateGuest(`${path}/join`, {
          body: { name: 'Пізній гість', password: room.password }, headers: expectedAccount('guest'),
        }), 201);
        const lateSocket = connect(admission.roomToken);
        assert.equal((await lateSocket.state).recording, true);
        const stopped = socketEvent(lateSocket.socket, 'room:recording');
        await setRecording(last, false);
        assert.deepEqual(await stopped, { recording: false });
        lateSocket.socket.disconnect();
        // The acknowledgement on the observer transport follows any preceding broadcasts.
        await command(g.socket, 'media:state', { mic: false, camera: false });
        assert.deepEqual(transitions, [true, false]);
      }
    } finally {
      g.socket.off('room:recording', listen);
      second.socket.disconnect();
    }
  });

  await t.test('QA-04: від’єднання і відкликання джерела зберігають інший активний запис', async () => {
    const admission = await payload(await recorder(`${path}/join`, { body: {} }), 201);
    let second = connect(admission.roomToken);
    await second.state;
    await setRecording(h.socket, true);
    await setRecording(second.socket, true);
    const departure = socketEvent(g.socket, 'room:participants');
    second.socket.disconnect();
    await departure;
    second = connect(admission.roomToken);
    assert.equal((await second.state).recording, true);
    await setRecording(second.socket, true);

    const revoked = socketEvent(second.socket, 'room:kicked');
    assert.equal((await recorder('/api/auth/logout', { body: {} })).status, 200);
    await revoked;
    const observer = connect(member.roomToken);
    assert.equal((await observer.state).recording, true);
    const cleared = socketEvent(observer.socket, 'room:recording');
    await setRecording(h.socket, false);
    assert.deepEqual(await cleared, { recording: false });
    observer.socket.disconnect();

    const lastAdmission = await recorderAdmission();
    const last = connect(lastAdmission.roomToken);
    await last.state;
    const restarted = socketEvent(g.socket, 'room:recording');
    await setRecording(last.socket, true);
    assert.deepEqual(await restarted, { recording: true });
    const lastCleared = socketEvent(g.socket, 'room:recording');
    assert.equal((await recorder('/api/auth/logout', { body: {} })).status, 200);
    assert.deepEqual(await lastCleared, { recording: false });
  });

  await t.test('P2: швидке перепідключення зі старим токеном не успадковує запис', async () => {
    const started = socketEvent(g.socket, 'room:recording');
    await setRecording(h.socket, true);
    assert.deepEqual(await started, { recording: true });
    const cleared = socketEvent(g.socket, 'room:recording');
    h.socket.disconnect();
    h = connect(host.roomToken);
    assert.deepEqual(await cleared, { recording: false });
    const observer = connect(member.roomToken);
    assert.equal((await observer.state).recording, false);
    await h.state;
    observer.socket.disconnect();
  });

  await t.test('P2: від’єднання під час перевірки start не залишає фантомного запису', async race => {
    const access = app.get(RoomAccess);
    const authorize = access.authorize.bind(access);
    const entered = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    race.after(() => released.resolve());
    let pause = true;
    race.mock.method(access, 'authorize', async (credentials: Parameters<RoomAccess['authorize']>[0]) => {
      const actor = await authorize(credentials);
      if (pause && credentials.memberId === host.participant.id) {
        pause = false;
        entered.resolve();
        await released.promise;
      }
      return actor;
    });
    const pending = command(h.socket, 'moderation:recording', { recording: true }).catch(() => null);
    await entered.promise;
    const departure = socketEvent(g.socket, 'room:participants');
    h.socket.disconnect();
    await departure;
    h = connect(host.roomToken);
    released.resolve();
    assert.equal((await h.state).recording, false);
    assert.equal((await pending)?.ok ?? false, false);
  });

  const recording = socketEvent(g.socket, 'room:recording');
  await setRecording(h.socket, true);
  assert.deepEqual(await recording, { recording: true });
  assert.equal((await command(h.socket, 'moderation:kick', { id: host.participant.id })).ok, false);
  assert.equal((await command(h.socket, 'moderation:lock', { locked: true })).ok, true);
  assert.equal((await guest(`${path}/join`, { body: { name: 'Марія', password: room.password } })).status, 403);

  const concurrently = await Promise.all([
    command(g.socket, 'media:state', { mic: true, camera: false }),
    command(g.socket, 'chat:send', { text: 'Привіт!' }),
  ]);
  assert.equal(concurrently.every(result => result.ok), true);
  const muted = socketEvent(g.socket, 'room:muted');
  assert.equal((await command(h.socket, 'moderation:mute', { id: member.participant.id, source: 'mic' })).ok, true);
  assert.deepEqual(await muted, { source: 'mic' });
  assert.ok(seen.some(item => item.path.endsWith('/MutePublishedTrack')));
  const mutedAll = socketEvent(g.socket, 'room:muted');
  assert.equal((await command(h.socket, 'moderation:mute-all')).ok, true);
  assert.deepEqual(await mutedAll, { source: 'mic' });
  assert.equal((await command(g.socket, 'media:state', { mic: true, camera: false })).code, 'MEDIA_LOCKED');
  assert.equal((await command(g.socket, 'hand:set', { raised: true })).ok, true);
  assert.equal((await command(g.socket, 'media:request-enable', { source: 'mic' })).ok, true);
  assert.equal((await command(g.socket, 'moderation:grant-media', { id: member.participant.id, source: 'mic', allow: true })).code, 'MODERATOR_REQUIRED');
  assert.equal((await command(h.socket, 'moderation:grant-media', { id: member.participant.id, source: 'mic', allow: false })).ok, true);
  assert.equal((await command(h.socket, 'moderation:grant-media', { id: member.participant.id, source: 'mic', allow: true })).code, 'MEDIA_REQUEST_NOT_FOUND');
  assert.equal((await command(g.socket, 'media:request-enable', { source: 'mic' })).ok, true);

  const avatarForm = new FormData();
  const avatar = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).png().toBuffer();
  avatarForm.append('file', new Blob([new Uint8Array(avatar)], { type: 'image/png' }), 'avatar.png');
  assert.equal((await owner('/api/users/me/avatar', { body: avatarForm })).status, 201);
  const hostWithAvatar = await payload(await owner(`${path}/join`, { body: {} }), 201);
  const avatarUrl = hostWithAvatar.participant.avatarUrl;
  assert.match(avatarUrl, /^\/api\/rooms\//);
  assert.equal((await stranger(avatarUrl)).status, 401);
  const peerAvatar = await guest(avatarUrl);
  assert.equal(peerAvatar.status, 200);
  assert.match(peerAvatar.headers.get('content-type')!, /^image\/webp/);

  const file = new FormData();
  file.append('file', new Blob(['Доступ обмежено']), 'нотатки.txt');
  const message = await payload(await guest(`${path}/files`, {
    body: file, headers: { Authorization: `Bearer ${member.roomToken}` },
  }), 201) as Message;
  assert.equal(message.file?.name, 'нотатки.txt');
  const download = `${path}/files/${message.file!.id}`;
  const authorized = await owner(download, { headers: { Authorization: `Bearer ${host.roomToken}` } });
  assert.equal(await authorized.text(), 'Доступ обмежено');
  assert.match(authorized.headers.get('content-disposition')!, /^attachment;/);
  assert.equal((await stranger(download)).status, 401);
  const other = await payload(await owner('/api/rooms', { body: meeting }), 201);
  const otherMember = await payload(await owner(`/api/rooms/${other.code}/join`, { body: {} }), 201);
  assert.equal((await owner(download, { headers: { Authorization: `Bearer ${otherMember.roomToken}` } })).status, 403);

  g.socket.disconnect();
  const reconnected = connect(member.roomToken);
  const resumed = await reconnected.state;
  assert.equal(resumed.locked, true);
  assert.equal(resumed.recording, true);
  assert.deepEqual(resumed.messages.map(item => item.text), ['Привіт!', null]);
  assert.deepEqual(resumed.participants.filter(item => item.id === member.participant.id).map(item => ({
    handRaised: item.handRaised, micLocked: item.micLocked, cameraLocked: item.cameraLocked, micRequested: item.micRequested,
  })), [{ handRaised: true, micLocked: true, cameraLocked: false, micRequested: true }]);

  const validate = (token: string, headers: Record<string, string> = {}) => owner('/livekit/rtc/validate', {
    headers: { Authorization: `Bearer ${token}`, ...headers },
  });
  assert.equal((await validate(member.livekitToken, { Origin: 'https://foreign.test' })).status, 403);
  assert.equal((await owner('/livekit/twirp/livekit.RoomService/DeleteRoom')).status, 404);
  const validated = await validate(member.livekitToken);
  assert.equal(validated.status, 200);
  assert.equal(validated.headers.has('set-cookie'), false);
  assert.equal(seen.find(item => item.path === '/rtc/validate')?.cookie, undefined);
  const ws = new WebSocket(base.replace(/^http/, 'ws') + `/livekit/rtc?access_token=${member.livekitToken}`);
  const forwarded = await new Promise<string>((resolve, reject) => {
    ws.onmessage = event => resolve(String(event.data));
    ws.onerror = reject;
  });
  assert.equal(forwarded, 'SDP');
  const upgraded = seen.find(item => item.path.startsWith('/rtc?'));
  const jwt = new URL(upgraded!.path, base).searchParams.get('access_token')!;
  assert.notEqual(jwt, member.livekitToken);
  const raw = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
  assert.deepEqual([...raw.video.canPublishSources].sort(), ['camera', 'screen_share', 'screen_share_audio']);
  assert.equal((await command(h.socket, 'moderation:grant-media',
    { id: member.participant.id, source: 'mic', allow: true })).ok, true);
  assert.equal((await command(reconnected.socket, 'media:state', { mic: true, camera: false })).ok, true);

  const kicked = socketEvent(reconnected.socket, 'room:kicked');
  assert.equal((await command(h.socket, 'moderation:kick', { id: member.participant.id })).ok, true);
  await kicked;
  await new Promise<void>(resolve => { if (ws.readyState === WebSocket.CLOSED) resolve(); else ws.onclose = () => resolve(); });
  assert.equal((await validate(member.livekitToken)).status, 403);
  assert.equal((await guest(download, { headers: { Authorization: `Bearer ${member.roomToken}` } })).status, 403);
  assert.equal((await command(h.socket, 'moderation:end')).ok, true);
  assert.equal((await validate(host.livekitToken)).status, 410);
  assert.equal((await owner(`${path}/join`, { body: {} })).status, 410);

  assert.equal((await owner('/api/auth/forgot-password', { body: { email } })).status, 200);
  const resetToken = await receivedToken(mail, 'reset-password');
  const reset = () => stranger('/api/auth/reset-password', { body: { token: resetToken, password: changedPassword } });
  const attempts = await Promise.all([reset(), reset()]);
  assert.deepEqual(attempts.map(response => response.status).sort(), [200, 400]);
  assert.equal((await owner('/api/users/me')).status, 401);
  assert.equal((await validate(otherMember.livekitToken)).status, 401);
  assert.equal((await owner('/api/auth/login', { body: { email, password: initialPassword } })).status, 401);
  assert.equal((await owner('/api/auth/login', { body: { email, password: changedPassword } })).status, 200);
  await t.test('P2: новий екземпляр NestJS не відновлює запис із PostgreSQL', async restart => {
    const rebootRoom = await payload(await owner('/api/rooms', { body: meeting }), 201);
    const ownerAdmission = await payload(await owner(`/api/rooms/${rebootRoom.code}/join`, { body: {} }), 201);
    const before = connect(ownerAdmission.roomToken);
    await before.state;
    await setRecording(before.socket, true);
    const db = app.get(PrismaService);
    await db.$executeRaw`UPDATE "Room" SET "recording" = true WHERE "code" = ${rebootRoom.code}`;
    const expiredWithoutAdmission = await db.room.create({
      data: {
        code: randomUUID().replace(/-/g, '').slice(0, 16), ownerId: ownerProfile.id, title: 'Expired without participants', allowGuests: true,
        scheduledAt: new Date(Date.now() - 7200000), endsAt: new Date(Date.now() - 3600000),
      },
    });

    const fresh = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    const freshSockets: Socket[] = [];
    restart.after(async () => {
      before.socket.disconnect();
      freshSockets.forEach(socket => socket.disconnect());
      await fresh.close();
    });
    configureApp(fresh);
    await fresh.listen(0, '127.0.0.1');
    const after = connect(ownerAdmission.roomToken, address(fresh.getHttpServer()));
    freshSockets.push(after.socket);
    assert.equal((await after.state).recording, false);
    assert.deepEqual(
      await db.$queryRaw`SELECT "recording" FROM "Room" WHERE "code" = ${rebootRoom.code}`,
      [{ recording: true }],
    );
    for (let attempt = 0; attempt < 50; attempt++) {
      if ((await db.room.findUniqueOrThrow({ where: { id: expiredWithoutAdmission.id } })).endedAt) break;
      await wait(30);
    }
    assert.ok((await db.room.findUniqueOrThrow({ where: { id: expiredWithoutAdmission.id } })).endedAt);
    assert.equal(await db.roomMember.count({ where: { roomId: expiredWithoutAdmission.id } }), 0);
  });
  await t.test('заплановане вікно, завершення порожньої кімнати та видалення власником', async () => {
    const start = new Date(Date.now() + 900000);
    const end = new Date(start.getTime() + 1800000);
    const window = { ...meeting, startsAt: start.toISOString(), endsAt: end.toISOString() };
    assert.equal((await owner('/api/rooms', { body: { ...window, endsAt: start.toISOString() } })).status, 400);
    const scheduled = await payload(await owner('/api/rooms', { body: window }), 201);
    assert.equal(scheduled.endsAt, end.toISOString());
    const roomPath = `/api/rooms/${scheduled.code}`;
    const wrongAccount = await owner(roomPath, { method: 'DELETE', headers: expectedAccount('guest') });
    await accountConflict(wrongAccount);
    const admitted = await payload(await owner(`${roomPath}/join`, { body: {} }), 201);
    const active = connect(admitted.roomToken);
    await active.state;
    const db = app.get(PrismaService);
    await db.room.update({
      where: { code: scheduled.code },
      data: { scheduledAt: new Date(Date.now() - 3600000), endsAt: new Date(Date.now() - 1000) },
    });
    await app.get(RoomService).expireIfEmpty(scheduled.code);
    assert.equal((await payload(await owner(roomPath), 200)).endedAt, null);
    active.socket.disconnect();
    for (let attempt = 0; attempt < 50; attempt++) {
      if ((await db.room.findUniqueOrThrow({ where: { code: scheduled.code } })).endedAt) break;
      await wait(30);
    }
    assert.ok((await db.room.findUniqueOrThrow({ where: { code: scheduled.code } })).endedAt);
    assert.equal((await owner(`${roomPath}/join`, { body: {} })).status, 410);
    assert.deepEqual(await payload(await owner(roomPath, {
      method: 'DELETE', headers: expectedAccount(ownerProfile.id),
    }), 200), { ok: true });
    assert.equal((await owner(roomPath)).status, 404);
    assert.equal((await validate(admitted.livekitToken)).status, 401);

    const quick = await payload(await owner('/api/rooms', { body: { ...meeting, generatePassword: false } }), 201);
    const quickPath = `/api/rooms/${quick.code}`;
    const visitor = await payload(await guest(`${quickPath}/join`, { body: { name: 'Гість' } }), 201);
    const visitorSocket = connect(visitor.roomToken);
    await visitorSocket.state;
    await app.get(RoomService).expireIfEmpty(quick.code);
    assert.equal((await payload(await owner(quickPath), 200)).endedAt, null);
    const visitorClosed = socketEvent(visitorSocket.socket, 'room:ended');
    assert.deepEqual(await payload(await owner(quickPath, {
      method: 'DELETE', headers: expectedAccount(ownerProfile.id),
    }), 200), { ok: true });
    await visitorClosed;
    assert.equal((await validate(visitor.livekitToken)).status, 401);
    const remaining = await payload(await owner('/api/rooms'), 200);
    assert.ok(!remaining.some(({ code }: { code: string }) => code === scheduled.code || code === quick.code));
  });
  assert.equal((await owner('/api/users/me', { method: 'DELETE', body: { password: changedPassword } })).status, 200);
  assert.equal((await owner('/api/users/me')).status, 401);
});

async function payload(response: Response, status: number): Promise<any> {
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify({ status: response.status, error: data.message }));
  return data;
}

function start(server: ReturnType<typeof net> | ReturnType<typeof http>) {
  server.listen(0, '127.0.0.1');
  return once(server, 'listening');
}

function address(server: ReturnType<typeof net>) {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function stateOf(socket: Socket) {
  return new Promise<State>((resolve, reject) => {
    socket.once('room:state', resolve);
    socket.once('connect_error', reject);
  });
}

function socketEvent(socket: Socket, name: string) {
  return new Promise<unknown>((resolve, reject) => {
    const listener = (value: unknown) => {
      clearTimeout(timeout);
      resolve(value);
    };
    const timeout = setTimeout(() => {
      socket.off(name, listener);
      reject(new Error(`Не отримано ${name}`));
    }, 4000);
    socket.once(name, listener);
  });
}

async function command(socket: Socket, event: string, input = {}): Promise<Ack> {
  return socket.timeout(4000).emitWithAck(event, input);
}

async function setRecording(socket: Socket, recording: boolean) {
  assert.deepEqual(await command(socket, 'moderation:recording', { recording }), { ok: true });
}

function expectedAccount(id: string) {
  return { 'X-Expected-User-Id': id };
}

async function accountConflict(response: Response) {
  assert.deepEqual(await payload(response, 409), {
    code: 'ACCOUNT_CHANGED', message: 'The account has changed. Refresh the page and review your information.',
  });
}

function requestClient(base: string) {
  const cookies = new Map<string, string>();
  return async (path: string, options: { method?: string; headers?: Record<string, string>; body?: object } = {}) => {
    const headers = new Headers(options.headers);
    if (cookies.size) headers.set('Cookie', [...cookies.values()].join('; '));
    let body: BodyInit | undefined;
    if (options.body instanceof FormData) body = options.body;
    else if (options.body) {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(options.body);
    }
    const response = await fetch(base + path, { method: options.method || (body ? 'POST' : 'GET'), headers, body });
    for (const raw of response.headers.getSetCookie()) {
      const [entry] = raw.split(';');
      cookies.set(entry.split('=')[0], entry);
    }
    return response;
  };
}

async function receivedToken(mail: string[], action: 'verify-email' | 'reset-password') {
  const pattern = new RegExp(`/${action}\\?token=([\\w-]{43})`);
  for (let attempt = 0; attempt < 40; attempt++) {
    const token = mail.join('\n').match(pattern)?.[1];
    if (token) return token;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Тестовий SMTP не отримав очікуване посилання.');
}
