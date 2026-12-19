// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Time zones from the platform's Intl data only: offsets, wall ↔ instant, and VTIMEZONE
// blocks for export. No time library.

import { DAY_MS, pad2, pad4, partsFromWall, ymdFromDay, dayFromYmd, weekday, WEEKDAYS, daysInMonth } from './civil.js';
import { WINDOWS_ZONES } from './windows-zones.js';

const fmtCache = new Map();

function formatter(tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric', era: 'short',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

const validCache = new Map();

export function isValidZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  if (validCache.has(tz)) return validCache.get(tz);
  let ok = false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); ok = true; } catch { ok = false; }
  validCache.set(tz, ok);
  return ok;
}

export function deviceZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

/** Offset of `tz` from UTC at instant `ms`, in minutes (east positive). */
export function offsetMinutes(ms, tz) {
  if (!tz || tz === 'UTC' || tz === 'Etc/UTC') return 0;
  const s = Math.floor(ms / 1000) * 1000;
  const parts = formatter(tz).formatToParts(new Date(s));
  const v = {};
  for (const p of parts) v[p.type] = p.value;
  let y = +v.year;
  if (v.era === 'BC' || v.era === 'B') y = 1 - y;
  const dt = new Date(0);
  dt.setUTCFullYear(y, +v.month - 1, +v.day);
  dt.setUTCHours(+v.hour, +v.minute, +v.second, 0);
  return Math.round((dt.getTime() - s) / 60000);
}

/** Instant → wall ms in `tz`. */
export function utcToWall(ms, tz) {
  return ms + offsetMinutes(ms, tz) * 60000;
}

/**
 * Wall ms in `tz` → instant. A wall time that happens twice (clocks go back) gives the first
 * one; a wall time that never happens (clocks go forward) is moved forward by the gap, and
 * `gap` is true so the view can say so.
 */
export function wallToUtc(wall, tz) {
  if (!tz || tz === 'UTC' || tz === 'Etc/UTC') return { ms: wall, gap: false };
  const oA = offsetMinutes(wall - DAY_MS, tz);
  const oB = offsetMinutes(wall + DAY_MS, tz);
  const tA = wall - oA * 60000;
  const tB = wall - oB * 60000;
  const okA = utcToWall(tA, tz) === wall;
  const okB = utcToWall(tB, tz) === wall;
  if (okA && okB) return { ms: Math.min(tA, tB), gap: false };
  if (okA) return { ms: tA, gap: false };
  if (okB) return { ms: tB, gap: false };
  // Rare: more than one change within two days. Walk to a fixed point.
  let t = wall - offsetMinutes(wall, tz) * 60000;
  for (let i = 0; i < 4; i++) {
    const next = wall - offsetMinutes(t, tz) * 60000;
    if (next === t) return { ms: t, gap: false };
    t = next;
  }
  return { ms: tA, gap: true };
}

export function windowsToIana(name) {
  return WINDOWS_ZONES[name] || null;
}

/**
 * Resolves a TZID from a file to an IANA name, or null. Accepts IANA names, Windows names, and
 * the prefixed forms some clients write (`/mozilla.org/20050126_1/Europe/Madrid`).
 */
export function resolveTzid(tzid) {
  if (!tzid) return null;
  const t = String(tzid).trim().replace(/^"|"$/g, '');
  if (t === 'UTC' || t === 'Z' || t === 'GMT' || t === 'Etc/UTC' || t === 'Etc/GMT') return 'UTC';
  if (/^[A-Za-z]+\/[A-Za-z0-9_+\-/]+$/.test(t) && isValidZone(t)) return t;
  const win = windowsToIana(t);
  if (win && isValidZone(win)) return win;
  const segs = t.split('/').filter(Boolean);
  for (let k = Math.min(3, segs.length); k >= 2; k--) {
    const cand = segs.slice(-k).join('/');
    if (/^[A-Za-z]/.test(cand) && isValidZone(cand)) return cand;
  }
  return null;
}

/** All offset changes of `tz` between the start of `fromYear` and the end of `toYear`. */
export function transitions(tz, fromYear, toYear) {
  const out = [];
  if (!tz || tz === 'UTC') return out;
  const start = dayFromYmd(fromYear, 1, 1) * DAY_MS;
  const end = dayFromYmd(toYear + 1, 1, 1) * DAY_MS;
  const step = 7 * DAY_MS;
  let prevT = start;
  let prevO = offsetMinutes(start, tz);
  for (let t = start + step; t <= end + step; t += step) {
    const o = offsetMinutes(t, tz);
    if (o !== prevO) {
      let lo = prevT, hi = t;
      while (hi - lo > 60000) {
        const mid = lo + Math.floor((hi - lo) / 120000) * 60000;
        if (mid <= lo) break;
        if (offsetMinutes(mid, tz) === prevO) lo = mid; else hi = mid;
      }
      if (hi < end) out.push({ ms: hi, from: prevO, to: o });
      prevO = o;
    }
    prevT = t;
  }
  return out;
}

export function fmtOffset(min) {
  const sign = min < 0 ? '-' : '+';
  const a = Math.abs(min);
  return `${sign}${pad2(Math.floor(a / 60))}${pad2(a % 60)}`;
}

function icsWall(w) {
  const p = partsFromWall(w);
  return `${pad4(p.y)}${pad2(p.m)}${pad2(p.d)}T${pad2(p.hh)}${pad2(p.mm)}${pad2(p.ss)}`;
}

function shortName(ms, tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(ms));
    const n = parts.find((p) => p.type === 'timeZoneName');
    return n ? n.value : '';
  } catch { return ''; }
}

function ruleOf(tr) {
  const w = tr.ms + tr.from * 60000;
  const day = Math.floor(w / DAY_MS);
  const { y, m, d } = ymdFromDay(day);
  const wd = weekday(day);
  const nth = Math.ceil(d / 7);
  const last = d + 7 > daysInMonth(y, m);
  return { y, m, wd, nth, last, tod: w - day * DAY_MS, from: tr.from, to: tr.to, wall: w };
}

/**
 * VTIMEZONE lines for `tz`, valid for events from `fromYear` to `toYear`. Yearly rules become one
 * RRULE per kind (as Outlook and Apple expect); irregular changes are listed one by one.
 */
export function vtimezone(tz, fromYear, toYear) {
  const lines = ['BEGIN:VTIMEZONE', `TZID:${tz}`, `X-LIC-LOCATION:${tz}`];
  const trs = transitions(tz, fromYear - 1, toYear);
  const startMs = dayFromYmd(fromYear - 1, 1, 1) * DAY_MS;
  const comp = (kind, dtstart, from, to, name, extra = []) => {
    lines.push(`BEGIN:${kind}`, `DTSTART:${dtstart}`, ...extra, `TZOFFSETFROM:${fmtOffset(from)}`, `TZOFFSETTO:${fmtOffset(to)}`);
    if (name) lines.push(`TZNAME:${name}`);
    lines.push(`END:${kind}`);
  };
  if (!trs.length) {
    const o = offsetMinutes(startMs, tz);
    comp('STANDARD', '19700101T000000', o, o, shortName(startMs, tz));
    lines.push('END:VTIMEZONE');
    return lines;
  }
  const groups = { DAYLIGHT: [], STANDARD: [] };
  for (const tr of trs) groups[tr.to > tr.from ? 'DAYLIGHT' : 'STANDARD'].push(ruleOf(tr));
  const regular = (g) => {
    if (g.length < 2) return null;
    const a = g[0];
    const useLast = g.every((r) => r.last);
    const sameNth = g.every((r) => r.nth === a.nth);
    if (!useLast && !sameNth) return null;
    for (let i = 0; i < g.length; i++) {
      const r = g[i];
      if (r.m !== a.m || r.wd !== a.wd || r.tod !== a.tod || r.from !== a.from || r.to !== a.to) return null;
      if (i && r.y !== g[i - 1].y + 1) return null;
    }
    return useLast ? '-1' : String(a.nth);
  };
  const regD = regular(groups.DAYLIGHT);
  const regS = regular(groups.STANDARD);
  const bothRegular = regD && regS;
  if (!bothRegular || trs[0].ms > startMs + 400 * DAY_MS) {
    const o = trs[0].from;
    comp('STANDARD', '19700101T000000', o, o, shortName(trs[0].ms - DAY_MS, tz));
  }
  for (const kind of ['DAYLIGHT', 'STANDARD']) {
    const g = groups[kind];
    if (!g.length) continue;
    const reg = kind === 'DAYLIGHT' ? regD : regS;
    if (bothRegular && reg) {
      const a = g[0];
      const lastYear = g[g.length - 1].y;
      const extra = [`RRULE:FREQ=YEARLY;BYMONTH=${a.m};BYDAY=${reg}${WEEKDAYS[a.wd]}` +
        (lastYear < toYear ? `;UNTIL=${icsWall(g[g.length - 1].wall - a.from * 60000)}Z` : '')];
      comp(kind, icsWall(a.wall), a.from, a.to, shortName(a.wall - a.from * 60000 + 60000, tz), extra);
    } else {
      for (const r of g) comp(kind, icsWall(r.wall), r.from, r.to, shortName(r.wall - r.from * 60000 + 60000, tz));
    }
  }
  lines.push('END:VTIMEZONE');
  return lines;
}

/** A readable name for a zone, for «10:00 (hora de Madrid)». */
export function zoneCity(tz) {
  if (!tz) return '';
  const last = tz.split('/').pop() || tz;
  return last.replace(/_/g, ' ');
}
