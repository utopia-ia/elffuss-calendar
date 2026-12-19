// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { occurrences, hasAnyDate, valuesForOccurrence } from '../../src/model/occurrences.js';
import { blankEvent, birthdayRule, ageIn, birthdayDate, checkEvent, docIdFor } from '../../src/model/events.js';
import { saveEvent, deleteEvent, apply } from '../../src/model/series.js';
import { readFiles, summary, applyImport, applyBirthdays, exportCalendar, exportAll, exportOne } from '../../src/model/files.js';
import { Store, MemoryBackend, PREFS } from '../../src/store/store.js';
import { dayOf, localOfWall, DAY_MS } from '../../src/ics/civil.js';
import { readZip } from '../../src/ics/zip.js';

const ev = (o) => ({ ...blankEvent(o.kind || 'event'), uid: o.uid || 'u', ...o });
const item = (o, colId = 'c', id = o.uid || 'u') => ({ colId, id, values: ev(o) });
const day = (s) => dayOf(s);
const hm = (o) => localOfWall(o.startWall).slice(11, 16);
const NOW = Date.parse('2026-12-16T09:00:00Z');

test('timed event with a zone follows the viewer; all-day stays on its date; floating keeps its wall', () => {
  const items = [
    item({ uid: 'a', title: 'Llamada', start: '2026-12-16T10:00', tz: 'Europe/Madrid' }),
    item({ uid: 'b', title: 'Viaje', all_day: true, start: '2026-12-16', end: '2026-12-18' }),
    item({ uid: 'c', title: 'Desayuno', start: '2026-12-16T08:00', tz: null }),
  ];
  const mad = occurrences(items, day('2026-12-16'), day('2026-12-17'), 'Europe/Madrid');
  const ny = occurrences(items, day('2026-12-16'), day('2026-12-17'), 'America/New_York');
  assert.equal(hm(mad.find((o) => o.v.uid === 'a')), '10:00');
  const nyCall = ny.find((o) => o.v.uid === 'a');
  assert.equal(hm(nyCall), '04:00');
  assert.equal(nyCall.zoneNote, 'Europe/Madrid');
  assert.equal(mad.find((o) => o.v.uid === 'a').zoneNote, null);
  assert.equal(hm(ny.find((o) => o.v.uid === 'c')), '08:00');
  const trip = ny.find((o) => o.v.uid === 'b');
  assert.equal(trip.startDay, day('2026-12-16'));
  assert.equal(trip.endDay, day('2026-12-18'));
});

test('02:30 on the spring-forward day shows at 03:30 with a gap flag', () => {
  const o = occurrences([item({ start: '2026-03-29T02:30', tz: 'Europe/Madrid' })], day('2026-03-29'), day('2026-03-30'), 'Europe/Madrid')[0];
  assert.equal(hm(o), '03:30');
  assert.equal(o.gap, true);
});

test('a weekly rule at 09:00 keeps 09:00 local across the DST change', () => {
  const items = [item({ start: '2026-10-19T09:00', tz: 'Europe/Madrid', rrule: { freq: 'WEEKLY' } })];
  const occ = occurrences(items, day('2026-10-19'), day('2026-11-03'), 'Europe/Madrid');
  assert.deepEqual(occ.map(hm), ['09:00', '09:00', '09:00']);
  assert.notEqual(occ[1].startMs - occ[0].startMs, occ[2].startMs - occ[1].startMs);
});

test('EXDATE removes, an override replaces, a cancelled override hides', () => {
  const items = [
    item({ uid: 's', title: 'Inglés', start: '2026-12-07T17:30', end: '2026-12-07T18:30', tz: 'Europe/Madrid', rrule: { freq: 'WEEKLY', byday: ['MO', 'WE'] }, exdates: ['2026-12-09T17:30'] }, 'c', 'm'),
    { colId: 'c', id: 'o1', values: ev({ uid: 's', title: 'Inglés (tarde)', start: '2026-12-14T19:00', end: '2026-12-14T20:00', tz: 'Europe/Madrid', recurrence_id: '2026-12-14T17:30' }) },
    { colId: 'c', id: 'o2', values: ev({ uid: 's', title: 'Inglés', start: '2026-12-16T17:30', tz: 'Europe/Madrid', recurrence_id: '2026-12-16T17:30', status: 'cancelled' }) },
  ];
  const occ = occurrences(items, day('2026-12-07'), day('2026-12-21'), 'Europe/Madrid');
  assert.deepEqual(occ.map((o) => `${localOfWall(o.startWall)} ${o.v.title}`), [
    '2026-12-07T17:30 Inglés', '2026-12-14T19:00 Inglés (tarde)',
  ]);
  assert.equal(occ[1].docId, 'o1');
  assert.equal(occ[1].masterId, 'm');
  assert.equal(occ[1].rid, '2026-12-14T17:30');
});

test('an override moved into the range from outside it still shows', () => {
  const items = [
    item({ uid: 's', start: '2026-12-07T10:00', tz: 'Europe/Madrid', rrule: { freq: 'WEEKLY' } }, 'c', 'm'),
    { colId: 'c', id: 'o', values: ev({ uid: 's', title: 'Movido', start: '2026-12-23T10:00', tz: 'Europe/Madrid', recurrence_id: '2026-12-14T10:00' }) },
  ];
  const occ = occurrences(items, day('2026-12-23'), day('2026-12-24'), 'Europe/Madrid');
  assert.deepEqual(occ.map((o) => o.v.title), ['Movido']);
});

test('birthdays: age when the year is known, 29 February on 28 February in common years', () => {
  assert.equal(ageIn(1941, 2027), 86);
  assert.equal(ageIn(null, 2027), null);
  assert.equal(birthdayDate('2000-02-29', 2027), '2027-02-28');
  assert.equal(birthdayDate('2000-02-29', 2028), '2028-02-29');
  const b = checkEvent({ ...blankEvent('birthday'), title: 'María', start: '2000-02-29', birth_year: 2000 }).values;
  assert.deepEqual(b.rrule, birthdayRule('2000-02-29'));
  const occ = occurrences([item({ ...b, uid: 'm' })], day('2027-01-01'), day('2029-01-01'), 'Europe/Madrid');
  assert.deepEqual(occ.map((o) => localOfWall(o.startDay * DAY_MS, true)), ['2027-02-28', '2028-02-29']);
  const plain = occurrences([item({ kind: 'birthday', uid: 'p', all_day: true, start: '2024-02-29', rrule: { freq: 'YEARLY' } })], day('2027-01-01'), day('2028-01-01'), 'UTC');
  assert.equal(localOfWall(plain[0].startDay * DAY_MS, true), '2027-02-28');
});

test('a rule that produces no date is detected', () => {
  assert.equal(hasAnyDate(ev({ start: '2026-01-01T10:00', rrule: { freq: 'DAILY', count: 2 }, exdates: ['2026-01-01T10:00', '2026-01-02T10:00'] })), false);
  assert.equal(hasAnyDate(ev({ start: '2026-01-01T10:00', rrule: { freq: 'DAILY', count: 3 }, exdates: ['2026-01-01T10:00'] })), true);
});

async function freshStore() {
  const s = await new Store(new MemoryBackend(), { now: () => NOW }).open();
  const col = await s.createCollection({ name: 'Mi calendario' });
  return { s, col };
}

test('repeating event: «Solo este», «Este y los siguientes», «Todos»', async () => {
  const { s, col } = await freshStore();
  const base = { ...blankEvent(), title: 'Gimnasio', start: '2027-01-04T18:00', end: '2027-01-04T19:00', tz: 'Europe/Madrid', rrule: { freq: 'WEEKLY', byday: ['MO', 'WE'], until: '2027-06-30' } };
  const created = await saveEvent({ store: s, colId: col, edited: base, alarms: [] });
  await apply(s, created);
  const masterId = created.id;
  const list = () => occurrences(s.live(col).map((d) => ({ colId: col, id: d.id, values: d.values })), day('2027-01-04'), day('2027-01-25'), 'Europe/Madrid');
  assert.equal(list().length, 6);
  // Solo este: the second occurrence moves to 20:00.
  const o2 = list()[1];
  const r1 = await saveEvent({ store: s, colId: col, docId: o2.docId, masterId, master: o2.master, rid: o2.rid, occStart: o2.rid, scope: 'one', edited: { ...valuesForOccurrence(o2), start: '2027-01-06T20:00', end: '2027-01-06T21:00', rrule: null } });
  await apply(s, r1);
  assert.deepEqual(list().map(hm), ['18:00', '20:00', '18:00', '18:00', '18:00', '18:00']);
  // Este y los siguientes from the 4th: title changes from there on.
  const o4 = list()[3];
  const r2 = await saveEvent({ store: s, colId: col, docId: o4.docId, masterId, master: o4.master, rid: o4.rid, occStart: o4.rid, scope: 'following', edited: { ...valuesForOccurrence(o4), title: 'Gimnasio nuevo' } });
  await apply(s, r2);
  assert.deepEqual(list().map((o) => o.v.title), ['Gimnasio', 'Gimnasio', 'Gimnasio', 'Gimnasio nuevo', 'Gimnasio nuevo', 'Gimnasio nuevo']);
  // Todos (on the old series): back to 17:00; its override is dropped.
  const o1 = list()[0];
  const r3 = await saveEvent({ store: s, colId: col, docId: o1.docId, masterId, master: o1.master, rid: o1.rid, occStart: o1.rid, scope: 'all', edited: { ...valuesForOccurrence(o1), start: '2027-01-04T17:00', end: '2027-01-04T18:00' } });
  await apply(s, r3);
  assert.deepEqual(list().map(hm), ['17:00', '17:00', '17:00', '18:00', '18:00', '18:00']);
  // Delete «Solo este» then «Todos».
  const d1 = list()[1];
  await apply(s, await deleteEvent({ store: s, colId: col, docId: d1.docId, masterId, rid: d1.rid, scope: 'one' }));
  assert.equal(list().length, 5);
  const d2 = list()[3];
  await apply(s, await deleteEvent({ store: s, colId: col, docId: d2.docId, masterId: d2.masterId, rid: d2.rid, scope: 'all' }));
  assert.equal(list().length, 2);
});

test('import: summary, one write, same file twice changes nothing, higher SEQUENCE replaces', async () => {
  const { s, col } = await freshStore();
  const google = readFileSync(new URL('../fixtures/google.ics', import.meta.url));
  const read = await readFiles([{ name: 'ana.ejemplo@example.com.ics', bytes: new Uint8Array(google) }], { now: NOW, deviceTz: 'Europe/Madrid' });
  const sum = summary(read);
  assert.equal(sum.events, 3);
  assert.equal(sum.emails, 3);
  let color = 2;
  const choice = { mode: 'new', fallbackName: 'Calendario importado', nextColor: () => color++ };
  const r1 = await applyImport(s, read, choice, NOW);
  assert.equal(r1.added, 4);
  const newCol = r1.colIds[0];
  assert.equal(s.collection(newCol).name, 'Calendario importado');
  assert.ok(!JSON.stringify(s.collection(newCol)).includes('@'));
  const before = JSON.stringify(s.live(newCol));
  const r2 = await applyImport(s, read, { mode: 'existing', colId: newCol }, NOW);
  assert.equal(r2.added + r2.updated, 0);
  assert.equal(JSON.stringify(s.live(newCol)), before);
  const bumped = google.toString('utf8').replace('SEQUENCE:2', 'SEQUENCE:5').replace('SUMMARY:Recoger a Lucía de inglés\r\n', 'SUMMARY:Recoger a Lucía\r\n');
  const read3 = await readFiles([{ name: 'g.ics', bytes: new TextEncoder().encode(bumped) }], { now: NOW, deviceTz: 'Europe/Madrid' });
  const r3 = await applyImport(s, read3, { mode: 'existing', colId: newCol }, NOW);
  assert.equal(r3.updated, 1);
  const id = await docIdFor('7kq2m1v8p0s3t5u9w4x6y8z1a2@google.com');
  assert.equal(s.get(newCol, id).title, 'Recoger a Lucía');
  assert.deepEqual(s.get(PREFS, `alarm/${newCol}/${id}`), { list: [{ m: 30 }] });
  // The stored calendar holds no attendee address.
  const all = JSON.stringify([...s.docs.values()].map((m) => [...m.values()]));
  for (const a of ['bea.martin@example.org', 'carmen@example.net', 'ana.ejemplo@example.com']) assert.ok(!all.includes(a), a);
  void col;
});

test('import of a zip makes one calendar per file; contacts give birthdays once', async () => {
  const { s } = await freshStore();
  const zip = new Uint8Array(readFileSync(new URL('../fixtures/takeout.zip', import.meta.url)));
  const read = await readFiles([{ name: 'takeout.zip', bytes: zip }], { now: NOW, deviceTz: 'Europe/Madrid' });
  assert.equal(read.calendars.length, 2);
  assert.equal(summary(read).tasks, 2);
  let color = 0;
  const r = await applyImport(s, read, { mode: 'new', fallbackName: 'Calendario importado', nextColor: () => color++ }, NOW);
  assert.equal(r.colIds.length, 2);
  const bdays = await s.createCollection({ name: 'Cumpleaños', kind: 'birthdays' });
  const vcf = await readFiles([{ name: 'contacts.vcf', bytes: new Uint8Array(readFileSync(new URL('../fixtures/contacts.vcf', import.meta.url))) }]);
  assert.equal(vcf.people.length, 6);
  assert.equal((await applyBirthdays(s, vcf.people, bdays, NOW)).added, 6);
  assert.equal((await applyBirthdays(s, vcf.people, bdays, NOW)).added, 0);
  for (const bad of ['+34', 'example.com', 'Calle Mayor']) assert.ok(!JSON.stringify(s.live(bdays)).includes(bad), bad);
});

test('export: a calendar, all calendars as zip, one event with its reminders', async () => {
  const { s, col } = await freshStore();
  const r = await saveEvent({ store: s, colId: col, edited: { ...blankEvent('appointment'), title: 'Dentista', with: 'Dra. López', start: '2027-01-12T09:30', end: '2027-01-12T10:00', tz: 'Europe/Madrid' }, alarms: [{ d: 1, t: '20:00' }, { m: 60 }] });
  await apply(s, r);
  await s.createCollection({ name: 'Cumpleaños', kind: 'birthdays' });
  const one = exportOne(s, col, r.id, NOW);
  assert.equal(one.fileName, 'Dentista.ics');
  assert.match(one.text, /METHOD:PUBLISH/);
  assert.match(one.text, /X-ELFFUSS-KIND:APPOINTMENT/);
  assert.match(one.text, /TRIGGER:-PT13H30M/);
  assert.match(one.text, /TRIGGER:-PT1H/);
  assert.match(one.text, /BEGIN:VTIMEZONE/);
  const cal = exportCalendar(s, col, NOW);
  assert.equal(cal.fileName, 'Mi calendario.ics');
  const all = await exportAll(s, NOW);
  assert.equal(all.type, 'application/zip');
  const entries = await readZip(all.bytes);
  assert.deepEqual(entries.map((e) => e.name).sort(), ['Cumpleaños.ics', 'Mi calendario.ics']);
});
