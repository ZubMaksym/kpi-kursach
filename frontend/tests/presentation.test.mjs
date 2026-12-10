import assert from 'node:assert/strict';
import { test } from 'node:test';

// Intl.DateTimeFormat captures the default time zone when the module creates its formatters.
process.env.TZ = 'Europe/Kyiv';
const {
  canModerateParticipant, defaultEndInput, displayMeetingRange, meetingRoleName, parseLocalDateTime, scheduledEnd,
  summarizeRoomSchedule,
} = await import('../src/lib/presentation.ts');

test('rejects the skipped hour when Kyiv switches to daylight saving time', () => {
  assert.equal(parseLocalDateTime('2027-03-28T03:30'), null);
  assert.equal(parseLocalDateTime('2027-03-28T02:59')?.toISOString(), '2027-03-28T00:59:00.000Z');
  assert.equal(parseLocalDateTime('2027-03-28T04:00')?.toISOString(), '2027-03-28T01:00:00.000Z');
});

test('keeps valid wall time and rejects rollover dates or explicit offsets', () => {
  assert.equal(parseLocalDateTime('2027-04-13T14:05:12.5')?.toISOString(), '2027-04-13T11:05:12.500Z');
  assert.equal(parseLocalDateTime('2027-02-29T14:05'), null);
  assert.equal(parseLocalDateTime('2027-04-13T14:05Z'), null);
  assert.equal(parseLocalDateTime(''), null);
});

test('suggests a valid end across midnight and skipped or repeated Kyiv hours', () => {
  assert.equal(defaultEndInput('2027-04-13T23:45'), '2027-04-14T00:45');
  assert.equal(defaultEndInput('2027-03-28T02:45'), '2027-03-28T04:45');
  assert.equal(defaultEndInput('2027-03-28T03:45'), '');
  assert.equal(defaultEndInput('2027-10-31T03:45'), '2027-10-31T04:45');
});

test('shows both scheduled times and keeps one elapsed hour for legacy meetings', () => {
  const start = '2027-04-13T20:45:00.000Z';
  const explicitEnd = '2027-04-13T21:30:00.000Z';
  assert.equal(scheduledEnd(start, null), '2027-04-13T21:45:00.000Z');
  assert.equal(scheduledEnd(start, explicitEnd), explicitEnd);
  assert.match(displayMeetingRange(start, explicitEnd), /23:45.+00:30/u);
  assert.match(displayMeetingRange(start, explicitEnd), /13 квіт\..+14 квіт\./u);
  assert.match(displayMeetingRange('2027-04-13T15:15:00.000Z', '2027-04-13T16:45:00.000Z'), /13 квіт\..+18:15–19:45/u);
});

test('keeps room roles distinct and limits delegated moderation to ordinary participants', () => {
  const host = { id: 'host', isHost: true, isModerator: false };
  const delegate = { id: 'delegate', isHost: false, isModerator: true };
  const otherDelegate = { ...delegate, id: 'other' };
  const participant = { id: 'guest', isHost: false };
  assert.equal(meetingRoleName(delegate), 'Модератор');
  assert.equal(meetingRoleName(host), 'Організатор');
  assert.equal(canModerateParticipant(host, delegate), true);
  assert.equal(canModerateParticipant(delegate, participant), true);
  assert.equal(canModerateParticipant(delegate, delegate), false);
  assert.equal(canModerateParticipant(delegate, host), false);
  assert.equal(canModerateParticipant(delegate, otherDelegate), false);
  assert.equal(canModerateParticipant(participant, delegate), false);
});

test('uses local midnight for the schedule count and keeps the existing status totals', () => {
  const totals = summarizeRoomSchedule([
    { startsAt: '2027-06-02T21:05:00Z', endedAt: '2027-06-02T21:55:00Z' },
    { startsAt: '2027-06-03T20:59:00Z', endedAt: null },
    { startsAt: '2027-06-03T21:00:00Z', endedAt: null },
    { startsAt: null, endedAt: null },
  ], new Date('2027-06-03T04:00:00Z'));
  assert.deepEqual(totals, { today: 2, scheduled: 2, quick: 1, completed: 1 });
});
