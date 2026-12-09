import { expect, type APIRequestContext } from '@playwright/test';
import { io, type Socket } from 'socket.io-client';
import { meeting, result, test } from './fixtures';

type Ack = { ok: boolean; message?: string };
type State = { participants: { id: string }[]; messages: { id: string; text: string | null }[]; recording: boolean; locked: boolean };

function next<T = unknown>(socket: Socket, event: string) {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error(`Не отримано ${event}`));
    }, 8000);
    function listener(data: T) { clearTimeout(timer); resolve(data); }
    socket.once(event, listener);
  });
}

function connect(token: string) {
  const socket = io('https://localhost:8443', {
    auth: { token }, transports: ['websocket'], rejectUnauthorized: false,
    forceNew: true, autoConnect: false, reconnection: false,
    extraHeaders: { Origin: 'https://localhost:8443' },
  });
  const state = next<State>(socket, 'room:state');
  socket.connect();
  return { socket, state };
}

test('Сигналінг · 15 учасників, одна трансляція чату й одночасна зміна стану', async ({ owner, playwright }) => {
  const guests: APIRequestContext[] = [];
  const sockets: Socket[] = [];
  try {
    const room = await result(await owner.post('/api/rooms', { data: meeting }));
    for (let index = 0; index < 14; index++) {
      guests.push(await playwright.request.newContext({
        baseURL: 'https://localhost:8443', ignoreHTTPSErrors: true,
      }));
    }
    const joined = await Promise.all([owner, ...guests].map(async (client, index) => {
      const member = await result(await client.post(`/api/rooms/${room.code}/join`, {
        data: { name: `Учасник ${index + 1}` },
      }));
      const connection = connect(member.roomToken);
      sockets.push(connection.socket);
      return connection.state;
    }));
    expect(Math.max(...joined.map(state => state.participants.length))).toBe(15);
    const deliveries = sockets.map(socket => next<{ id: string; text: string }>(socket, 'chat:message'));
    const commands = await Promise.all([
      command(sockets[0], 'media:state', { mic: false, camera: true }),
      command(sockets[0], 'chat:send', { text: 'Усім привіт' }),
    ]);
    expect(commands.map(c => c.ok)).toEqual([true, true]);
    const messages = await Promise.all(deliveries);
    expect(new Set(messages.map(message => message.id)).size).toBe(1);
    expect(messages.every(message => message.text === 'Усім привіт')).toBe(true);
  } finally {
    sockets.forEach(socket => socket.disconnect());
    await Promise.all(guests.map(guest => guest.dispose()));
  }
});

async function command(socket: Socket, event: string, data: object = {}) {
  return await socket.timeout(8000).emitWithAck(event, data) as Ack;
}

test('UC-4/7 · ізоляція кімнат, синхронізація, права модератора та відкликання доступу', async ({ owner, browser }) => {
  const visitor = await browser.newContext();
  const guest = visitor.request;
  const sockets: Socket[] = [];
  try {
    const room = await result(await owner.post('/api/rooms', { data: { ...meeting, generatePassword: true } }));
    const path = `/api/rooms/${room.code}`;
    const admission = { name: 'Марія', password: room.password };
    const wrong = await guest.post(`${path}/join`, { data: { ...admission, password: 'wrong' } });
    expect([401, 403]).toContain(wrong.status());
    const host = await result(await owner.post(`${path}/join`, { data: {} }));
    const member = await result(await guest.post(`${path}/join`, { data: admission }));
    const moderator = connect(host.roomToken);
    const peer = connect(member.roomToken);
    sockets.push(moderator.socket, peer.socket);
    const [, initial] = await Promise.all([moderator.state, peer.state]);
    expect(initial.messages).toHaveLength(0);
    const admin = moderator.socket;
    expect((await command(peer.socket, 'moderation:end')).ok).toBe(false);
    expect((await command(admin, 'moderation:kick', { id: host.participant.id })).ok).toBe(false);
    expect((await command(admin, 'moderation:lock', { locked: true })).ok).toBe(true);
    expect((await result(await guest.get(path))).locked).toBe(true);
    expect((await guest.post(`${path}/join`, { data: admission })).status()).toBe(403);
    expect((await command(admin, 'moderation:lock', { locked: false })).ok).toBe(true);

    const message = next<{ text: string; senderName: string }>(admin, 'chat:message');
    expect((await command(peer.socket, 'chat:send', { text: 'Доброго дня!' })).ok).toBe(true);
    expect(await message).toMatchObject({ text: 'Доброго дня!', senderName: 'Марія' });
    const file = Buffer.from('Лише для учасників цієї зустрічі');
    const attachment = await result(await guest.post(`${path}/files`, {
      headers: { Authorization: `Bearer ${member.roomToken}` },
      multipart: { file: { name: 'нотатки.txt', mimeType: 'text/plain', buffer: file } },
    }));
    expect(attachment.file.name).toBe('нотатки.txt');
    const download = `${path}/files/${attachment.file.id}`;
    const get = (token: string) => guest.get(download, { headers: { Authorization: `Bearer ${token}` } });
    expect(await (await get(host.roomToken)).body()).toEqual(file);
    const other = await result(await owner.post('/api/rooms', { data: meeting }));
    const unrelated = await result(await owner.post(`/api/rooms/${other.code}/join`, { data: {} }));
    expect([401, 403, 404]).toContain((await get(unrelated.roomToken)).status());

    peer.socket.disconnect();
    const rejoined = connect(member.roomToken);
    sockets.push(rejoined.socket);
    const history = await rejoined.state;
    expect(history.messages.map(m => m.text)).toEqual(['Доброго дня!', null]);
    const notice = next(rejoined.socket, 'room:unmute-request');
    expect((await command(admin, 'moderation:request-unmute', { id: member.participant.id })).ok).toBe(true);
    await notice;
    const kicked = next(rejoined.socket, 'room:kicked');
    expect((await command(admin, 'moderation:kick', { id: member.participant.id })).ok).toBe(true);
    await kicked;
    expect([401, 403, 404]).toContain((await get(member.roomToken)).status());
    expect((await guest.post(`${path}/join`, { data: admission })).status()).toBe(403);
    expect((await command(admin, 'moderation:end')).ok).toBe(true);
    expect((await owner.post(`${path}/join`, { data: {} })).status()).toBe(410);
  } finally {
    sockets.forEach(socket => socket.disconnect());
    await visitor.close();
  }
});
