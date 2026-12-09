import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer as http } from 'node:http';
import { createServer as net, type AddressInfo, type Socket as NetSocket } from 'node:net';
import { once } from 'node:events';
import { test } from 'node:test';
import { NestFactory } from '@nestjs/core';
import { io, type Socket } from 'socket.io-client';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';

const databaseUrl = process.env.TEST_DATABASE_URL;
const appOrigin = 'http://localhost:3001';

type Ack = { ok: boolean; message?: string };
type Message = { text: string | null; senderName: string; file?: { id: string; name: string } };
type State = { messages: Message[]; recording: boolean; locked: boolean };

test('PostgreSQL, HTTP, Socket.IO та проксі LiveKit', { skip: !databaseUrl, timeout: 45000 }, async t => {
  const mail: string[] = [];
  const smtp = net(socket => {
    socket.setEncoding('utf8');
    socket.write('220 smtp.test ready\r\n');
    let pending = '';
    let body: string | null = null;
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
            mail.push(/content-transfer-encoding:\s*base64/i.test(headers)
              ? Buffer.from(content, 'base64').toString('utf8')
              : content.replace(/=\r\n/g, '').replace(/=3D/g, '='));
            body = null;
            socket.write('250 accepted\r\n');
          } else {
            body += line + '\r\n';
          }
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
  assert.deepEqual(Object.keys(ownerProfile).sort(), ['avatarUrl', 'email', 'id', 'name']);
  assert.equal((await owner('/api/rooms', { body: meeting, headers: { Origin: 'https://foreign.test' } })).status, 403);

  const room = await payload(await owner('/api/rooms', { body: meeting }), 201);
  assert.equal(room.calendarStatus, 'disabled');
  assert.deepEqual(await payload(await owner('/api/rooms'), 200), [{
    code: room.code, title: room.title, startsAt: null, endedAt: null, allowGuests: true,
    hasPassword: true, isHost: true, locked: false, inviteUrl: room.inviteUrl,
  }]);
  const future = await payload(await owner('/api/rooms', {
    body: { ...meeting, startsAt: new Date(Date.now() + 3600000).toISOString() },
  }), 201);
  assert.equal((await guest(`/api/rooms/${future.code}/join`, { body: { name: 'Марія', password: future.password } })).status, 403);
  const path = `/api/rooms/${room.code}`;
  assert.equal((await guest(`${path}/join`, { body: { name: 'Марія', password: 'invalid' } })).status, 403);
  const host = await payload(await owner(`${path}/join`, { body: {} }), 201);
  const member = await payload(await guest(`${path}/join`, { body: { name: 'Марія', password: room.password } }), 201);
  assert.equal((await owner(`${path}/invite`, { body: { email: 'guest@example.test', password: 'invalid' } })).status, 400);
  assert.equal((await owner(`${path}/invite`, { body: { email: 'guest@example.test', password: room.password } })).status, 201);
  assert.ok(mail.some(body => body.includes(room.code)));

  const connect = (token: string) => {
    const socket = io(base, { auth: { token }, transports: ['websocket'], reconnection: false, autoConnect: false, forceNew: true });
    sockets.push(socket);
    const state = stateOf(socket);
    socket.connect();
    return { socket, state };
  };
  const h = connect(host.roomToken);
  const g = connect(member.roomToken);
  assert.deepEqual((await h.state).messages, []);
  assert.deepEqual((await g.state).messages, []);
  assert.equal((await command(g.socket, 'moderation:end')).ok, false);
  assert.equal((await command(g.socket, 'moderation:recording', { recording: true })).ok, false);
  const recording = socketEvent(g.socket, 'room:recording');
  assert.equal((await command(h.socket, 'moderation:recording', { recording: true })).ok, true);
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
  const resetToken = await receivedToken(mail);
  const reset = () => stranger('/api/auth/reset-password', { body: { token: resetToken, password: changedPassword } });
  const attempts = await Promise.all([reset(), reset()]);
  assert.deepEqual(attempts.map(response => response.status).sort(), [200, 400]);
  assert.equal((await owner('/api/users/me')).status, 401);
  assert.equal((await validate(otherMember.livekitToken)).status, 401);
  assert.equal((await owner('/api/auth/login', { body: { email, password: initialPassword } })).status, 401);
  assert.equal((await owner('/api/auth/login', { body: { email, password: changedPassword } })).status, 200);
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

async function receivedToken(mail: string[]) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const token = mail.join('\n').match(/token=([\w-]{43})/)?.[1];
    if (token) return token;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Тестовий SMTP не отримав посилання для відновлення.');
}
