// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Tolerant iCalendar import (contracts/ics.md §Import). Pure: no DOM, no store. Never throws on
// content; everything dropped is counted for the summary sheet.

import { decodeText, unfold, parseLine, unescapeText, splitText, cleanShown, clip, looksLikeEmail, emailsIn } from './lines.js';
import { parseRRule, expandSimplified, between as rruleBetween } from './rrule.js';
import { resolveTzid, wallToUtc, utcToWall, offsetMinutes, isValidZone, deviceZone } from './tz.js';
import { DAY_MS, wallFromParts, localOfWall, parseLocal, wallOf, fmtDate, ymdFromDay, dayFromYmd } from './civil.js';

export const LIMITS = Object.freeze({ fileBytes: 20 * 1024 * 1024, eventsPerImport: 50000, docsPerCalendar: 20000, title: 200, notes: 8000, text: 200, xBytes: 32 * 1024, rdates: 500 });

const TAKEN = new Set(['UID', 'SUMMARY', 'DESCRIPTION', 'LOCATION', 'GEO', 'DTSTART', 'DTEND', 'DURATION', 'RRULE', 'EXDATE', 'RDATE',
  'RECURRENCE-ID', 'STATUS', 'SEQUENCE', 'LAST-MODIFIED', 'CATEGORIES', 'ORGANIZER', 'ATTENDEE', 'DTSTAMP',
  'X-ELFFUSS-KIND', 'X-ELFFUSS-WITH', 'X-ELFFUSS-NO-YEAR', 'X-ELFFUSS-PLACE-NAME', 'X-ELFFUSS-PLACE-NOTE']);

function tree(lines) {
  const root = { name: 'ROOT', props: [], comps: [] };
  const stack = [root];
  for (const raw of lines) {
    const p = parseLine(raw);
    if (p.name === 'BEGIN') {
      const c = { name: p.value.trim().toUpperCase(), props: [], comps: [] };
      stack[stack.length - 1].comps.push(c);
      stack.push(c);
    } else if (p.name === 'END') {
      const nm = p.value.trim().toUpperCase();
      let i = stack.length - 1;
      while (i > 0 && stack[i].name !== nm) i--;
      if (i > 0) stack.length = i;
    } else if (p.name) {
      stack[stack.length - 1].props.push(p);
    }
  }
  return root;
}

function rawLines(c) {
  return [`BEGIN:${c.name}`, ...c.props.map((p) => p.raw), ...c.comps.flatMap(rawLines), `END:${c.name}`];
}

const prop = (c, name) => c.props.find((p) => p.name === name);
const props = (c, name) => c.props.filter((p) => p.name === name);

const DT_RE = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/;

function parseStamp(v) {
  const m = DT_RE.exec(String(v).trim());
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  if (m[4] === undefined) return { date: true, y, m: mo, d, hh: 0, mm: 0, ss: 0, utc: false };
  return { date: false, y, m: mo, d, hh: Math.min(23, +m[4]), mm: Math.min(59, +m[5]), ss: m[6] ? Math.min(59, +m[6]) : 0, utc: !!m[7] };
}

// ---------- Custom VTIMEZONE (a TZID that is neither IANA nor Windows) ----------

function parseOffset(s) {
  const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(String(s || '').trim());
  if (!m) return null;
  return (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]);
}

function vtzModel(comp) {
  const obs = [];
  for (const c of comp.comps) {
    if (c.name !== 'STANDARD' && c.name !== 'DAYLIGHT') continue;
    const st = prop(c, 'DTSTART') && parseStamp(prop(c, 'DTSTART').value);
    const from = parseOffset(prop(c, 'TZOFFSETFROM')?.value);
    const to = parseOffset(prop(c, 'TZOFFSETTO')?.value);
    if (!st || from == null || to == null) continue;
    const rr = prop(c, 'RRULE') ? parseRRule(prop(c, 'RRULE').value).rule : null;
    const rdates = props(c, 'RDATE').flatMap((p) => p.value.split(',')).map(parseStamp).filter(Boolean).map(wallFromParts);
    obs.push({ start: wallFromParts(st), from, to, rule: rr, rdates });
  }
  return obs;
}

function vtzOffsetAt(obs, utcMs) {
  let best = null;
  let earliest = null;
  const toWall = utcMs + 15 * 3600000 + DAY_MS * 366;
  for (const o of obs) {
    const onsets = [o.start, ...o.rdates];
    if (o.rule) {
      const rule = { ...o.rule };
      let untilWall = Infinity;
      if (rule.until) untilWall = rule.until.endsWith('Z') ? wallOf(rule.until.slice(0, -1)) + o.from * 60000 : wallOf(rule.until);
      for (const w of rruleBetween(rule, o.start, o.start, toWall, untilWall, 400)) onsets.push(w);
    }
    for (const w of onsets) {
      const u = w - o.from * 60000;
      if (!earliest || u < earliest.u) earliest = { u, off: o.from };
      if (u <= utcMs && (!best || u > best.u)) best = { u, off: o.to };
    }
  }
  if (best) return best.off;
  return earliest ? earliest.off : 0;
}

function vtzWallToUtc(obs, wall) {
  let t = wall - vtzOffsetAt(obs, wall) * 60000;
  for (let i = 0; i < 3; i++) t = wall - vtzOffsetAt(obs, t) * 60000;
  return t;
}

let zoneList = null;
function allZones() {
  if (!zoneList) {
    try { zoneList = Intl.supportedValuesOf('timeZone'); } catch { zoneList = []; }
  }
  return zoneList;
}

/** The IANA zone whose offsets match a custom VTIMEZONE through the year (device zone first). */
function nearestZone(obs, year, devTz) {
  const samples = [1, 4, 7, 10].map((m) => dayFromYmd(year, m, 15) * DAY_MS + 12 * 3600000);
  const want = samples.map((s) => vtzOffsetAt(obs, s));
  const fits = (tz) => isValidZone(tz) && samples.every((s, i) => offsetMinutes(s, tz) === want[i]);
  if (devTz && fits(devTz)) return devTz;
  for (const tz of allZones()) if (fits(tz)) return tz;
  const o = want[0];
  if (want.every((w) => w === o) && o % 60 === 0 && Math.abs(o) <= 14 * 60) {
    if (o === 0) return 'UTC';
    const h = -o / 60;
    return `Etc/GMT${h > 0 ? '+' : ''}${h}`;
  }
  return 'UTC';
}

// ---------- Times ----------

/**
 * A DTSTART/DTEND/EXDATE value → { date, wall, tz, instant } where `tz` is an IANA name, 'UTC',
 * null (floating) or the approximate zone of a custom VTIMEZONE.
 */
function readTime(p, ctx, valueOverride) {
  const raw = valueOverride ?? p.value;
  const st = parseStamp(raw);
  if (!st) return null;
  const isDate = st.date || (p.params.VALUE || '').toUpperCase() === 'DATE';
  const wall = wallFromParts(st);
  if (isDate) return { date: true, wall: Math.floor(wall / DAY_MS) * DAY_MS, tz: null };
  if (st.utc) return { date: false, wall, tz: 'UTC', instant: wall };
  const tzid = p.params.TZID;
  if (!tzid) return { date: false, wall, tz: null };
  const iana = resolveTzid(tzid);
  if (iana) return { date: false, wall, tz: iana, instant: wallToUtc(wall, iana).ms };
  const obs = ctx.vtz.get(tzid);
  if (obs && obs.length) {
    const instant = vtzWallToUtc(obs, wall);
    let zone = ctx.approx.get(tzid);
    if (!zone) {
      zone = nearestZone(obs, st.y, ctx.deviceTz);
      ctx.approx.set(tzid, zone);
    }
    return { date: false, wall: utcToWall(instant, zone), tz: zone, instant, approx: tzid };
  }
  ctx.stats.unknownZones++;
  return { date: false, wall, tz: null };
}

/** Puts a time into the event's frame (its zone, or floating, or dates). */
function inFrame(t, frame) {
  if (frame.date) return Math.floor((t.instant != null && !t.date ? utcToWall(t.instant, frame.viewTz) : t.wall) / DAY_MS) * DAY_MS;
  if (t.date) return t.wall;
  if (frame.tz === null) return t.instant != null ? utcToWall(t.instant, frame.viewTz) : t.wall;
  if (t.instant != null) return utcToWall(t.instant, frame.tz);
  return t.wall;
}

function durationSeconds(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v).trim());
  if (!m) return null;
  const s = (+(m[2] || 0)) * 604800 + (+(m[3] || 0)) * 86400 + (+(m[4] || 0)) * 3600 + (+(m[5] || 0)) * 60 + (+(m[6] || 0));
  return m[1] === '-' ? -s : s;
}

function e7(s) {
  const v = Number(s);
  if (!Number.isFinite(v)) return null;
  return Math.sign(v) * Math.round(Math.abs(v) * 1e7);
}

function placeFromGeo(lat, lon, name) {
  const la = e7(lat), lo = e7(lon);
  if (la == null || lo == null || Math.abs(la) > 900000000 || Math.abs(lo) > 1800000000) return null;
  const place = { lat_e7: la, lon_e7: lo === 1800000000 ? -1800000000 : lo };
  if (name) {
    const [n] = clip(cleanShown(name), 80);
    if (n) place.name = n;
  }
  return place;
}

function alarmsOf(comp, ev, frame, ctx) {
  const out = [];
  for (const c of comp.comps) {
    if (c.name !== 'VALARM') continue;
    const action = (prop(c, 'ACTION')?.value || '').trim().toUpperCase();
    if (action !== 'DISPLAY' && action !== 'AUDIO') { ctx.keepComps.push(c); continue; }
    const tr = prop(c, 'TRIGGER');
    if (!tr) continue;
    let before = null;
    if ((tr.params.VALUE || '').toUpperCase() === 'DATE-TIME') {
      const st = parseStamp(tr.value);
      if (st && ev.startInstant != null) {
        const abs = st.utc ? wallFromParts(st) : wallToUtc(wallFromParts(st), frame.tz || frame.viewTz).ms;
        before = Math.round((ev.startInstant - abs) / 60000);
      }
    } else {
      const s = durationSeconds(tr.value);
      if (s != null) {
        let rel = s;
        if ((tr.params.RELATED || '').toUpperCase() === 'END') rel += ev.durationSec;
        before = Math.round(-rel / 60);
      }
    }
    // An all-day event may ring on its own day (a trigger after its midnight start).
    if (before == null || before > 40320 || before < (frame.date ? -1439 : 0)) continue;
    if (frame.date) {
      const d = Math.max(0, Math.ceil(before / 1440));
      const tmin = d * 1440 - before;
      out.push({ d, t: `${String(Math.floor(tmin / 60)).padStart(2, '0')}:${String(tmin % 60).padStart(2, '0')}` });
    } else {
      out.push({ m: before });
    }
  }
  const seen = new Set();
  return out.filter((a) => { const k = JSON.stringify(a); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3);
}

function xLinesFor(c, ctx) {
  const lines = [];
  for (const p of c.props) {
    if (TAKEN.has(p.name)) continue;
    lines.push(p.raw);
  }
  return lines;
}

function stripEmailsFromComp(c, ctx) {
  // Unknown sub-components keep their lines, except any line that carries an e-mail address.
  const out = [];
  for (const line of rawLines(c)) {
    const found = emailsIn(line);
    if (found.length) { for (const e of found) ctx.emails.add(e); continue; }
    out.push(line);
  }
  return out;
}

function eventFrom(c, ctx) {
  const stats = ctx.stats;
  const dtp = prop(c, 'DTSTART');
  if (!dtp) { stats.invalid++; return null; }
  const st = readTime(dtp, ctx);
  if (!st) { stats.invalid++; return null; }
  const frame = { date: st.date, tz: st.date ? null : st.tz, viewTz: ctx.deviceTz };
  const startWall = st.wall;
  const ev = { x: { lines: [] }, alarms: [] };
  const v = {
    uid: '', kind: 'event', title: '', all_day: st.date, start: localOfWall(startWall, st.date), end: null,
    tz: frame.tz, rrule: null, exdates: [], rdates: [], status: 'confirmed', location: null, with: null, notes: null,
    person: null, birth_year: null, seq: 0, by: null,
  };
  if (st.approx) { ev.x.tzid = st.approx; stats.approxZones++; }

  // End.
  const endp = prop(c, 'DTEND');
  const durp = prop(c, 'DURATION');
  let endWall = null;
  if (endp) {
    const et = readTime(endp, ctx);
    if (et) endWall = inFrame(et, frame);
  } else if (durp) {
    const s = durationSeconds(durp.value);
    if (s != null) endWall = startWall + s * 1000;
  }
  if (endWall != null) {
    if (st.date) endWall = Math.floor(endWall / DAY_MS) * DAY_MS;
    if (endWall < startWall) { endWall = startWall; stats.endsFixed++; }
    if (st.date && endWall === startWall + DAY_MS) endWall = null;
    else if (!st.date && endWall === startWall + 3600000) endWall = null;
    else if (st.date && endWall === startWall) endWall = null;
    if (endWall != null) v.end = localOfWall(endWall, st.date);
  }
  ev.startInstant = st.date ? null : (st.instant ?? wallToUtc(startWall, ctx.deviceTz).ms);
  ev.durationSec = ((endWall ?? (startWall + (st.date ? DAY_MS : 3600000))) - startWall) / 1000;

  // UID.
  const uidp = prop(c, 'UID');
  v.uid = uidp ? cleanShown(uidp.value).slice(0, 255) : '';

  // Texts.
  const shorten = (s, max, multiline = false, joiner = ' ') => {
    let u = unescapeText(s);
    if (!multiline) u = u.replace(/\s*\n\s*/g, joiner);
    const [t, cut] = clip(cleanShown(u, multiline), max);
    if (cut) stats.shortened++;
    return t;
  };
  if (prop(c, 'SUMMARY')) v.title = shorten(prop(c, 'SUMMARY').value, LIMITS.title);
  if (prop(c, 'DESCRIPTION')) v.notes = shorten(prop(c, 'DESCRIPTION').value, LIMITS.notes, true) || null;
  const loc = prop(c, 'LOCATION') ? shorten(prop(c, 'LOCATION').value, LIMITS.text, false, ', ') : '';
  let place = null;
  const geo = prop(c, 'GEO');
  const asl = prop(c, 'X-APPLE-STRUCTURED-LOCATION');
  const ownName = prop(c, 'X-ELFFUSS-PLACE-NAME') ? cleanShown(unescapeText(prop(c, 'X-ELFFUSS-PLACE-NAME').value)) : '';
  const placeName = ownName || asl?.params['X-TITLE'] || loc;
  if (geo) {
    const [la, lo] = geo.value.split(/[;,]/);
    place = placeFromGeo(la, lo, placeName);
  } else {
    const m = asl && /^geo:([-\d.]+),([-\d.]+)/i.exec(asl.value.trim());
    if (m) place = placeFromGeo(m[1], m[2], placeName);
  }
  const noteP = prop(c, 'X-ELFFUSS-PLACE-NOTE');
  if (place && noteP) {
    const [n] = clip(cleanShown(unescapeText(noteP.value), true), 1000);
    if (n) place.note = n;
  }
  if (loc || place) v.location = { ...(loc ? { text: loc } : {}), ...(place ? { place } : {}) };

  // People: names stay, addresses go.
  const names = [];
  for (const p of [...props(c, 'ORGANIZER'), ...props(c, 'ATTENDEE')]) {
    for (const e of emailsIn(p.value)) ctx.emails.add(e);
    const cn = p.params.CN ? cleanShown(p.params.CN) : '';
    if (cn && looksLikeEmail(cn)) { for (const e of emailsIn(cn)) ctx.emails.add(e); continue; }
    if (cn && !names.includes(cn)) names.push(cn);
  }
  const withp = prop(c, 'X-ELFFUSS-WITH');
  if (withp) {
    const w = cleanShown(unescapeText(withp.value));
    if (w && !looksLikeEmail(w)) names.unshift(w);
  }
  if (names.length) v.with = clip(names.join(', '), LIMITS.text)[0];

  // Kind.
  const kindp = (prop(c, 'X-ELFFUSS-KIND')?.value || '').trim().toUpperCase();
  const cats = props(c, 'CATEGORIES').flatMap((p) => splitText(p.value));
  const isBirthday = kindp === 'BIRTHDAY' || cats.some((x) => x.toUpperCase() === 'BIRTHDAY');
  if (isBirthday) {
    v.kind = 'birthday';
    const noYear = !!prop(c, 'X-ELFFUSS-NO-YEAR') || (dtp.params['X-APPLE-OMIT-YEAR'] != null);
    const y = parseLocal(v.start).y;
    if (!noYear && y >= 1900 && y <= ctx.thisYear && y !== 1604) v.birth_year = y;
    const others = cats.filter((x) => x.toUpperCase() !== 'BIRTHDAY');
    if (others.length) ev.x.lines.push(`CATEGORIES:${others.map((o) => o.replace(/[\\;,]/g, (m) => `\\${m}`)).join(',')}`);
  } else {
    if (kindp === 'APPOINTMENT') v.kind = 'appointment';
    for (const p of props(c, 'CATEGORIES')) ev.x.lines.push(p.raw);
  }

  // Status, sequence, last change.
  const status = (prop(c, 'STATUS')?.value || '').trim().toUpperCase();
  if (status === 'TENTATIVE') v.status = 'tentative';
  else if (status === 'CANCELLED') v.status = 'cancelled';
  const seq = parseInt(prop(c, 'SEQUENCE')?.value || '0', 10);
  v.seq = Number.isFinite(seq) ? Math.max(0, Math.min(2 ** 31 - 1, seq)) : 0;
  const lm = prop(c, 'LAST-MODIFIED');
  if (lm && parseStamp(lm.value)) ev.x.lm = lm.value.trim();

  // Repetition.
  const rrules = props(c, 'RRULE');
  if (rrules.length) {
    const r = parseRRule(rrules[0].value);
    for (const extra of rrules.slice(1)) ev.x.lines.push(extra.raw);
    if (r.rule) {
      if (r.rule.until) {
        // Keep UNTIL in the event's frame: dates for all-day, local wall for timed.
        const u = parseStamp(r.raw.match(/UNTIL=([^;]+)/i)?.[1] || '');
        if (u) {
          if (st.date || u.date) r.rule.until = fmtDate(u.y, u.m, u.d);
          else {
            const uw = wallFromParts(u);
            const local = u.utc ? (frame.tz ? utcToWall(uw, frame.tz) : utcToWall(uw, ctx.deviceTz)) : uw;
            r.rule.until = localOfWall(local).length === 16 ? `${localOfWall(local)}:00` : localOfWall(local);
          }
        }
      }
      v.rrule = r.rule;
    } else if (!r.invalid) {
      // Outside the subset: expand two years from today and keep the rule for export.
      const from = ctx.todayWall;
      const to = from + 731 * DAY_MS;
      let untilWall = Infinity;
      const u = r.parts.UNTIL && parseStamp(r.parts.UNTIL);
      if (u) untilWall = u.date ? wallFromParts(u) + DAY_MS - 1 : (u.utc && frame.tz ? utcToWall(wallFromParts(u), frame.tz) : wallFromParts(u));
      const walls = expandSimplified(r.parts, startWall, from, to, LIMITS.rdates, untilWall);
      v.rdates = walls.filter((w) => w !== startWall).map((w) => localOfWall(w, st.date));
      ev.x.rule = rrules[0].value.trim();
      stats.simplified++;
    } else {
      stats.badRules++;
      ev.x.lines.push(rrules[0].raw);
    }
  }
  const listTimes = (name) => {
    const out = [];
    for (const p of props(c, name)) {
      for (const part of p.value.split(',')) {
        const t = readTime(p, ctx, part);
        if (t) out.push(localOfWall(inFrame(t, frame), st.date));
      }
    }
    return out;
  };
  v.exdates = [...new Set(listTimes('EXDATE'))].slice(0, LIMITS.rdates);
  if (!ev.x.rule) v.rdates = [...new Set([...v.rdates, ...listTimes('RDATE')])].slice(0, LIMITS.rdates);
  const ridp = prop(c, 'RECURRENCE-ID');
  if (ridp) {
    const t = readTime(ridp, ctx);
    if (t) ev.rid = t;
  }

  // Alarms become this person's reminders; other alarms and unknown parts stay in `x`.
  ctx.keepComps = [];
  ev.alarms = alarmsOf(c, ev, frame, ctx);
  for (const sub of c.comps) if (sub.name !== 'VALARM') ctx.keepComps.push(sub);
  ev.x.lines.push(...xLinesFor(c, ctx));
  for (const sub of ctx.keepComps) {
    const action = (prop(sub, 'ACTION')?.value || '').trim().toUpperCase();
    if (sub.name === 'VALARM' && action === 'EMAIL') {
      for (const p of sub.props) for (const e of emailsIn(p.value)) ctx.emails.add(e);
      continue;
    }
    ev.x.lines.push(...stripEmailsFromComp(sub, ctx));
  }
  // Never keep an address in `x`, whatever property it came in.
  ev.x.lines = ev.x.lines.filter((line) => {
    const p = parseLine(line);
    if ((p.name === 'ORGANIZER' || p.name === 'ATTENDEE' || p.name.startsWith('X-') ) && emailsIn(p.raw).length && /mailto:/i.test(p.raw)) {
      for (const e of emailsIn(p.raw)) ctx.emails.add(e);
      return false;
    }
    return true;
  });
  let xs = JSON.stringify(ev.x).length;
  while (xs > LIMITS.xBytes && ev.x.lines.length) { ev.x.lines.pop(); stats.xTrimmed++; xs = JSON.stringify(ev.x).length; }
  if (!ev.x.lines.length && !ev.x.lm && !ev.x.rule && !ev.x.tzid) ev.x = null;
  else if (!ev.x.lines.length) delete ev.x.lines;
  ev.values = v;
  ev.frame = frame;
  return ev;
}

/**
 * Parses one .ics. Returns { name, events, stats } where each event is
 * { values, x, alarms, rid? } and `values` follows data-model.md.
 */
export function parseICS(input, { now = Date.now(), deviceTz = deviceZone() } = {}) {
  const text = decodeText(input);
  const lines = unfold(text);
  const root = tree(lines);
  const stats = {
    events: 0, repeating: 0, birthdays: 0, minYear: null, maxYear: null, tasks: 0, journals: 0, freebusy: 0,
    emails: 0, simplified: 0, endsFixed: 0, shortened: 0, invalid: 0, unknownZones: 0, approxZones: 0, badRules: 0,
    xTrimmed: 0, overrides: 0, orphans: 0, duplicates: 0,
  };
  const todayWall = Math.floor(utcToWall(now, deviceTz) / DAY_MS) * DAY_MS;
  const ctx = { stats, vtz: new Map(), approx: new Map(), deviceTz, emails: new Set(), todayWall, thisYear: ymdFromDay(Math.floor(todayWall / DAY_MS)).y, keepComps: [] };
  const cals = root.comps.filter((c) => c.name === 'VCALENDAR');
  const scope = cals.length ? cals : [root];
  let name = null;
  const raw = [];
  for (const cal of scope) {
    const n = prop(cal, 'X-WR-CALNAME');
    if (n && !name) name = cleanShown(unescapeText(n.value)).slice(0, 120) || null;
    for (const c of cal.comps) if (c.name === 'VTIMEZONE') {
      const id = prop(c, 'TZID')?.value;
      if (id) ctx.vtz.set(id.trim(), vtzModel(c));
    }
    for (const c of cal.comps) {
      if (c.name === 'VEVENT') raw.push(c);
      else if (c.name === 'VTODO') stats.tasks++;
      else if (c.name === 'VJOURNAL') stats.journals++;
      else if (c.name === 'VFREEBUSY') stats.freebusy++;
    }
  }
  if (raw.length > LIMITS.eventsPerImport) {
    return { name, events: [], stats: { ...stats, events: raw.length, tooMany: true } };
  }
  const parsed = [];
  for (const c of raw) {
    const ev = eventFrom(c, ctx);
    if (ev) parsed.push(ev);
  }
  // Events without UID get a stable one from their content, so a second import matches.
  for (const ev of parsed) {
    if (!ev.values.uid) ev.values.uid = `gen-${hashText(`${ev.values.start}|${ev.values.end}|${ev.values.title}|${JSON.stringify(ev.values.rrule)}`)}@elffuss`;
  }
  // Masters and overrides.
  const masters = new Map();
  for (const ev of parsed) if (!ev.rid) {
    const prev = masters.get(ev.values.uid);
    if (prev) {
      stats.duplicates++;
      if (newer(ev, prev)) masters.set(ev.values.uid, ev);
    } else masters.set(ev.values.uid, ev);
  }
  const events = [...masters.values()];
  const overrides = new Map();
  for (const ev of parsed) {
    if (!ev.rid) continue;
    const m = masters.get(ev.values.uid);
    if (!m) {
      // An override whose series is not in the file: kept as a single event.
      stats.orphans++;
      ev.values.uid = `${ev.values.uid}-${localOfWall(ev.rid.wall, ev.rid.date).replace(/[^0-9T]/g, '')}`;
      events.push(ev);
      continue;
    }
    ev.values.recurrence_id = localOfWall(inFrame(ev.rid, m.frame), m.frame.date);
    const key = `${ev.values.uid}\u0000${ev.values.recurrence_id}`;
    const prev = overrides.get(key);
    if (prev && !newer(ev, prev)) { stats.duplicates++; continue; }
    if (prev) stats.duplicates++;
    overrides.set(key, ev);
  }
  for (const ev of overrides.values()) { events.push(ev); stats.overrides++; }
  stats.emails = ctx.emails.size;
  for (const ev of events) {
    delete ev.frame; delete ev.startInstant; delete ev.durationSec; delete ev.rid;
    ev.x = ev.x || null;
    if (ev.values.recurrence_id) continue;
    stats.events++;
    if (ev.values.rrule || ev.values.rdates.length || ev.x?.rule) stats.repeating++;
    if (ev.values.kind === 'birthday') stats.birthdays++;
    const y = parseLocal(ev.values.start)?.y;
    if (y) {
      stats.minYear = stats.minYear == null ? y : Math.min(stats.minYear, y);
      stats.maxYear = stats.maxYear == null ? y : Math.max(stats.maxYear, y);
    }
    const uy = ev.values.rrule?.until ? parseLocal(ev.values.rrule.until.replace('Z', ''))?.y : null;
    if (uy) stats.maxYear = Math.max(stats.maxYear ?? uy, uy);
  }
  return { name, events, stats };
}

function newer(a, b) {
  if (a.values.seq !== b.values.seq) return a.values.seq > b.values.seq;
  return (a.x?.lm || '') > (b.x?.lm || '');
}

/** Small stable text hash (FNV-1a, 64-bit as two halves) for generated UIDs. */
export function hashText(s) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/** An X-WR-CALNAME or file name that looks like an e-mail address is not used (RT-17). */
export function safeCalendarName(name, fallback) {
  const n = cleanShown(name || '');
  if (!n || looksLikeEmail(n) || emailsIn(n).length) return fallback;
  return clip(n, 60)[0];
}
