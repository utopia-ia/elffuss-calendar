// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Documents with per-field clocks and a hybrid logical clock, as in the personal collections
// contract: merge per field, last writer wins, ties by device id; a delete is a tombstone that
// keeps the clocks and drops the values. Pure functions; step 0 uses them locally only, so a
// later sync adds transport without migrating data.

export const SKEW = 5 * 60 * 1000;
export const HOLD_MAX = 24 * 60 * 60 * 1000;
export const TOMBSTONE_DAYS = 180;

/** hlc = { t: ms, c: 0..65535, d: device id }. */
export function compare(a, b) {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  if (a.t !== b.t) return a.t < b.t ? -1 : 1;
  if (a.c !== b.c) return a.c < b.c ? -1 : 1;
  return a.d < b.d ? -1 : a.d > b.d ? 1 : 0;
}

/** Next clock for a local op. */
export function tick(last, wall, device) {
  let t = Math.max(wall, last ? last.t : 0);
  let c = last && t === last.t ? last.c + 1 : 0;
  if (c > 65535) { t += 1; c = 0; }
  return { t, c, d: device };
}

/**
 * A clock received with someone else's op. Returns { clock, verdict } where verdict is
 * 'apply', 'hold' (stamped more than SKEW ahead of our wall clock) or 'drop' (more than 24 h ahead).
 * A held op is neither applied nor adopted.
 */
export function receive(last, remote, wall) {
  if (remote.t > wall + HOLD_MAX) return { clock: last, verdict: 'drop' };
  if (remote.t > wall + SKEW) return { clock: last, verdict: 'hold' };
  const clock = compare(remote, last) > 0 ? { t: remote.t, c: remote.c, d: last ? last.d : remote.d } : last;
  return { clock, verdict: 'apply' };
}

function emptied(doc) {
  if (!doc.del) return doc;
  const f = {};
  for (const [k, fv] of Object.entries(doc.f)) {
    f[k] = compare(fv.at, doc.del) > 0 ? fv : { at: fv.at };
  }
  return { ...doc, f };
}

/** Applies one op { doc, set?, del?, at } to a document (or to nothing). Returns a new document. */
export function applyOp(doc, op) {
  const next = doc ? { id: doc.id, f: { ...doc.f }, ...(doc.del ? { del: doc.del } : {}) } : { id: op.doc, f: {} };
  if (op.del) {
    if (!next.del || compare(op.at, next.del) > 0) next.del = op.at;
  }
  if (op.set) {
    for (const [k, v] of Object.entries(op.set)) {
      const cur = next.f[k];
      if (!cur || compare(op.at, cur.at) > 0) next.f[k] = { v, at: op.at };
    }
  }
  return emptied(next);
}

/** Merges two replicas of one document. Commutative, associative, idempotent. */
export function mergeDocs(a, b) {
  if (!a) return b;
  if (!b) return a;
  const f = {};
  for (const k of new Set([...Object.keys(a.f), ...Object.keys(b.f)])) {
    const x = a.f[k], y = b.f[k];
    if (!x) f[k] = y;
    else if (!y) f[k] = x;
    else {
      const c = compare(x.at, y.at);
      f[k] = c >= 0 ? (c === 0 && !('v' in x) ? y : x) : y;
    }
  }
  const del = compare(a.del, b.del) >= 0 ? a.del : b.del;
  return emptied({ id: a.id, f, ...(del ? { del } : {}) });
}

export function isLive(doc) {
  if (!doc) return false;
  if (!doc.del) return true;
  return Object.values(doc.f).some((fv) => compare(fv.at, doc.del) > 0);
}

export function valuesOf(doc) {
  if (!isLive(doc)) return null;
  const out = {};
  for (const [k, fv] of Object.entries(doc.f)) if ('v' in fv) out[k] = fv.v;
  return out;
}

export function lastChange(doc) {
  let t = doc.del ? doc.del.t : 0;
  for (const fv of Object.values(doc.f)) t = Math.max(t, fv.at.t);
  return t;
}

/** A tombstone older than 180 days can be forgotten. */
export function expired(doc, now) {
  return !isLive(doc) && doc.del && now - doc.del.t > TOMBSTONE_DAYS * 86400000;
}

// ---------- Local-only fields (never leave the owner's devices) ----------

export const LOCAL_ONLY = Object.freeze({ calendar: Object.freeze(['x', 'person', 'alarms', 'source']) });

/** Strips local-only fields from ops addressed to a chat; throws if one survives (defence in depth). */
export function encodeForChat(app, ops) {
  const banned = LOCAL_ONLY[app] || [];
  const out = ops.map((op) => {
    if (!op.set) return op;
    const set = {};
    for (const [k, v] of Object.entries(op.set)) if (!banned.includes(k)) set[k] = v;
    return { ...op, set };
  });
  for (const op of out) for (const k of Object.keys(op.set || {})) if (banned.includes(k)) throw new Error(`local-only field ${k}`);
  assertCanonical(out);
  return out;
}

/** Canonical JSON: no floats, no undefined, no non-plain objects. */
export function assertCanonical(v) {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return;
  if (typeof v === 'number') { if (!Number.isInteger(v)) throw new Error('float in canonical value'); return; }
  if (Array.isArray(v)) { v.forEach(assertCanonical); return; }
  if (typeof v === 'object') { for (const x of Object.values(v)) assertCanonical(x); return; }
  throw new Error(`not canonical: ${typeof v}`);
}
