// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Events as documents (data-model.md): ids, defaults per kind, and the checks a sheet applies.

import { cleanShown, clip } from '../ics/lines.js';
import { parseLocal, wallOf, localOfWall, DAY_MS, isLeap } from '../ics/civil.js';
import { randomId } from '../store/store.js';

export const KINDS = ['event', 'appointment', 'birthday'];
export const MAX = { title: 200, notes: 8000, text: 200, alarms: 3, alarmMinutes: 40320 };

/** Reminders by default, per kind (each person's own; data-model.md). */
export const DEFAULT_ALARMS = Object.freeze({
  event: [],
  appointment: [{ d: 1, t: '20:00' }, { m: 60 }],
  birthday: [{ d: 0, t: '09:00' }],
});

const enc = new TextEncoder();

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Document id: b64url(SHA-256(uid)[0:16]); an override adds 0x00 and its recurrence id. */
export async function docIdFor(uid, recurrenceId = null) {
  const u = enc.encode(uid);
  let bytes = u;
  if (recurrenceId) {
    const r = enc.encode(recurrenceId);
    bytes = new Uint8Array(u.length + 1 + r.length);
    bytes.set(u, 0);
    bytes[u.length] = 0;
    bytes.set(r, u.length + 1);
  }
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return b64url(h.subarray(0, 16));
}

export function newUid() {
  return `${randomId(16)}@elffuss`;
}

export function blankEvent(kind = 'event') {
  return {
    uid: '', kind, title: '', all_day: kind === 'birthday', start: '', end: null, tz: null, rrule: null,
    exdates: [], rdates: [], status: 'confirmed', location: null, with: null, notes: null,
    person: null, birth_year: null, seq: 0, by: null, x: null,
  };
}

/** The yearly rule of a birthday; 29 February falls on 28 February in common years. */
export function birthdayRule(start) {
  const p = parseLocal(start);
  if (p && p.m === 2 && p.d === 29) return { freq: 'YEARLY', bymonth: [2], bymonthday: [-1] };
  return { freq: 'YEARLY' };
}

/** Cleans and limits an event's values before they are stored. Returns { values, errors }. */
export function checkEvent(v) {
  const errors = [];
  const out = { ...blankEvent(v.kind), ...v };
  if (!KINDS.includes(out.kind)) out.kind = 'event';
  out.title = clip(cleanShown(out.title), MAX.title)[0];
  if (!out.title) errors.push('title');
  out.notes = out.notes ? clip(cleanShown(out.notes, true), MAX.notes)[0] || null : null;
  out.with = out.with ? clip(cleanShown(out.with), MAX.text)[0] || null : null;
  if (out.location) {
    const text = out.location.text ? clip(cleanShown(out.location.text), MAX.text)[0] : '';
    const place = out.location.place || null;
    out.location = text || place ? { ...(text ? { text } : {}), ...(place ? { place } : {}) } : null;
  }
  const s = parseLocal(out.start);
  if (!s) errors.push('start');
  if (out.all_day) {
    out.tz = null;
    if (s && !s.date) out.start = out.start.slice(0, 10);
    if (out.end) out.end = out.end.slice(0, 10);
  }
  if (out.end) {
    const e = parseLocal(out.end);
    if (!e) out.end = null;
    else if (s && wallOf(out.end) < wallOf(out.start)) errors.push('end');
  }
  if (out.kind === 'birthday') {
    out.all_day = true;
    out.tz = null;
    out.end = null;
    out.rrule = birthdayRule(out.start);
    if (out.birth_year != null) {
      const y = Number(out.birth_year);
      out.birth_year = Number.isInteger(y) && y >= 1900 && y <= 2100 ? y : null;
    }
  } else {
    out.birth_year = null;
  }
  if (out.kind !== 'appointment' && out.kind !== 'event') out.with = null;
  return { values: out, errors };
}

/** Age shown on a birthday in a given year, or null when the year of birth is unknown. */
export function ageIn(birthYear, year) {
  if (!birthYear) return null;
  const a = year - birthYear;
  return a >= 0 ? a : null;
}

/** Month and day of a birthday in a given year (29 Feb → 28 Feb in common years). */
export function birthdayDate(start, year) {
  const p = parseLocal(start);
  if (!p) return null;
  let d = p.d;
  if (p.m === 2 && p.d === 29 && !isLeap(year)) d = 28;
  return `${String(year).padStart(4, '0')}-${String(p.m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Shift a stored start/end by a wall delta (minutes), keeping its form. */
export function shiftLocal(s, deltaMs) {
  if (!s) return s;
  const isDate = /^\d{4}-\d{2}-\d{2}$/.test(s);
  return localOfWall(wallOf(s) + (isDate ? Math.round(deltaMs / DAY_MS) * DAY_MS : deltaMs), isDate);
}
