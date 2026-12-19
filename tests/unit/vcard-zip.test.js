// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseVCF } from '../../src/ics/vcard.js';
import { readZip, writeZip, isZip } from '../../src/ics/zip.js';

const fx = (n) => readFileSync(new URL(`../fixtures/${n}`, import.meta.url));

test('vCard: only names and birthdays, every BDAY form', () => {
  const { people, stats } = parseVCF(fx('contacts.vcf'));
  assert.deepEqual(people, [
    { name: 'La abuela', year: 1941, month: 3, day: 3 },
    { name: 'Carmen Ruiz', year: 1980, month: 1, day: 2 },
    { name: 'Tío Ramón', year: null, month: 2, day: 3 },
    { name: 'Bea Martín', year: null, month: 3, day: 21 },
    { name: 'Lucía', year: 2018, month: 1, day: 14 },
    { name: 'María Gómez', year: 2000, month: 2, day: 29 },
  ]);
  assert.equal(stats.contacts, 7);
  assert.equal(stats.withoutBirthday, 1);
});

test('vCard: nothing but name and date can come out', () => {
  const json = JSON.stringify(parseVCF(fx('contacts.vcf')));
  for (const s of ['600', '@', 'Calle Mayor', 'rosas', '/9j/', 'tel:']) assert.ok(!json.includes(s), s);
  for (const p of parseVCF(fx('contacts.vcf')).people) assert.deepEqual(Object.keys(p).sort(), ['day', 'month', 'name', 'year']);
});

test('zip made by a real zip tool is read (deflate)', async () => {
  const bytes = new Uint8Array(fx('takeout.zip'));
  assert.ok(isZip(bytes));
  const entries = await readZip(bytes);
  assert.deepEqual(entries.map((e) => e.name), ['google.ics', 'thunderbird.ics']);
  assert.equal(new TextDecoder().decode(entries[0].data), fx('google.ics').toString('utf8'));
});

test('zip writer → reader round trip, UTF-8 names, stored and deflated entries', async () => {
  const files = [{ name: 'Familia.ics', data: 'BEGIN:VCALENDAR\r\n'.repeat(50) }, { name: 'Cumpleaños.ics', data: 'x' }];
  const z = await writeZip(files, new Date(2026, 11, 16, 9, 30));
  const back = await readZip(z);
  assert.deepEqual(back.map((e) => [e.name, new TextDecoder().decode(e.data)]), files.map((f) => [f.name, f.data]));
});
