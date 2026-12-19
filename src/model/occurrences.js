// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Occurrences for a visible range, in the viewer's zone. Timed events with a zone are placed by
// their instant; floating events at their wall time wherever the viewer is; all-day events on
// their dates. Overrides replace (or, when cancelled, hide) single occurrences.

import { between } from '../ics/rrule.js';
import { wallToUtc, utcToWall } from '../ics/tz.js';
import { DAY_MS, wallOf, localOfWall } from '../ics/civil.js';

const HOUR = 3600000;

function untilWallOf(v) {
  const u = v.rrule?.until;
  if (!u) return Infinity;
  if (/^\d{4}-\d{2}-\d{2}$/.test(u)) return wallOf(u) + DAY_MS - 1;
  return wallOf(u.replace(/Z$/, ''));
}

function ruleFor(v) {
  if (!v.rrule) return null;
  // A birthday on 29 February stored with a plain yearly rule still shows on 28 February.
  if (v.kind === 'birthday' && !v.rrule.bymonth && !v.rrule.bymonthday && /-02-29$/.test(v.start.slice(0, 10))) {
    return { ...v.rrule, bymonth: [2], bymonthday: [-1] };
  }
  return v.rrule;
}

function durationWall(v) {
  if (v.all_day) return v.end ? Math.max(DAY_MS, wallOf(v.end) - wallOf(v.start)) : DAY_MS;
  return v.end ? Math.max(0, wallOf(v.end) - wallOf(v.start)) : HOUR;
}

/** Starts (walls in the event's frame) of a master event in [fromWall, toWall). */
export function startsOf(v, fromWall, toWall) {
  const start = wallOf(v.start);
  if (!Number.isFinite(start)) return [];
  const ex = new Set((v.exdates || []).map((d) => wallOf(d)));
  const out = new Set();
  const rule = ruleFor(v);
  if (rule) for (const w of between(rule, start, fromWall, toWall, untilWallOf(v))) out.add(w);
  else if (start >= fromWall && start < toWall) out.add(start);
  for (const r of v.rdates || []) {
    const w = wallOf(r);
    if (w >= fromWall && w < toWall) out.add(w);
  }
  return [...out].filter((w) => !ex.has(w)).sort((a, b) => a - b);
}

/** Has this event any date at all? (A rule may produce none: «No tiene ninguna fecha».) */
export function hasAnyDate(v) {
  const start = wallOf(v.start);
  if (!Number.isFinite(start)) return false;
  const ex = new Set((v.exdates || []).map((d) => wallOf(d)));
  if ((v.rdates || []).some((r) => !ex.has(wallOf(r)))) return true;
  const rule = ruleFor(v);
  if (!rule) return !ex.has(start);
  return between(rule, start, -Infinity, Infinity, untilWallOf(v), ex.size + 1).some((w) => !ex.has(w));
}

/** Places one occurrence (values `v`, start wall `w` in its frame) in the viewer's zone. */
function place(v, w, viewTz) {
  const dur = durationWall(v);
  if (v.all_day) {
    const startDay = Math.floor(w / DAY_MS);
    return { allDay: true, startDay, endDay: startDay + Math.max(1, Math.round(dur / DAY_MS)) };
  }
  const zone = v.tz || viewTz;
  const s = wallToUtc(w, zone);
  const e = wallToUtc(w + dur, zone);
  const startMs = s.ms;
  const endMs = Math.max(e.ms, startMs);
  return {
    allDay: false, startMs, endMs, gap: s.gap,
    startWall: utcToWall(startMs, viewTz), endWall: utcToWall(endMs, viewTz),
    zoneNote: v.tz && v.tz !== 'UTC' && v.tz !== viewTz && utcToWall(startMs, v.tz) !== utcToWall(startMs, viewTz) ? v.tz : null,
    ownWall: s.gap ? utcToWall(startMs, zone) : w,
  };
}

function overlaps(p, fromDay, toDay) {
  if (p.allDay) return p.endDay > fromDay && p.startDay < toDay;
  const a = fromDay * DAY_MS, b = toDay * DAY_MS;
  if (p.endWall === p.startWall) return p.startWall >= a && p.startWall < b;
  return p.endWall > a && p.startWall < b;
}

/**
 * items: [{ colId, id, values }] (masters and overrides). Returns occurrences overlapping the
 * viewer's days [fromDay, toDay), sorted, each { key, colId, docId, masterId, v, rid, ...placement }.
 */
export function occurrences(items, fromDay, toDay, viewTz) {
  const out = [];
  const overrides = new Map();
  const masters = new Map();
  for (const it of items) {
    const v = it.values;
    if (v.recurrence_id) {
      const key = `${it.colId}\u0000${v.uid}`;
      if (!overrides.has(key)) overrides.set(key, new Map());
      overrides.get(key).set(wallOf(v.recurrence_id), it);
    } else masters.set(`${it.colId}\u0000${v.uid}`, it);
  }
  const margin = 2 * DAY_MS;
  for (const [key, it] of masters) {
    const v = it.values;
    if (v.status === 'cancelled') continue;
    const dur = durationWall(v);
    const from = fromDay * DAY_MS - margin - dur;
    const to = toDay * DAY_MS + margin;
    const ovs = overrides.get(key);
    const used = new Set();
    for (const w of startsOf(v, from, to)) {
      const ov = ovs?.get(w);
      if (ov) {
        used.add(w);
        if (ov.values.status === 'cancelled') continue;
        const ovStart = wallOf(ov.values.start);
        const p = place({ ...ov.values, all_day: v.all_day, tz: ov.values.tz ?? v.tz }, ovStart, viewTz);
        if (overlaps(p, fromDay, toDay)) out.push({ key: `${it.id}|${w}`, colId: it.colId, docId: ov.id, masterId: it.id, v: ov.values, master: v, rid: localOfWall(w, v.all_day), ...p });
        continue;
      }
      const p = place(v, w, viewTz);
      if (overlaps(p, fromDay, toDay)) {
        const repeating = !!(ruleFor(v) || (v.rdates || []).length);
        out.push({ key: `${it.id}|${w}`, colId: it.colId, docId: it.id, masterId: it.id, v, master: v, rid: repeating ? localOfWall(w, v.all_day) : null, ...p });
      }
    }
    // Overrides moved into the range from an occurrence outside it.
    if (ovs) for (const [w, ov] of ovs) {
      if (used.has(w) || ov.values.status === 'cancelled') continue;
      if ((v.exdates || []).some((d) => wallOf(d) === w)) continue;
      const p = place({ ...ov.values, all_day: v.all_day, tz: ov.values.tz ?? v.tz }, wallOf(ov.values.start), viewTz);
      if (overlaps(p, fromDay, toDay)) out.push({ key: `${it.id}|${w}`, colId: it.colId, docId: ov.id, masterId: it.id, v: ov.values, master: v, rid: localOfWall(w, v.all_day), ...p });
    }
  }
  // Overrides whose series is not here are shown as single events.
  for (const [key, ovs] of overrides) {
    if (masters.has(key)) continue;
    for (const ov of ovs.values()) {
      if (ov.values.status === 'cancelled') continue;
      const p = place(ov.values, wallOf(ov.values.start), viewTz);
      if (overlaps(p, fromDay, toDay)) out.push({ key: `${ov.id}|single`, colId: ov.colId, docId: ov.id, masterId: ov.id, v: ov.values, master: ov.values, rid: null, ...p });
    }
  }
  out.sort((a, b) => sortKey(a) - sortKey(b) || (a.v.title || '').localeCompare(b.v.title || ''));
  return out;
}

function sortKey(o) {
  return o.allDay ? o.startDay * DAY_MS - 1 : o.startWall;
}

/** Day (in the viewer's zone) of an occurrence's start. */
export function startDayOf(o) {
  return o.allDay ? o.startDay : Math.floor(o.startWall / DAY_MS);
}

/** The occurrence's start as a stored local form in its own frame (for the sheet). */
export function occurrenceLocal(o) {
  return o.allDay ? localOfWall(o.startDay * DAY_MS, true) : localOfWall(o.ownWall ?? o.startWall);
}

/** The values the sheet edits for one occurrence: its own start and end, in its own frame. */
export function valuesForOccurrence(o) {
  if (o.v.recurrence_id || !o.rid) return { ...o.v };
  const start = occurrenceLocal(o);
  const dur = o.v.end ? wallOf(o.v.end) - wallOf(o.v.start) : null;
  return { ...o.v, start, end: dur == null ? null : localOfWall(wallOf(start) + dur, o.v.all_day) };
}
