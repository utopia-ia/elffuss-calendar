// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offsetMinutes, wallToUtc, utcToWall, transitions, vtimezone, resolveTzid, isValidZone } from '../../src/ics/tz.js';
import { wallOf, localOfWall } from '../../src/ics/civil.js';

const utc = (s) => Date.parse(s);

test('offsets of Madrid in winter and summer', () => {
  assert.equal(offsetMinutes(utc('2026-01-15T12:00:00Z'), 'Europe/Madrid'), 60);
  assert.equal(offsetMinutes(utc('2026-07-15T12:00:00Z'), 'Europe/Madrid'), 120);
  assert.equal(offsetMinutes(utc('2026-07-15T12:00:00Z'), 'Asia/Kolkata'), 330);
  assert.equal(offsetMinutes(utc('2026-07-15T12:00:00Z'), 'UTC'), 0);
});

test('02:30 on the day clocks go forward in Madrid moves to 03:30 and says so', () => {
  const r = wallToUtc(wallOf('2026-03-29T02:30'), 'Europe/Madrid');
  assert.equal(r.gap, true);
  assert.equal(new Date(r.ms).toISOString(), '2026-03-29T01:30:00.000Z');
  assert.equal(localOfWall(utcToWall(r.ms, 'Europe/Madrid')), '2026-03-29T03:30');
});

test('02:30 in the repeated hour of October keeps the first one', () => {
  const r = wallToUtc(wallOf('2026-10-25T02:30'), 'Europe/Madrid');
  assert.equal(r.gap, false);
  assert.equal(new Date(r.ms).toISOString(), '2026-10-25T00:30:00.000Z');
});

test('New York and Lord Howe (half-hour change)', () => {
  assert.equal(new Date(wallToUtc(wallOf('2026-11-01T01:30'), 'America/New_York').ms).toISOString(), '2026-11-01T05:30:00.000Z');
  const lh = transitions('Australia/Lord_Howe', 2026, 2026);
  assert.equal(lh.length, 2);
  assert.ok(lh.every((t) => Math.abs(t.to - t.from) === 30));
});

test('transitions of Madrid in 2026 at 01:00 UTC on the last Sundays', () => {
  const t = transitions('Europe/Madrid', 2026, 2026);
  assert.deepEqual(t.map((x) => new Date(x.ms).toISOString()), ['2026-03-29T01:00:00.000Z', '2026-10-25T01:00:00.000Z']);
});

test('VTIMEZONE for Madrid uses yearly rules', () => {
  const v = vtimezone('Europe/Madrid', 2026, 2027).join('\n');
  assert.match(v, /BEGIN:DAYLIGHT\nDTSTART:20250330T020000\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\nTZOFFSETFROM:\+0100\nTZOFFSETTO:\+0200/);
  assert.match(v, /BEGIN:STANDARD\nDTSTART:20251026T030000\nRRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\nTZOFFSETFROM:\+0200\nTZOFFSETTO:\+0100/);
});

test('VTIMEZONE for a zone without changes has one STANDARD', () => {
  const v = vtimezone('Asia/Kolkata', 2026, 2026).join('\n');
  assert.match(v, /BEGIN:STANDARD\nDTSTART:19700101T000000\nTZOFFSETFROM:\+0530\nTZOFFSETTO:\+0530/);
  assert.doesNotMatch(v, /DAYLIGHT/);
});

test('VTIMEZONE for New York', () => {
  const v = vtimezone('America/New_York', 2026, 2026).join('\n');
  assert.match(v, /RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU/);
  assert.match(v, /RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU/);
});

test('TZID resolution: IANA, Windows, prefixed, unknown', () => {
  assert.equal(resolveTzid('Europe/Madrid'), 'Europe/Madrid');
  assert.equal(resolveTzid('Romance Standard Time'), 'Europe/Paris');
  assert.equal(resolveTzid('W. Europe Standard Time'), 'Europe/Berlin');
  assert.equal(resolveTzid('Pacific Standard Time'), 'America/Los_Angeles');
  assert.equal(resolveTzid('/mozilla.org/20050126_1/Europe/Madrid'), 'Europe/Madrid');
  assert.equal(resolveTzid('Mi zona inventada'), null);
  assert.ok(isValidZone(resolveTzid('India Standard Time')));
});
