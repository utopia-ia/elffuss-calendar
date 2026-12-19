// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRRule, formatRRule, firstN, between, expandSimplified } from '../../src/ics/rrule.js';
import { wallOf, localOfWall, DAY_MS } from '../../src/ics/civil.js';

const vectors = JSON.parse(readFileSync(new URL('../fixtures/rrule-vectors.json', import.meta.url), 'utf8'));
const norm = (s) => (s.length === 16 ? `${s}:00` : s);

for (const v of vectors) {
  test(`matches python-dateutil: ${v.rule} from ${v.dtstart}`, () => {
    const { rule, unsupported } = parseRRule(v.rule);
    assert.deepEqual(unsupported, []);
    const start = wallOf(v.dtstart);
    let until = Infinity;
    if (rule.until) until = wallOf(rule.until.replace('Z', ''));
    const got = firstN(rule, start, 200, until).map((w) => norm(localOfWall(w)));
    assert.deepEqual(got, v.occurrences.map(norm));
  });
}

test('UNTIL is inclusive', () => {
  const { rule } = parseRRule('FREQ=DAILY;UNTIL=20261220T093000');
  const start = wallOf('2026-12-16T09:30');
  const got = firstN(rule, start, 50, wallOf(rule.until));
  assert.equal(got.length, 5);
  assert.equal(localOfWall(got.at(-1)), '2026-12-20T09:30');
});

test('a date UNTIL on a timed event keeps that whole day', () => {
  const { rule } = parseRRule('FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20270630');
  assert.equal(rule.until, '2027-06-30');
  const start = wallOf('2027-06-14T18:00');
  const untilWall = wallOf('2027-06-30') + DAY_MS - 1;
  const got = firstN(rule, start, 50, untilWall).map((w) => localOfWall(w));
  assert.deepEqual(got, ['2027-06-14T18:00', '2027-06-16T18:00', '2027-06-21T18:00', '2027-06-23T18:00', '2027-06-28T18:00', '2027-06-30T18:00']);
});

test('COUNT and UNTIL never both kept; COUNT wins', () => {
  const { rule } = parseRRule('FREQ=DAILY;COUNT=3;UNTIL=20300101');
  assert.equal(rule.count, 3);
  assert.equal(rule.until, undefined);
});

test('unsupported parts are reported, not guessed', () => {
  assert.deepEqual(parseRRule('FREQ=DAILY;BYHOUR=9,18').unsupported, ['BYHOUR']);
  assert.deepEqual(parseRRule('FREQ=HOURLY;INTERVAL=4').unsupported, ['FREQ=HOURLY']);
  assert.deepEqual(parseRRule('FREQ=YEARLY;BYWEEKNO=20;BYDAY=MO').unsupported, ['BYWEEKNO']);
  assert.deepEqual(parseRRule('FREQ=YEARLY;BYDAY=20MO').unsupported, ['BYDAY']);
});

test('format round-trips the subset', () => {
  for (const s of ['FREQ=WEEKLY;INTERVAL=2;COUNT=12;BYDAY=TU,TH', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', 'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1', 'FREQ=WEEKLY;BYDAY=SA,SU;WKST=SU']) {
    const { rule } = parseRRule(s);
    assert.equal(formatRRule(rule), s);
  }
});

test('between() skips ahead for a long daily rule without COUNT', () => {
  const { rule } = parseRRule('FREQ=DAILY');
  const start = wallOf('2000-01-01T08:00');
  const got = between(rule, start, wallOf('2026-12-16'), wallOf('2026-12-19'));
  assert.deepEqual(got.map((w) => localOfWall(w)), ['2026-12-16T08:00', '2026-12-17T08:00', '2026-12-18T08:00']);
});

test('between() with an interval stays on the rule\'s rhythm after skipping', () => {
  const { rule } = parseRRule('FREQ=WEEKLY;INTERVAL=2;BYDAY=WE');
  const start = wallOf('2020-01-01T10:00');
  const got = between(rule, start, wallOf('2026-12-01'), wallOf('2027-01-01')).map((w) => localOfWall(w, true));
  // 2020-01-01 is a Wednesday; every other Wednesday from there.
  for (const d of got) assert.equal(((wallOf(d) - wallOf('2020-01-01')) / DAY_MS) % 14, 0);
  assert.equal(got.length, 2);
});

test('a rule that ends before it starts has no dates', () => {
  const { rule } = parseRRule('FREQ=DAILY;UNTIL=20200101');
  assert.equal(firstN(rule, wallOf('2026-01-01T10:00'), 5, wallOf('2020-01-01')).length, 0);
});

test('simplified expansion handles BYHOUR inside a window', () => {
  const { parts } = parseRRule('FREQ=DAILY;BYHOUR=9,18;COUNT=6');
  const start = wallOf('2026-12-16T09:00');
  const got = expandSimplified(parts, start, start, wallOf('2028-12-16'));
  assert.deepEqual(got.map((w) => localOfWall(w)), ['2026-12-16T09:00', '2026-12-16T18:00', '2026-12-17T09:00', '2026-12-17T18:00', '2026-12-18T09:00', '2026-12-18T18:00']);
});

test('simplified expansion caps at 500', () => {
  const { parts } = parseRRule('FREQ=HOURLY');
  const start = wallOf('2026-12-16T09:00');
  assert.equal(expandSimplified(parts, start, start, wallOf('2028-12-16')).length, 500);
});
