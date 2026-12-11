import assert from 'node:assert/strict';
import test from 'node:test';
import { CalendarService } from '../src/modules/rooms/calendar/calendar.service';
import { RoomService } from '../src/modules/rooms/room.service';

test('Google Calendar оновлює відхилений OAuth токен і використовує новий для компенсації', async t => {
  const config = {
    GOOGLE_CALENDAR_ID: 'videoconf@example.test',
    GOOGLE_CALENDAR_CLIENT_ID: 'test-client',
    GOOGLE_CALENDAR_CLIENT_SECRET: 'test-secret',
    GOOGLE_CALENDAR_REFRESH_TOKEN: 'test-refresh',
  };
  for (const [key, value] of Object.entries(config)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const room = { id: '12345678-1111-4222-8333-123456789abc', title: 'Запланована зустріч' };
  const eventId = room.id.replace(/-/g, '');
  const endpoint = 'https://www.googleapis.com/calendar/v3/calendars/videoconf%40example.test/events';
  const calls: string[] = [];
  let refreshes = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, request: RequestInit) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      assert.equal((request.body as URLSearchParams).get('refresh_token'), 'test-refresh');
      calls.push('refresh');
      return Response.json({ access_token: `access-${++refreshes}`, expires_in: 3600 });
    }
    const token = new Headers(request.headers).get('authorization');
    calls.push(`${request.method} ${token}`);
    if (request.method === 'DELETE') {
      assert.equal(url, `${endpoint}/${eventId}`);
      return new Response(null, { status: 204 });
    }
    assert.equal(url, endpoint);
    const event = JSON.parse(request.body as string);
    assert.equal(event.id, eventId);
    assert.equal(event.summary, room.title);
    assert.equal(event.location, 'https://conference.test/rooms/calendar-test');
    assert.deepEqual(event.start, { dateTime: '2030-04-05T06:07:08.000Z' });
    assert.deepEqual(event.end, { dateTime: '2030-04-05T07:07:08.000Z' });
    return token === 'Bearer access-1' ? new Response(null, { status: 401 }) : Response.json({ id: eventId });
  });

  const calendar = new CalendarService();
  assert.equal(calendar.enabled, true);
  assert.equal(await calendar.insert(room, new Date('2030-04-05T06:07:08Z'), 'https://conference.test/rooms/calendar-test'), eventId);
  assert.equal(await calendar.remove(room.id), true);
  assert.deepEqual(calls, ['refresh', 'POST Bearer access-1', 'refresh', 'POST Bearer access-2', 'DELETE Bearer access-2']);
});

test('Google Calendar перевіряє існуючу подію після невизначеної відповіді API', async (t) => {
  process.env.GOOGLE_CALENDAR_ID = 'calendar@example.test';
  process.env.GOOGLE_CALENDAR_ACCESS_TOKEN = 'test-calendar-token';
  const room = { id: '12345678-1111-4222-8333-123456789abc', title: 'Зустріч' };
  const url = 'https://conference.test/rooms/a185cd372ea13587';
  const id = room.id.replace(/-/g, '');
  const methods: string[] = [];
  t.mock.method(globalThis, 'fetch', async (urlArg: string, input: RequestInit) => {
    assert.match(urlArg, /^https:\/\/www\.googleapis\.com\/calendar\/v3\//);
    methods.push(input.method || 'GET');
    if (!input.method) {
      assert.ok(urlArg.endsWith('/' + id));
      return Response.json({ id, location: url });
    }
    assert.equal(JSON.parse(input.body as string).id, id);
    return new Response(null, { status: methods.length === 1 ? 503 : 409 });
  });
  assert.equal(await new CalendarService().insert(room, new Date('2030-04-05T06:07:08Z'), url), id);
  assert.deepEqual(methods, ['POST', 'POST', 'GET']);
});

test('Заміна облікових даних спільного primary не змінює календар видалення', async (t) => {
  const previous = process.env.GOOGLE_CALENDAR_ID;
  const previousToken = process.env.GOOGLE_CALENDAR_ACCESS_TOKEN;
  t.after(() => {
    if (previous === undefined) delete process.env.GOOGLE_CALENDAR_ID;
    else process.env.GOOGLE_CALENDAR_ID = previous;
    if (previousToken === undefined) delete process.env.GOOGLE_CALENDAR_ACCESS_TOKEN;
    else process.env.GOOGLE_CALENDAR_ACCESS_TOKEN = previousToken;
  });
  process.env.GOOGLE_CALENDAR_ID = 'primary';
  process.env.GOOGLE_CALENDAR_ACCESS_TOKEN = 'original';
  const original = new CalendarService();
  const target = (await original.targetFor('user'))!;
  process.env.GOOGLE_CALENDAR_ACCESS_TOKEN = 'replacement';
  const replacement = new CalendarService();
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://www.googleapis.com/calendar/v3/calendars/primary/events/1234');
    assert.equal(init.method, 'DELETE');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer original');
    return new Response(null, { status: 204 });
  });
  assert.equal(await original.removeStored('1234', null, target, 'https://conference.test/rooms/test'), true);
  assert.equal(await replacement.removeStored('1234', null, target, 'https://conference.test/rooms/test'), false);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('Гілки БД і календаря стартують паралельно та компенсують збій БД', async () => {
  const trace: string[] = [];
  const logs: string[] = [];
  let startCalendar!: () => void;
  const calendarStarted = new Promise<void>(resolve => { startCalendar = resolve; });
  const db = {
    room: {
      create: async () => {
        trace.push('db');
        await calendarStarted;
        throw new Error('storage unavailable');
      },
    },
  };
  let eventId: string | undefined;
  const calendar = {
    targetFor: async () => ({ calendarId: 'primary', calendarPersonal: true }),
    insert: async ({ id }: { id: string }) => {
      trace.push('calendar');
      eventId = id;
      startCalendar();
      return id.replace(/-/g, '');
    },
    remove: async (id: string) => {
      assert.equal(id, eventId);
      trace.push('delete');
      return false;
    },
  };
  const access = { exclusive: (_code: string, task: () => Promise<unknown>) => task() };
  const rooms = new RoomService(db as never, { appUrl: new URL('https://conference.test') } as never, access as never, {} as never,
    calendar as never, {} as never, { write: (event: string) => logs.push(event) } as never, {} as never, {} as never);
  await assert.rejects(rooms.create('test-user', {
    title: 'Зустріч', startsAt: new Date(Date.now() + 3600000).toISOString(),
    allowGuests: true, generatePassword: false,
  }), /storage unavailable/);
  assert.deepEqual(trace, ['db', 'calendar', 'delete']);
  assert.deepEqual(logs, ['room.calendar_compensation_failed']);
});
