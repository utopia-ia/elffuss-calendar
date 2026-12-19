// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// iCalendar export (contracts/ics.md §Export): RFC 5545, CRLF, folded at 75 octets, one VTIMEZONE
// per zone used (from Intl), UIDs kept, the `x` bag written back as it came.

import { escapeText, foldLine } from './lines.js';
import { formatRRule } from './rrule.js';
import { vtimezone, wallToUtc } from './tz.js';
import { parseLocal, wallOf, partsFromWall, pad2, pad4, DAY_MS, ymdFromDay } from './civil.js';

export const PRODID = '-//UtopiaIA//Elffuss Calendar//EN';

const dateIcs = (s) => s.slice(0, 10).replace(/-/g, '');

function dtIcs(s) {
  const p = parseLocal(s);
  return `${pad4(p.y)}${pad2(p.m)}${pad2(p.d)}T${pad2(p.hh)}${pad2(p.mm)}${pad2(p.ss)}`;
}

function utcIcs(ms) {
  const p = partsFromWall(ms);
  return `${pad4(p.y)}${pad2(p.m)}${pad2(p.d)}T${pad2(p.hh)}${pad2(p.mm)}${pad2(p.ss)}Z`;
}

function timeProp(name, local, v) {
  if (v.all_day || /^\d{4}-\d{2}-\d{2}$/.test(local)) return `${name};VALUE=DATE:${dateIcs(local)}`;
  if (v.tz === 'UTC') return `${name}:${dtIcs(local)}Z`;
  if (v.tz) return `${name};TZID=${v.tz}:${dtIcs(local)}`;
  return `${name}:${dtIcs(local)}`;
}

function untilIcs(v) {
  return (u) => {
    if (v.all_day) return dateIcs(u);
    const isDate = /^\d{4}-\d{2}-\d{2}$/.test(u);
    const wall = isDate ? wallOf(u) + DAY_MS - 1000 : wallOf(u.replace(/Z$/, ''));
    if (u.endsWith('Z') || v.tz === 'UTC') return utcIcs(wall);
    if (v.tz) return utcIcs(wallToUtc(wall, v.tz).ms);
    return dtIcs(isDate ? `${u}T23:59:59` : u);
  };
}

function decimalE7(n) {
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  const frac = String(a % 10000000).padStart(7, '0').replace(/0+$/, '') || '0';
  return `${sign}${Math.floor(a / 10000000)}.${frac}`;
}

function minutesBefore(alarm, v) {
  if (alarm.m != null) return alarm.m;
  const p = parseLocal(v.start);
  const startMin = v.all_day ? 0 : p.hh * 60 + p.mm;
  const [h, m] = String(alarm.t || '09:00').split(':').map(Number);
  return (alarm.d || 0) * 1440 + startMin - (h * 60 + m);
}

function trigger(min) {
  if (min === 0) return 'TRIGGER:PT0S';
  const neg = min > 0; // before the start; a negative value rings after it
  let a = Math.abs(min);
  const d = Math.floor(a / 1440); a -= d * 1440;
  const h = Math.floor(a / 60); const m = a - h * 60;
  let s = 'P';
  if (d) s += `${d}D`;
  if (h || m) s += 'T' + (h ? `${h}H` : '') + (m ? `${m}M` : '');
  return `TRIGGER:${neg ? '-' : ''}${s}`;
}

function eventLines(ev, master, nowStamp) {
  const v = ev.values;
  const x = ev.x || null;
  const L = ['BEGIN:VEVENT', `UID:${v.uid}`, `DTSTAMP:${nowStamp}`];
  L.push(timeProp('DTSTART', v.start, v));
  if (v.end) L.push(timeProp('DTEND', v.end, v));
  if (v.recurrence_id) L.push(timeProp('RECURRENCE-ID', v.recurrence_id, master ? master.values : v));
  if (!v.recurrence_id) {
    if (x?.rule) L.push(`RRULE:${x.rule}`);
    else if (v.rrule) L.push(`RRULE:${formatRRule(v.rrule, untilIcs(v))}`);
    if (v.exdates?.length) L.push(...v.exdates.map((d) => timeProp('EXDATE', d, v)));
    if (!x?.rule && v.rdates?.length) L.push(...v.rdates.map((d) => timeProp('RDATE', d, v)));
  }
  L.push(`SUMMARY:${escapeText(v.title || '')}`);
  if (v.notes) L.push(`DESCRIPTION:${escapeText(v.notes)}`);
  const loc = v.location?.text || v.location?.place?.name;
  if (loc) L.push(`LOCATION:${escapeText(loc)}`);
  const place = v.location?.place;
  if (place) {
    L.push(`GEO:${decimalE7(place.lat_e7)};${decimalE7(place.lon_e7)}`);
    if (place.name && place.name !== loc) L.push(`X-ELFFUSS-PLACE-NAME:${escapeText(place.name)}`);
    if (place.note) L.push(`X-ELFFUSS-PLACE-NOTE:${escapeText(place.note)}`);
  }
  L.push(`STATUS:${(v.status || 'confirmed').toUpperCase()}`);
  L.push(`SEQUENCE:${v.seq || 0}`);
  const lm = ev.modified ? utcIcs(ev.modified) : null;
  const lastMod = [x?.lm, lm].filter(Boolean).sort().pop();
  if (lastMod) L.push(`LAST-MODIFIED:${lastMod}`);
  if (v.kind === 'birthday') {
    L.push('CATEGORIES:BIRTHDAY', 'X-ELFFUSS-KIND:BIRTHDAY');
    if (!v.birth_year) L.push('X-ELFFUSS-NO-YEAR:TRUE');
  } else if (v.kind === 'appointment') {
    L.push('X-ELFFUSS-KIND:APPOINTMENT');
  }
  if (v.with) L.push(`X-ELFFUSS-WITH:${escapeText(v.with)}`);
  if (x?.lines) L.push(...x.lines);
  for (const a of ev.alarms || []) {
    const min = minutesBefore(a, v);
    if (min < 0 && !v.all_day) continue;
    L.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(v.title || 'Recordatorio')}`, trigger(min), 'END:VALARM');
  }
  L.push('END:VEVENT');
  return L;
}

/**
 * events: [{ values, x, alarms, modified? }] (overrides included). Returns the file text.
 * `method` is set to PUBLISH for a single event so phones open it in their own calendar.
 */
export function writeICS({ name, events, now = Date.now(), method = null }) {
  const nowStamp = utcIcs(now);
  const thisYear = ymdFromDay(Math.floor(now / DAY_MS)).y;
  const zones = new Map();
  for (const ev of events) {
    const v = ev.values;
    if (v.all_day || !v.tz || v.tz === 'UTC') continue;
    const y0 = parseLocal(v.start)?.y ?? thisYear;
    let y1 = parseLocal(v.end || v.start)?.y ?? y0;
    if (v.rrule) y1 = v.rrule.until ? Math.max(y1, parseLocal(v.rrule.until.replace('Z', ''))?.y ?? y1) : Math.max(y1, thisYear + 2);
    const z = zones.get(v.tz);
    zones.set(v.tz, z ? [Math.min(z[0], y0), Math.max(z[1], y1)] : [y0, y1]);
  }
  const masters = new Map(events.filter((e) => !e.values.recurrence_id).map((e) => [e.values.uid, e]));
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:${PRODID}`, 'CALSCALE:GREGORIAN'];
  if (method) L.push(`METHOD:${method}`);
  if (name) L.push(`X-WR-CALNAME:${escapeText(name)}`);
  for (const [tz, [a, b]] of zones) L.push(...vtimezone(tz, a, b));
  for (const ev of events) L.push(...eventLines(ev, masters.get(ev.values.uid), nowStamp));
  L.push('END:VCALENDAR');
  return L.map(foldLine).join('\r\n') + '\r\n';
}

/** A file name every file system accepts. */
export function safeFileName(name, fallback = 'calendario') {
  let s = String(name || '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '-').replace(/\s+/g, ' ').trim();
  s = s.replace(/^[.\s]+|[.\s]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = `${s}-`;
  if (!s) s = fallback;
  return [...s].slice(0, 80).join('');
}
