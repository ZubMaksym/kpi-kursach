import assert from 'node:assert/strict';
import { test } from 'node:test';

// Intl.DateTimeFormat captures the default time zone when the module creates its formatters.
process.env.TZ = 'Europe/Kyiv';
const { defaultEndInput, displayMeetingRange, parseLocalDateTime, scheduledEnd } = await import('../src/lib/presentation.ts');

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
