// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseICS, safeCalendarName } from '../../src/ics/parse.js';
import { writeICS, safeFileName } from '../../src/ics/write.js';
import { foldLine, unfold, octets, parseLine } from '../../src/ics/lines.js';

const NOW = Date.parse('2026-12-16T09:00:00Z');
const fx = (n) => readFileSync(new URL(`../fixtures/${n}`, import.meta.url));
const parse = (n, tz = 'Europe/Madrid') => parseICS(fx(n), { now: NOW, deviceTz: tz });
const byUid = (r, uid) => r.events.find((e) => e.values.uid === uid && !e.values.recurrence_id);

test('Google export: zones, rule, EXDATE, override, alarms, names without addresses', () => {
  const r = parse('google.ics');
  assert.equal(r.stats.events, 3);
  assert.equal(r.stats.overrides, 1);
  assert.equal(r.stats.emails, 3);
  const e = byUid(r, '7kq2m1v8p0s3t5u9w4x6y8z1a2@google.com');
  assert.equal(e.values.tz, 'Europe/Madrid');
  assert.equal(e.values.start, '2026-01-05T18:00');
  assert.deepEqual(e.values.rrule, { freq: 'WEEKLY', until: '2026-06-30T23:59:59', byday: ['MO', 'WE'] });
  assert.deepEqual(e.values.exdates, ['2026-04-06T18:00', '2026-04-08T18:00']);
  assert.equal(e.values.with, 'Bea Martín');
  assert.equal(e.values.seq, 2);
  assert.deepEqual(e.alarms, [{ m: 30 }]);
  assert.ok(e.x.lines.includes('X-GOOGLE-CONFERENCE:https://meet.example.com/abc-defg-hij'));
  const o = r.events.find((x) => x.values.recurrence_id);
  assert.equal(o.values.recurrence_id, '2026-03-04T18:00');
  assert.equal(o.values.start, '2026-03-04T19:00');
  const allDay = byUid(r, '0a1b2c3d4e5f6g7h8i9j@google.com');
  assert.equal(allDay.values.all_day, true);
  assert.equal(allDay.values.end, '2026-12-26');
});

test('no e-mail address of a fixture is kept anywhere in an event', () => {
  for (const f of ['google.ics', 'apple.ics', 'outlook.ics', 'thunderbird.ics', 'edges.ics']) {
    const text = fx(f).toString('utf8').replace(/\r\n[ \t]/g, '');
    const addresses = [...text.matchAll(/(?:mailto:|CN=)([^;:\r\n"]+@[^;:\r\n"]+)/gi)].map((m) => m[1].toLowerCase());
    const json = JSON.stringify(parse(f).events).toLowerCase();
    for (const a of addresses) assert.ok(!json.includes(a), `${f}: ${a}`);
    if (f === 'google.ics' || f === 'outlook.ics') assert.ok(addresses.length >= 3);
  }
});

test('an e-mail-looking calendar name is not used', () => {
  assert.equal(safeCalendarName('ana.ejemplo@example.com', 'Calendario importado'), 'Calendario importado');
  assert.equal(safeCalendarName('Familia', 'Calendario importado'), 'Familia');
});

test('Apple export: structured location → place in integer degrees ×10^7, absolute alarm', () => {
  const r = parse('apple.ics');
  const d = byUid(r, '4F5C7B2E-1D3A-4C8B-9E0F-2A6B8C1D3E5F');
  assert.deepEqual(d.values.location.place, { lat_e7: 404187000, lon_e7: -36693000, name: 'Clínica Ibiza' });
  assert.equal(d.values.location.text, 'Clínica Ibiza, calle de Ibiza 12, 28009 Madrid');
  assert.deepEqual(d.alarms, [{ m: 60 }, { m: 810 }]);
  const b = byUid(r, 'B1C2D3E4-F5A6-4B7C-8D9E-0F1A2B3C4D5E');
  assert.equal(b.values.kind, 'birthday');
  assert.equal(b.values.birth_year, 1941);
});

test('Outlook export: Windows zone names mapped through CLDR, BYSETPOS kept', () => {
  const r = parse('outlook.ics');
  const e = r.events[0];
  assert.equal(e.values.tz, 'Europe/Paris');
  assert.deepEqual(e.values.rrule, { freq: 'MONTHLY', count: 6, byday: ['MO', 'TU', 'WE', 'TH', 'FR'], bysetpos: [-1] });
  assert.equal(e.values.with, 'Carmen Ruiz, Ana, Lucía Gómez');
  assert.equal(r.events[1].values.tz, 'Europe/Berlin');
  assert.deepEqual(e.alarms, [{ m: 15 }]);
});

test('Thunderbird export: prefixed TZID, floating rule, tasks counted and skipped', () => {
  const r = parse('thunderbird.ics');
  assert.equal(r.stats.tasks, 2);
  assert.equal(r.events.length, 2);
  assert.equal(r.events[0].values.tz, 'Europe/Madrid');
  assert.equal(r.events[1].values.tz, null);
});

test('edge file: custom VTIMEZONE, floating, simplified rule, ends fixed, no UID, journals', () => {
  const r = parse('edges.ics');
  const isla = byUid(r, 'isla-1@prueba');
  assert.equal(isla.values.tz, 'Atlantic/Canary');
  assert.equal(isla.x.tzid, 'Hora de la isla');
  assert.equal(byUid(r, 'flotante-1@prueba').values.tz, null);
  assert.equal(byUid(r, 'flotante-1@prueba').values.end, '2026-12-18T08:45');
  const h = byUid(r, 'horas-1@prueba');
  assert.equal(h.x.rule, 'FREQ=DAILY;BYHOUR=9,21;COUNT=8');
  assert.equal(h.values.rdates.length, 7);
  assert.equal(r.stats.simplified, 1);
  assert.equal(r.stats.endsFixed, 1);
  assert.equal(r.stats.journals, 1);
  assert.equal(r.stats.freebusy, 1);
  assert.ok(r.events.some((e) => e.values.uid.startsWith('gen-')));
  assert.deepEqual(byUid(r, 'exdates-1@prueba').values.exdates, ['2026-12-03T09:00', '2026-12-05T09:00', '2026-12-07T09:00']);
  assert.equal(byUid(r, 'pliegue-1@prueba').values.title, 'Ñandú, pingüino y corazón: líneas largas que se pliegan justo en el borde de los setenta y cinco octetos 🐧🐧🐧');
});

test('tolerant: BOM, LF only, invalid UTF-8, escapes, quoted params', () => {
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nDTSTART:20261201T100000Z\nSUMMARY:Caf'), 0xff, ...new TextEncoder().encode('\\, té\; y\\nmás\nATTENDEE;CN="Pérez: Ana";ROLE=REQ:mailto:a@example.com\nEND:VEVENT\nEND:VCALENDAR\n')]);
  const r = parseICS(bytes, { now: NOW, deviceTz: 'UTC' });
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].values.title, 'Caf�, té; y más');
  assert.equal(r.events[0].values.with, 'Pérez: Ana');
  assert.equal(parseLine('X;A="x:y";B=1,2:val:ue').params.A, 'x:y');
  assert.equal(parseLine('X;A="x:y";B=1,2:val:ue').value, 'val:ue');
});

test('folding at 75 octets never splits a UTF-8 sequence', () => {
  for (let pad = 60; pad < 80; pad++) {
    const line = `SUMMARY:${'a'.repeat(pad)}ñ€🐧${'b'.repeat(40)}ü`;
    const folded = foldLine(line);
    for (const l of folded.split('\r\n')) assert.ok(octets(l) <= 75, `${pad}: ${octets(l)}`);
    assert.equal(unfold(folded)[0], line);
    assert.doesNotMatch(folded, /�/);
  }
});

test('writer: header, VTIMEZONE per zone, CRLF, folded lines, UID kept', () => {
  const r = parse('google.ics');
  const text = writeICS({ name: 'Familia', events: r.events, now: NOW });
  assert.match(text, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\nPRODID:-\/\/UtopiaIA\/\/Elffuss Calendar\/\/EN\r\nCALSCALE:GREGORIAN\r\nX-WR-CALNAME:Familia\r\n/);
  assert.equal((text.match(/BEGIN:VTIMEZONE/g) || []).length, 1);
  assert.match(text, /TZID:Europe\/Madrid/);
  assert.match(text, /UID:7kq2m1v8p0s3t5u9w4x6y8z1a2@google\.com/);
  assert.match(text, /RRULE:FREQ=WEEKLY;UNTIL=20260630T215959Z;BYDAY=MO,WE/);
  assert.match(text, /RECURRENCE-ID;TZID=Europe\/Madrid:20260304T180000/);
  for (const l of text.split('\r\n')) assert.ok(octets(l) <= 75);
  assert.doesNotMatch(text.replace(/\r\n/g, ''), /\n/);
});

test('round trip: import → export → import gives the same events', () => {
  for (const f of ['google.ics', 'apple.ics', 'outlook.ics', 'thunderbird.ics', 'edges.ics']) {
    const a = parse(f);
    const text = writeICS({ name: a.name, events: a.events, now: NOW });
    const b = parseICS(text, { now: NOW, deviceTz: 'Europe/Madrid' });
    const key = (e) => `${e.values.uid}|${e.values.recurrence_id || ''}`;
    const norm = (r) => Object.fromEntries(r.events.map((e) => [key(e), { v: e.values, alarms: e.alarms, x: e.x }]));
    const na = norm(a), nb = norm(b);
    assert.deepEqual(Object.keys(nb).sort(), Object.keys(na).sort(), f);
    for (const k of Object.keys(na)) {
      assert.deepEqual(nb[k].v, na[k].v, `${f} ${k}`);
      assert.deepEqual(nb[k].alarms, na[k].alarms, `${f} ${k} alarms`);
      assert.deepEqual(nb[k].x?.lines || [], na[k].x?.lines || [], `${f} ${k} x`);
    }
  }
});

test('Google file → export keeps every unknown property in x', () => {
  const r = parse('google.ics');
  const text = writeICS({ name: null, events: r.events, now: NOW });
  for (const p of ['X-GOOGLE-CONFERENCE:https://meet.example.com/abc-defg-hij', 'URL:https://example.com/reserva/123', 'ATTACH;FMTTYPE=application/pdf:https://example.com/carta.pdf', 'CREATED:20251201T101500Z', 'TRANSP:OPAQUE']) {
    assert.ok(text.replace(/\r\n /g, '').includes(p), p);
  }
});

test('birthdays export as yearly all-day with CATEGORIES:BIRTHDAY and the year only in DTSTART', () => {
  const ev = { values: { uid: 'b@elffuss', kind: 'birthday', title: 'La abuela', all_day: true, start: '1941-03-03', end: null, tz: null, rrule: { freq: 'YEARLY' }, exdates: [], rdates: [], status: 'confirmed', location: null, with: null, notes: null, birth_year: 1941, seq: 0 }, alarms: [{ d: 0, t: '09:00' }] };
  const t = writeICS({ name: 'Cumpleaños', events: [ev], now: NOW });
  assert.match(t, /DTSTART;VALUE=DATE:19410303/);
  assert.match(t, /RRULE:FREQ=YEARLY/);
  assert.match(t, /CATEGORIES:BIRTHDAY/);
  assert.match(t, /TRIGGER:-PT15H|TRIGGER:PT9H/);
  const back = parseICS(t, { now: NOW, deviceTz: 'Europe/Madrid' }).events[0];
  assert.equal(back.values.birth_year, 1941);
  const noYear = writeICS({ name: 'C', events: [{ ...ev, values: { ...ev.values, birth_year: null, start: '2026-03-03' } }], now: NOW });
  assert.equal(parseICS(noYear, { now: NOW, deviceTz: 'Europe/Madrid' }).events[0].values.birth_year, null);
});

test('safe file names', () => {
  assert.equal(safeFileName('Familia: casa/playa?'), 'Familia- casa-playa-');
  assert.equal(safeFileName('  ..  '), 'calendario');
  assert.equal(safeFileName('CON'), 'CON-');
});

test('too many events: nothing is imported', () => {
  const ev = 'BEGIN:VEVENT\r\nUID:x\r\nDTSTART:20261201T100000Z\r\nEND:VEVENT\r\n';
  const big = `BEGIN:VCALENDAR\r\n${ev.repeat(50001)}END:VCALENDAR\r\n`;
  const r = parseICS(big, { now: NOW, deviceTz: 'UTC' });
  assert.equal(r.stats.tooMany, true);
  assert.equal(r.events.length, 0);
});
