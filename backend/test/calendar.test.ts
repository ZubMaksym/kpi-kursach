import assert from 'node:assert/strict';
import test from 'node:test';
import { CalendarService } from '../src/room/calendar.service';
import { RoomService } from '../src/room/room.service';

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
    enabled: true,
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
  const rooms = new RoomService(db as never, { appUrl: new URL('https://conference.test') } as never, {} as never, {} as never,
    calendar as never, {} as never, { write: (event: string) => logs.push(event) } as never, {} as never);
  await assert.rejects(rooms.create('test-user', {
    title: 'Зустріч', startsAt: new Date(Date.now() + 3600000).toISOString(),
    allowGuests: true, generatePassword: false,
  }), /storage unavailable/);
  assert.deepEqual(trace, ['db', 'calendar', 'delete']);
  assert.deepEqual(logs, ['room.calendar_compensation_failed']);
});
