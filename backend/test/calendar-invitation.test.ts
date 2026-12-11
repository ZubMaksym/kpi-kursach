import assert from 'node:assert/strict';
import test from 'node:test';
import { calendarInvitation } from '../src/modules/rooms/calendar/calendar-invitation';

test('календарне запрошення зберігає UTC, посилання та безпечно кодує назву', () => {
  const title = `Нарада, план; \\ Q2\r\nATTENDEE:bad@example.test ${'📅'.repeat(24)}`;
  const roomUrl = 'https://conference.test/rooms/1234';
  const room = { id: '12345678-1111-4222-8333-123456789abc', title, createdAt: new Date('2030-03-01T12:00Z') };
  const { googleUrl, attachment } = calendarInvitation(room, new Date('2030-04-05T09:10:00+03:00'), roomUrl);

  const template = new URL(googleUrl);
  assert.equal(template.origin, 'https://calendar.google.com');
  assert.equal(template.searchParams.get('action'), 'TEMPLATE');
  assert.equal(template.searchParams.get('dates'), '20300405T061000Z/20300405T071000Z');
  assert.equal(template.searchParams.get('location'), roomUrl);
  assert.equal(template.searchParams.get('text'), title);

  assert.equal(attachment.filename, 'videoconf.ics');
  assert.ok(attachment.content.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  const lines = attachment.content.replace(/\r\n /g, '').split('\r\n');
  assert.ok(lines.includes(`UID:${room.id}@conference.test`));
  assert.ok(lines.includes('DTSTAMP:20300301T120000Z'));
  assert.ok(lines.includes('DTSTART:20300405T061000Z'));
  assert.ok(lines.includes('DTEND:20300405T071000Z'));
  assert.ok(lines.includes(`URL:${roomUrl}`));
  assert.ok(lines.includes(`SUMMARY:Нарада\\, план\\; \\\\ Q2\\nATTENDEE:bad@example.test ${'📅'.repeat(24)}`));
  assert.ok(!lines.some(line => line.startsWith('ATTENDEE:')));
  assert.deepEqual(lines.slice(-3), ['END:VEVENT', 'END:VCALENDAR', '']);
});
