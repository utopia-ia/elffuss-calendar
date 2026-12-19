// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Civil calendar arithmetic with no time zone. A "day" is the number of days since 1970-01-01
// (proleptic Gregorian). A "wall" is the milliseconds of a wall-clock reading counted as if it
// were UTC: it orders and subtracts local times without touching any zone.

export const DAY_MS = 86400000;

export const pad2 = (n) => String(n).padStart(2, '0');
export const pad4 = (n) => String(n).padStart(4, '0');

export function isLeap(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y, m) {
  return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

export function dayFromYmd(y, m, d) {
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d);
  return Math.floor(dt.getTime() / DAY_MS);
}

export function ymdFromDay(n) {
  const dt = new Date(n * DAY_MS);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

/** Day of the week, 0 = Monday … 6 = Sunday. */
export function weekday(n) {
  return (((n + 3) % 7) + 7) % 7;
}

export const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

/**
 * Parses the stored forms 'YYYY-MM-DD' and 'YYYY-MM-DDTHH:MM[:SS]'.
 * Returns null when the text is not one of them.
 */
export function parseLocal(s) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  if (m[4] === undefined) return { y, m: mo, d, date: true, hh: 0, mm: 0, ss: 0 };
  const hh = +m[4], mm = +m[5], ss = m[6] ? +m[6] : 0;
  if (hh > 23 || mm > 59 || ss > 59) return null;
  return { y, m: mo, d, date: false, hh, mm, ss };
}

export function fmtDate(y, m, d) {
  return `${pad4(y)}-${pad2(m)}-${pad2(d)}`;
}

export function fmtDay(n) {
  const { y, m, d } = ymdFromDay(n);
  return fmtDate(y, m, d);
}

/** Canonical stored form: seconds only when they are not zero. */
export function fmtLocal(p) {
  const base = `${fmtDate(p.y, p.m, p.d)}T${pad2(p.hh)}:${pad2(p.mm)}`;
  return p.ss ? `${base}:${pad2(p.ss)}` : base;
}

export function wallFromParts(p) {
  return dayFromYmd(p.y, p.m, p.d) * DAY_MS + ((p.hh || 0) * 3600 + (p.mm || 0) * 60 + (p.ss || 0)) * 1000;
}

export function partsFromWall(w) {
  const day = Math.floor(w / DAY_MS);
  const { y, m, d } = ymdFromDay(day);
  let rest = Math.round((w - day * DAY_MS) / 1000);
  const hh = Math.floor(rest / 3600);
  rest -= hh * 3600;
  const mm = Math.floor(rest / 60);
  return { y, m, d, hh, mm, ss: rest - mm * 60, date: false };
}

/** Stored form → wall ms (dates at 00:00). */
export function wallOf(s) {
  const p = parseLocal(s);
  return p ? wallFromParts(p) : NaN;
}

export function localOfWall(w, dateOnly = false) {
  const p = partsFromWall(w);
  return dateOnly ? fmtDate(p.y, p.m, p.d) : fmtLocal(p);
}

export function dayOf(s) {
  const p = parseLocal(s);
  return p ? dayFromYmd(p.y, p.m, p.d) : NaN;
}

export function addDays(dateStr, n) {
  return fmtDay(dayOf(dateStr) + n);
}

export function monthIndex(y, m) {
  return y * 12 + (m - 1);
}
