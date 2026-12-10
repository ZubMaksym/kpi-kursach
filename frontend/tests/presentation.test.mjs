import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLocalDateTime } from '../src/lib/presentation.ts';

process.env.TZ = 'Europe/Kyiv';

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
