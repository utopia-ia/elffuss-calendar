// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Rules of the repository: licence headers, both languages complete, the offline file list,
// and nothing that a strict Content-Security-Policy with Trusted Types would refuse.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import es from '../../src/i18n/es.js';
import en from '../../src/i18n/en.js';
import { checkPlace, placeFromMessage } from '../../src/model/place.js';
import { searchItems } from '../../src/views/search.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (n === '.git' || n === 'node_modules') return [];
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const files = walk(ROOT).map((p) => relative(ROOT, p));
const sources = files.filter((f) => ['.js', '.mjs', '.css', '.html', '.py'].includes(extname(f)) || f.endsWith('.svg') && f.startsWith('icons/'));

test('every source file starts with the SPDX line and the copyright', () => {
  for (const f of sources) {
    const head = readFileSync(join(ROOT, f), 'utf8').split('\n').slice(0, 4).join('\n');
    assert.match(head, /SPDX-License-Identifier: Apache-2\.0/, f);
    assert.match(head, /Copyright \(c\) 2026 UtopiaIA/, f);
  }
});

test('Spanish and English have the same strings', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(es).sort());
  for (const k of Object.keys(es)) assert.equal(typeof en[k], typeof es[k], k);
});

test('the service worker caches exactly the files the app needs', () => {
  const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  const listed = [...sw.matchAll(/^\s+'([^']+)',$/gm)].map((m) => m[1]).filter((f) => f !== './');
  for (const f of listed) assert.ok(existsSync(join(ROOT, f)), `missing ${f}`);
  const needed = files.filter((f) => f.startsWith('src/') && f.endsWith('.js'));
  for (const f of needed) assert.ok(listed.includes(f), `sw.js does not cache ${f}`);
});

test('no HTML strings, inline handlers or inline styles (CSP and Trusted Types)', () => {
  for (const f of files.filter((x) => x.startsWith('src/') || x === 'sw.js')) {
    const s = readFileSync(join(ROOT, f), 'utf8');
    for (const bad of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function', "setAttribute('style'", 'setAttribute("style"', '.cssText']) {
      assert.ok(!s.includes(bad), `${f}: ${bad}`);
    }
  }
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /<style|style=|<script(?![^>]*\bsrc=)|\son[a-z]+=/i);
});

test('no third-party resource is referenced by the app', () => {
  for (const f of ['index.html', 'app.css', 'manifest.webmanifest', ...files.filter((x) => x.startsWith('src/'))]) {
    const s = readFileSync(join(ROOT, f), 'utf8');
    for (const m of s.matchAll(/https?:\/\/[^\s'"`)]+/g)) {
      assert.match(m[0], /^https:\/\/(map\.)?elffuss\.com\b|^http:\/\/www\.w3\.org\/2000\/svg$/, `${f}: ${m[0]}`);
    }
  }
});

test('a place from the picker is checked strictly', () => {
  assert.deepEqual(placeFromMessage({ type: 'place', place: { lat_e7: 404187000, lon_e7: -36693000, name: ' Clínica ', extra: 1 } }), { lat_e7: 404187000, lon_e7: -36693000, name: 'Clínica' });
  assert.equal(checkPlace({ lat_e7: 40.4, lon_e7: 1 }), null);
  assert.equal(checkPlace({ lat_e7: '1', lon_e7: 1 }), null);
  assert.equal(checkPlace({ lat_e7: 900000001, lon_e7: 1 }), null);
  assert.equal(checkPlace({ lat_e7: 1, lon_e7: 1, note: 'x'.repeat(1001) }), null);
  assert.equal(checkPlace({ lat_e7: 1, lon_e7: 1, name: 'x'.repeat(81) }), null);
  assert.deepEqual(checkPlace({ lat_e7: 1, lon_e7: 1800000000 }), { lat_e7: 1, lon_e7: -1800000000 });
  assert.equal(placeFromMessage({ type: 'other' }), null);
  assert.equal(placeFromMessage('place'), null);
});

test('search is accent- and case-insensitive across title, place, «con» and notes', () => {
  const it = (values) => ({ colId: 'c', id: values.title, values });
  const items = [it({ title: 'Dentista', with: 'Dra. López' }), it({ title: 'Cena', location: { text: 'Café Comercial' } }), it({ title: 'Yoga', notes: 'Llevar esterilla' })];
  assert.deepEqual(searchItems(items, 'lopez').map((x) => x.id), ['Dentista']);
  assert.deepEqual(searchItems(items, 'CAFE').map((x) => x.id), ['Cena']);
  assert.deepEqual(searchItems(items, 'esterilla').map((x) => x.id), ['Yoga']);
});
