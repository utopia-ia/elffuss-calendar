// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Recurrence rules: the RFC 5545 subset of contracts/ics.md (FREQ DAILY/WEEKLY/MONTHLY/YEARLY,
// INTERVAL, COUNT, UNTIL, BYDAY with ordinals, BYMONTHDAY, BYMONTH, BYSETPOS, WKST), expanded
// on wall-clock days. DTSTART is always the first occurrence, as RFC 5545 says.

import { DAY_MS, dayFromYmd, ymdFromDay, weekday, daysInMonth, isLeap, WEEKDAYS } from './civil.js';

const FREQS = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
const UNSUPPORTED_FREQS = ['HOURLY', 'MINUTELY', 'SECONDLY'];
const UNSUPPORTED_PARTS = ['BYHOUR', 'BYMINUTE', 'BYSECOND', 'BYWEEKNO', 'BYYEARDAY'];
const BYDAY_RE = /^([+-]?[1-5]?\d?)?(MO|TU|WE|TH|FR|SA|SU)$/;

function ints(v, lo, hi) {
  const out = [];
  for (const s of v.split(',')) {
    if (!/^[+-]?\d+$/.test(s.trim())) return null;
    const n = parseInt(s, 10);
    if (n < lo || n > hi || n === 0) return null;
    out.push(n);
  }
  return out;
}

/** UNTIL value from a file → stored form ('YYYY-MM-DD', 'YYYY-MM-DDTHH:MM:SS' or with 'Z'). */
export function untilFromIcs(v) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/.exec(v.trim());
  if (!m) return null;
  if (m[4] === undefined) return `${m[1]}-${m[2]}-${m[3]}`;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7]}`;
}

/**
 * Parses an RRULE value. Returns { rule, unsupported, raw } where `unsupported` lists the parts
 * outside the subset (then `rule` is null and the caller expands it the simple way).
 */
export function parseRRule(value) {
  const raw = String(value || '').trim();
  const parts = {};
  for (const kv of raw.split(';')) {
    if (!kv) continue;
    const i = kv.indexOf('=');
    if (i < 0) continue;
    parts[kv.slice(0, i).trim().toUpperCase()] = kv.slice(i + 1).trim().toUpperCase();
  }
  const unsupported = [];
  const freq = parts.FREQ;
  if (UNSUPPORTED_FREQS.includes(freq)) unsupported.push(`FREQ=${freq}`);
  else if (!FREQS.includes(freq)) return { rule: null, unsupported: ['FREQ'], raw, parts, invalid: true };
  for (const p of UNSUPPORTED_PARTS) if (parts[p] !== undefined) unsupported.push(p);
  if (unsupported.length) return { rule: null, unsupported, raw, parts };
  const rule = { freq };
  if (parts.INTERVAL) {
    const n = parseInt(parts.INTERVAL, 10);
    if (n > 1 && n <= 999) rule.interval = n;
  }
  if (parts.COUNT) {
    const n = parseInt(parts.COUNT, 10);
    if (n >= 1) rule.count = Math.min(n, 9999);
  }
  if (parts.UNTIL && !rule.count) {
    const u = untilFromIcs(parts.UNTIL);
    if (u) rule.until = u;
  }
  if (parts.BYDAY) {
    const days = [];
    for (const s of parts.BYDAY.split(',')) {
      const m = BYDAY_RE.exec(s.trim());
      if (!m) return { rule: null, unsupported: ['BYDAY'], raw, parts, invalid: true };
      const n = m[1] ? parseInt(m[1], 10) : 0;
      if (!n || freq === 'DAILY' || freq === 'WEEKLY') days.push(m[2]);
      // Ordinals beyond ±5 (the 20th Monday of a year) are outside the stored subset.
      else if (Math.abs(n) > 5) return { rule: null, unsupported: ['BYDAY'], raw, parts };
      else days.push(`${n}${m[2]}`);
    }
    rule.byday = [...new Set(days)];
    if (rule.byday.length > 7) return { rule: null, unsupported: ['BYDAY'], raw, parts };
  }
  if (parts.BYMONTHDAY) {
    const v = ints(parts.BYMONTHDAY, -31, 31);
    if (!v) return { rule: null, unsupported: ['BYMONTHDAY'], raw, parts, invalid: true };
    rule.bymonthday = v.slice(0, 31);
  }
  if (parts.BYMONTH) {
    const v = ints(parts.BYMONTH, 1, 12);
    if (!v) return { rule: null, unsupported: ['BYMONTH'], raw, parts, invalid: true };
    rule.bymonth = v.slice(0, 12);
  }
  if (parts.BYSETPOS) {
    const v = ints(parts.BYSETPOS, -366, 366);
    if (!v) return { rule: null, unsupported: ['BYSETPOS'], raw, parts, invalid: true };
    rule.bysetpos = v.slice(0, 8);
  }
  if (parts.WKST && WEEKDAYS.includes(parts.WKST) && parts.WKST !== 'MO') rule.wkst = parts.WKST;
  return { rule, unsupported: [], raw, parts };
}

/** Rule → RRULE value. `untilIcs` turns the stored UNTIL into the file's form. */
export function formatRRule(rule, untilIcs = (u) => u.replace(/[-:]/g, '')) {
  const out = [`FREQ=${rule.freq}`];
  if (rule.interval && rule.interval > 1) out.push(`INTERVAL=${rule.interval}`);
  if (rule.count) out.push(`COUNT=${rule.count}`);
  else if (rule.until) out.push(`UNTIL=${untilIcs(rule.until)}`);
  if (rule.bymonth?.length) out.push(`BYMONTH=${rule.bymonth.join(',')}`);
  if (rule.bymonthday?.length) out.push(`BYMONTHDAY=${rule.bymonthday.join(',')}`);
  if (rule.byday?.length) out.push(`BYDAY=${rule.byday.join(',')}`);
  if (rule.bysetpos?.length) out.push(`BYSETPOS=${rule.bysetpos.join(',')}`);
  if (rule.wkst && rule.wkst !== 'MO') out.push(`WKST=${rule.wkst}`);
  return out.join(';');
}

function splitByday(byday) {
  return (byday || []).map((s) => {
    const m = /^(-?\d+)?([A-Z]{2})$/.exec(s);
    return { n: m && m[1] ? parseInt(m[1], 10) : 0, wd: WEEKDAYS.indexOf(m ? m[2] : s) };
  });
}

function matchMonthday(d, dim, list) {
  for (const md of list) if (md === d || (md < 0 && dim + md + 1 === d)) return true;
  return false;
}

/** nth weekday test inside a span of days [first, last]. */
function matchByday(day, first, last, bd) {
  const wd = weekday(day);
  for (const b of bd) {
    if (b.wd !== wd) continue;
    if (!b.n) return true;
    if (b.n > 0 && Math.floor((day - first) / 7) + 1 === b.n) return true;
    if (b.n < 0 && -(Math.floor((last - day) / 7) + 1) === b.n) return true;
  }
  return false;
}

function applySetpos(days, setpos) {
  if (!setpos?.length || !days.length) return days;
  const out = new Set();
  for (const p of setpos) {
    const i = p > 0 ? p - 1 : days.length + p;
    if (i >= 0 && i < days.length) out.add(days[i]);
  }
  return [...out].sort((a, b) => a - b);
}

/** Candidate days of one period, before DTSTART and UNTIL limits. */
function periodDays(rule, ctx, k) {
  const { freq } = rule;
  const bd = ctx.bd;
  const out = [];
  if (freq === 'DAILY') {
    const day = ctx.d0 + k;
    const { y, m, d } = ymdFromDay(day);
    if (rule.bymonth && !rule.bymonth.includes(m)) return out;
    if (rule.bymonthday && !matchMonthday(d, daysInMonth(y, m), rule.bymonthday)) return out;
    if (bd.length && !bd.some((b) => b.wd === weekday(day))) return out;
    out.push(day);
  } else if (freq === 'WEEKLY') {
    const ws = ctx.w0 + k * 7;
    const wds = bd.length ? bd.map((b) => b.wd) : [weekday(ctx.d0)];
    for (let i = 0; i < 7; i++) {
      const day = ws + i;
      if (!wds.includes(weekday(day))) continue;
      if (rule.bymonth && !rule.bymonth.includes(ymdFromDay(day).m)) continue;
      out.push(day);
    }
  } else if (freq === 'MONTHLY') {
    const mi = ctx.m0 + k;
    const y = Math.floor(mi / 12), m = (mi % 12) + 1;
    if (rule.bymonth && !rule.bymonth.includes(m)) return out;
    const dim = daysInMonth(y, m);
    const first = dayFromYmd(y, m, 1);
    if (!rule.bymonthday && !bd.length) {
      if (ctx.sd <= dim) out.push(first + ctx.sd - 1);
    } else {
      for (let d = 1; d <= dim; d++) {
        if (rule.bymonthday && !matchMonthday(d, dim, rule.bymonthday)) continue;
        if (bd.length && !matchByday(first + d - 1, first, first + dim - 1, bd)) continue;
        out.push(first + d - 1);
      }
    }
  } else {
    const y = ctx.y0 + k;
    if (!rule.bymonth && !rule.bymonthday && !bd.length) {
      if (ctx.sm !== 2 || ctx.sd !== 29 || isLeap(y)) out.push(dayFromYmd(y, ctx.sm, ctx.sd));
    } else if (rule.bymonth && !rule.bymonthday && !bd.length) {
      for (const m of [...rule.bymonth].sort((a, b) => a - b)) {
        if (ctx.sd <= daysInMonth(y, m)) out.push(dayFromYmd(y, m, ctx.sd));
      }
    } else {
      const months = rule.bymonth ? [...rule.bymonth].sort((a, b) => a - b) : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
      const yFirst = dayFromYmd(y, 1, 1), yLast = dayFromYmd(y, 12, 31);
      for (const m of months) {
        const dim = daysInMonth(y, m);
        const first = dayFromYmd(y, m, 1);
        for (let d = 1; d <= dim; d++) {
          const day = first + d - 1;
          if (rule.bymonthday && !matchMonthday(d, dim, rule.bymonthday)) continue;
          if (bd.length) {
            const ok = rule.bymonth ? matchByday(day, first, first + dim - 1, bd) : matchByday(day, yFirst, yLast, bd);
            if (!ok) continue;
          }
          out.push(day);
        }
      }
    }
  }
  return applySetpos(out, rule.bysetpos);
}

function context(rule, startWall) {
  const d0 = Math.floor(startWall / DAY_MS);
  const { y, m, d } = ymdFromDay(d0);
  const wk = WEEKDAYS.indexOf(rule.wkst || 'MO');
  const w0 = d0 - ((weekday(d0) - wk + 7) % 7);
  return { d0, tod: startWall - d0 * DAY_MS, y0: y, m0: y * 12 + (m - 1), sm: m, sd: d, w0, bd: splitByday(rule.byday) };
}

function periodsBetween(rule, ctx, day) {
  if (rule.freq === 'DAILY') return day - ctx.d0;
  if (rule.freq === 'WEEKLY') return Math.floor((day - ctx.w0) / 7);
  const { y, m } = ymdFromDay(day);
  if (rule.freq === 'MONTHLY') return y * 12 + (m - 1) - ctx.m0;
  return y - ctx.y0;
}

const MAX_PERIODS = 60000;

/**
 * Expands `rule` from `startWall`. Calls `each(wall, index)` for every occurrence in order until it
 * returns false, `toWall` is passed, COUNT or UNTIL ends it. `fromWall` lets a rule without COUNT
 * skip ahead. `untilWall` is UNTIL already turned into a wall in the event's zone (inclusive).
 */
export function expand(rule, startWall, { fromWall = -Infinity, toWall = Infinity, untilWall = Infinity, each }) {
  if (!rule) return;
  if (untilWall < startWall) return;
  const interval = rule.interval || 1;
  const ctx = context(rule, startWall);
  let index = 0;
  if (startWall >= fromWall) {
    if (startWall >= toWall) return;
    if (each(startWall, index) === false) return;
  }
  index = 1;
  if (rule.count && index >= rule.count) return;
  let k = 0;
  if (!rule.count && fromWall > startWall + 400 * DAY_MS) {
    const target = Math.floor(fromWall / DAY_MS) - 400;
    const p = periodsBetween(rule, ctx, target);
    if (p > interval) k = Math.floor(p / interval) * interval - interval;
  }
  for (let iter = 0; iter < MAX_PERIODS; iter++, k += interval) {
    const days = periodDays(rule, ctx, k);
    let periodStart;
    if (rule.freq === 'DAILY') periodStart = ctx.d0 + k;
    else if (rule.freq === 'WEEKLY') periodStart = ctx.w0 + k * 7;
    else if (rule.freq === 'MONTHLY') { const mi = ctx.m0 + k; periodStart = dayFromYmd(Math.floor(mi / 12), (mi % 12) + 1, 1); }
    else periodStart = dayFromYmd(ctx.y0 + k, 1, 1);
    if (periodStart * DAY_MS > toWall || periodStart * DAY_MS > untilWall) return;
    for (const day of days) {
      const w = day * DAY_MS + ctx.tod;
      if (w <= startWall) continue;
      if (w > untilWall) return;
      if (w >= toWall) return;
      if (w >= fromWall && each(w, index) === false) return;
      index++;
      if (rule.count && index >= rule.count) return;
    }
  }
}

/** Occurrence walls in [fromWall, toWall). */
export function between(rule, startWall, fromWall, toWall, untilWall = Infinity, limit = 5000) {
  const out = [];
  expand(rule, startWall, { fromWall, toWall, untilWall, each: (w) => { out.push(w); return out.length < limit; } });
  return out;
}

/** The first `n` occurrences (for tests and for «Este y los siguientes» with COUNT). */
export function firstN(rule, startWall, n, untilWall = Infinity) {
  const out = [];
  expand(rule, startWall, { untilWall, each: (w) => { out.push(w); return out.length < n; } });
  return out;
}

/**
 * The simple expansion for rules outside the subset: instances from `windowFrom` to `windowTo`
 * (walls), at most `max`. Handles HOURLY/MINUTELY, BYHOUR, BYMINUTE, BYSECOND, BYYEARDAY, BYWEEKNO
 * by walking the days; BYSETPOS is not applied here.
 */
export function expandSimplified(parts, startWall, windowFrom, windowTo, max = 500, untilWall = Infinity) {
  const freq = parts.FREQ;
  const interval = Math.max(1, parseInt(parts.INTERVAL || '1', 10) || 1);
  const count = parts.COUNT ? parseInt(parts.COUNT, 10) : 0;
  const list = (k, lo, hi) => (parts[k] ? parts[k].split(',').map((s) => parseInt(s, 10)).filter((n) => Number.isFinite(n) && n >= lo && n <= hi) : null);
  const bymonth = list('BYMONTH', 1, 12);
  const bymonthday = list('BYMONTHDAY', -31, 31);
  const byyearday = list('BYYEARDAY', -366, 366);
  const byweekno = list('BYWEEKNO', -53, 53);
  const byhour = list('BYHOUR', 0, 23);
  const byminute = list('BYMINUTE', 0, 59);
  const bysecond = list('BYSECOND', 0, 59);
  const bd = parts.BYDAY ? parts.BYDAY.split(',').map((s) => WEEKDAYS.indexOf(s.replace(/^[+-]?\d+/, ''))).filter((n) => n >= 0) : null;
  const d0 = Math.floor(startWall / DAY_MS);
  const s0 = Math.round((startWall - d0 * DAY_MS) / 1000);
  const h0 = Math.floor(s0 / 3600), mi0 = Math.floor((s0 % 3600) / 60), se0 = s0 % 60;
  const { y: y0, m: m0 } = ymdFromDay(d0);
  const wk = WEEKDAYS.indexOf(parts.WKST || 'MO');
  const isoWeek = (day) => {
    const { y } = ymdFromDay(day);
    const jan4 = dayFromYmd(y, 1, 4);
    const w1 = jan4 - ((weekday(jan4) - wk + 7) % 7);
    let w = Math.floor((day - w1) / 7) + 1;
    if (w < 1) {
      const pj4 = dayFromYmd(y - 1, 1, 4);
      w = Math.floor((day - (pj4 - ((weekday(pj4) - wk + 7) % 7))) / 7) + 1;
    }
    return w;
  };
  const out = [];
  let n = 0;
  const lastDay = Math.min(Math.floor(windowTo / DAY_MS), d0 + 366 * 30);
  for (let day = d0; day <= lastDay; day++) {
    const { y, m, d } = ymdFromDay(day);
    const dim = daysInMonth(y, m);
    if (bymonth && !bymonth.includes(m)) continue;
    if (bymonthday && !bymonthday.some((md) => md === d || (md < 0 && dim + md + 1 === d))) continue;
    if (byyearday) {
      const yd = day - dayFromYmd(y, 1, 1) + 1;
      const ylen = isLeap(y) ? 366 : 365;
      if (!byyearday.some((v) => v === yd || (v < 0 && ylen + v + 1 === yd))) continue;
    }
    if (byweekno && !byweekno.includes(isoWeek(day))) continue;
    if (bd && !bd.includes(weekday(day))) continue;
    if (freq === 'DAILY' && (day - d0) % interval) continue;
    if (freq === 'WEEKLY' && Math.floor((day - d0 + ((weekday(d0) - wk + 7) % 7)) / 7) % interval) continue;
    if (freq === 'MONTHLY' && ((y - y0) * 12 + (m - m0)) % interval) continue;
    if (freq === 'YEARLY' && (y - y0) % interval) continue;
    const hours = byhour || (freq === 'HOURLY' || freq === 'MINUTELY' || freq === 'SECONDLY' ? Array.from({ length: 24 }, (_, i) => i) : [h0]);
    const minutes = byminute || (freq === 'MINUTELY' || freq === 'SECONDLY' ? Array.from({ length: 60 }, (_, i) => i) : [mi0]);
    const seconds = bysecond || [se0];
    for (const hh of hours) for (const mm of minutes) for (const ss of seconds) {
      const w = day * DAY_MS + (hh * 3600 + mm * 60 + ss) * 1000;
      if (w < startWall) continue;
      if (freq === 'HOURLY' && Math.floor((w - startWall) / 3600000) % interval) continue;
      if (freq === 'MINUTELY' && Math.floor((w - startWall) / 60000) % interval) continue;
      if (w > untilWall) return out;
      n++;
      if (count && n > count) return out;
      if (w >= windowFrom && w < windowTo) {
        out.push(w);
        if (out.length >= max) return out;
      }
    }
  }
  return out;
}
