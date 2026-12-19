// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, tick, receive, applyOp, mergeDocs, valuesOf, isLive, encodeForChat, assertCanonical, SKEW } from '../../src/store/merge.js';
import { Store, MemoryBackend, PREFS } from '../../src/store/store.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return s / 2 ** 32; };
}

test('clock ticks are strictly increasing, even with a clock that goes back', () => {
  let c = null;
  const seen = [];
  for (const wall of [100, 100, 100, 50, 200, 200]) { c = tick(c, wall, 'A'); seen.push(c); }
  for (let i = 1; i < seen.length; i++) assert.equal(compare(seen[i - 1], seen[i]), -1);
  assert.deepEqual(seen[3], { t: 100, c: 3, d: 'A' });
});

test('an op stamped more than 5 minutes ahead is held, more than 24 h dropped', () => {
  const wall = 1_000_000_000;
  assert.equal(receive(null, { t: wall + SKEW - 1, c: 0, d: 'B' }, wall).verdict, 'apply');
  assert.equal(receive(null, { t: wall + 3600000, c: 0, d: 'B' }, wall).verdict, 'hold');
  assert.equal(receive(null, { t: wall + 25 * 3600000, c: 0, d: 'B' }, wall).verdict, 'drop');
  const held = receive({ t: wall, c: 0, d: 'A' }, { t: wall + 3600000, c: 0, d: 'B' }, wall);
  assert.deepEqual(held.clock, { t: wall, c: 0, d: 'A' });
});

test('a delete keeps clocks and drops values; a later write brings the document back', () => {
  let d = applyOp(null, { doc: 'e', set: { title: 'Dentista', notes: 'tarjeta' }, at: { t: 1, c: 0, d: 'A' } });
  d = applyOp(d, { doc: 'e', del: true, at: { t: 2, c: 0, d: 'A' } });
  assert.equal(isLive(d), false);
  assert.ok(!JSON.stringify(d).includes('Dentista'));
  assert.ok(!JSON.stringify(d).includes('tarjeta'));
  d = applyOp(d, { doc: 'e', set: { title: 'Dentista (otra vez)' }, at: { t: 3, c: 0, d: 'B' } });
  assert.deepEqual(valuesOf(d), { title: 'Dentista (otra vez)' });
});

test('three replicas converge whatever the order, duplicates and drops (1000 seeds)', () => {
  const fields = ['title', 'start', 'notes', 'location'];
  for (let seed = 1; seed <= 1000; seed++) {
    const r = rng(seed);
    const ops = [];
    const clocks = { A: null, B: null, C: null };
    for (let i = 0; i < 30; i++) {
      const dev = 'ABC'[Math.floor(r() * 3)];
      const wall = 1000 + Math.floor(r() * 50) + Math.floor((r() - 0.5) * 20);
      clocks[dev] = tick(clocks[dev], wall, dev);
      const op = r() < 0.15 ? { doc: 'x', del: true, at: clocks[dev] } : { doc: 'x', set: { [fields[Math.floor(r() * 4)]]: `${dev}${i}` }, at: clocks[dev] };
      ops.push(op);
    }
    const replica = () => {
      const order = ops.map((o) => [r(), o]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
      const withDup = [...order, ...order.filter(() => r() < 0.3)];
      return withDup.reduce((d, op) => applyOp(d, op), null);
    };
    const a = replica(), b = replica(), c = replica();
    assert.deepEqual(a, b, `seed ${seed}`);
    assert.deepEqual(b, c, `seed ${seed}`);
    assert.deepEqual(mergeDocs(a, b), a);
    // Merging partial replicas gives the same as applying everything.
    const half1 = ops.filter((_, i) => i % 2).reduce((d, op) => applyOp(d, op), null);
    const half2 = ops.filter((_, i) => !(i % 2)).reduce((d, op) => applyOp(d, op), null);
    assert.deepEqual(mergeDocs(half1, half2), a, `merge seed ${seed}`);
    assert.deepEqual(mergeDocs(half2, half1), a, `merge2 seed ${seed}`);
  }
});

test('local-only fields never leave in an op to a chat; floats refused', () => {
  const out = encodeForChat('calendar', [{ doc: 'e', set: { title: 'Cena', x: { lines: ['URL:x'] }, person: 'p1', alarms: [] }, at: { t: 1, c: 0, d: 'A' } }]);
  assert.deepEqual(Object.keys(out[0].set), ['title']);
  assert.throws(() => assertCanonical({ lat: 40.4 }));
  assert.doesNotThrow(() => assertCanonical({ lat_e7: 404000000 }));
});

test('store: collections, writes only changed fields, persists, reopens', async () => {
  const be = new MemoryBackend();
  let now = 1_700_000_000_000;
  const s = await new Store(be, { now: () => now }).open();
  const id = await s.createCollection({ name: 'Mi calendario', color: 1 });
  await s.write(id, [{ doc: 'e1', set: { title: 'Cena con Bea', start: '2026-12-19T21:00' } }]);
  now += 1000;
  const n = await s.write(id, [{ doc: 'e1', set: { title: 'Cena con Bea', start: '2026-12-19T21:30' } }]);
  assert.equal(n, 1);
  const raw = s.raw(id, 'e1');
  assert.ok(compare(raw.f.start.at, raw.f.title.at) > 0);
  await s.write(PREFS, [{ doc: `alarm/${id}/e1`, set: { list: [{ m: 60 }] } }]);
  const s2 = await new Store(be, { now: () => now }).open();
  assert.equal(s2.device, s.device);
  assert.deepEqual(s2.get(id, 'e1'), { title: 'Cena con Bea', start: '2026-12-19T21:30' });
  assert.deepEqual(s2.collections().map((c) => c.name), ['Mi calendario']);
  assert.deepEqual(s2.get(PREFS, `alarm/${id}/e1`), { list: [{ m: 60 }] });
  await s2.write(id, [{ doc: 'e1', del: true }]);
  assert.equal(s2.live(id).length, 0);
  await s2.deleteCollection(id);
  assert.equal(s2.get(PREFS, `alarm/${id}/e1`), null);
});
