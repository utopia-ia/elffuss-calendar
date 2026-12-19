// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Import and export between files and the store: reading .ics, .zip and .vcf, the numbers the
// import sheet shows, writing the chosen calendar in one operation, and exporting.

import { parseICS, LIMITS, hashText, safeCalendarName } from '../ics/parse.js';
import { parseVCF } from '../ics/vcard.js';
import { readZip, writeZip, isZip } from '../ics/zip.js';
import { writeICS, safeFileName } from '../ics/write.js';
import { decodeText } from '../ics/lines.js';
import { docIdFor, birthdayRule, DEFAULT_ALARMS } from './events.js';
import { alarmKey } from './series.js';
import { PREFS, META_DOC } from '../store/store.js';
import { ymdFromDay, DAY_MS } from '../ics/civil.js';

const head = (bytes) => decodeText(bytes.subarray(0, 512)).trimStart().toUpperCase();

function kindOf(name, bytes) {
  if (isZip(bytes)) return 'zip';
  const h = head(bytes);
  if (h.startsWith('BEGIN:VCALENDAR')) return 'ics';
  if (h.startsWith('BEGIN:VCARD')) return 'vcf';
  if (/\.ics$/i.test(name)) return 'ics';
  if (/\.vcf$/i.test(name)) return 'vcf';
  return 'unknown';
}

const baseName = (n) => String(n || '').split('/').pop().replace(/\.(ics|vcf|zip)$/i, '');

/**
 * files: [{ name, bytes: Uint8Array }]. Returns { calendars: [{ fileName, name, events, stats }],
 * people: [...], vcfStats, errors: [{ file, reason }] }.
 */
export async function readFiles(files, { now = Date.now(), deviceTz } = {}) {
  const out = { calendars: [], people: [], vcfStats: null, errors: [], fileName: files.length === 1 ? files[0].name : null };
  const one = async (name, bytes, depth) => {
    if (bytes.length > LIMITS.fileBytes) { out.errors.push({ file: name, reason: 'tooBig' }); return; }
    const k = kindOf(name, bytes);
    if (k === 'zip' && depth === 0) {
      let entries;
      try { entries = await readZip(bytes, { accept: (n) => /\.(ics|vcf)$/i.test(n) }); } catch { out.errors.push({ file: name, reason: 'badZip' }); return; }
      if (!entries.length) out.errors.push({ file: name, reason: 'emptyZip' });
      for (const e of entries) await one(e.name, e.data, 1);
    } else if (k === 'ics') {
      const r = parseICS(bytes, { now, deviceTz });
      out.calendars.push({ fileName: name, name: r.name, events: r.events, stats: r.stats });
    } else if (k === 'vcf') {
      const r = parseVCF(bytes);
      out.people.push(...r.people);
      const s = out.vcfStats || { contacts: 0, withoutBirthday: 0, unreadable: 0 };
      out.vcfStats = { contacts: s.contacts + r.stats.contacts, withoutBirthday: s.withoutBirthday + r.stats.withoutBirthday, unreadable: s.unreadable + r.stats.unreadable };
    } else {
      out.errors.push({ file: name, reason: 'unknown' });
    }
  };
  for (const f of files) await one(f.name, f.bytes, 0);
  return out;
}

/** Totals across the calendars of a read, for the sheet. */
export function summary(read) {
  const t = { events: 0, repeating: 0, birthdays: 0, minYear: null, maxYear: null, tasks: 0, journals: 0, freebusy: 0, emails: 0, simplified: 0, endsFixed: 0, shortened: 0, unknownZones: 0, approxZones: 0, tooMany: false };
  for (const c of read.calendars) {
    const s = c.stats;
    for (const k of ['events', 'repeating', 'birthdays', 'tasks', 'journals', 'freebusy', 'emails', 'simplified', 'endsFixed', 'shortened', 'unknownZones', 'approxZones']) t[k] += s[k] || 0;
    if (s.minYear != null) t.minYear = t.minYear == null ? s.minYear : Math.min(t.minYear, s.minYear);
    if (s.maxYear != null) t.maxYear = t.maxYear == null ? s.maxYear : Math.max(t.maxYear, s.maxYear);
    if (s.tooMany) t.tooMany = true;
  }
  if (t.events > LIMITS.eventsPerImport) t.tooMany = true;
  return t;
}

/** The name a new calendar gets from a file: its X-WR-CALNAME or file name, never an e-mail address. */
export function calendarNameFor(cal, fallback) {
  if (cal.name) return safeCalendarName(cal.name, fallback);
  return safeCalendarName(baseName(cal.fileName), fallback);
}

function newer(ev, existing) {
  if (ev.values.seq !== existing.seq) return ev.values.seq > existing.seq;
  return (ev.x?.lm || '') > (existing.x?.lm || '');
}

/** Will these events fit in the target(s)? Returns null or { limit, have, adding }. */
export function fitCheck(store, read, choice) {
  if (choice.mode === 'existing') {
    const have = store.count(choice.colId);
    const adding = read.calendars.reduce((n, c) => n + c.events.length, 0);
    if (have + adding > LIMITS.docsPerCalendar) return { limit: LIMITS.docsPerCalendar, have, adding };
    return null;
  }
  for (const c of read.calendars) {
    if (c.events.length > LIMITS.docsPerCalendar) return { limit: LIMITS.docsPerCalendar, have: 0, adding: c.events.length };
  }
  return null;
}

/**
 * Writes the read into the store. choice: { mode: 'new' | 'existing', colId?, fallbackName, nextColor() }.
 * Each target calendar is written in one operation. Returns { added, updated, skipped, colIds }.
 */
export async function applyImport(store, read, choice, now = Date.now()) {
  if (fitCheck(store, read, choice)) throw new Error('too many');
  const res = { added: 0, updated: 0, skipped: 0, colIds: [] };
  for (const cal of read.calendars) {
    if (!cal.events.length) continue;
    let colId = choice.colId;
    if (choice.mode === 'new') {
      colId = await store.createCollection({
        name: calendarNameFor(cal, choice.fallbackName), color: choice.nextColor(), kind: 'normal',
        source: { file: safeCalendarName(baseName(cal.fileName), 'calendario').slice(0, 120), imported_at: Math.floor(now / 1000) },
      });
    }
    res.colIds.push(colId);
    const ops = [];
    const prefs = [];
    for (const ev of cal.events) {
      const id = await docIdFor(ev.values.uid, ev.values.recurrence_id || null);
      const existing = store.get(colId, id);
      // Counts are of events as the sheet shows them; a changed single occurrence is part of its event.
      const count = ev.values.recurrence_id ? 0 : 1;
      if (existing && !newer(ev, existing)) { res.skipped += count; continue; }
      const set = { ...ev.values, x: ev.x || null };
      if (!set.recurrence_id) delete set.recurrence_id;
      if (existing) {
        for (const k of Object.keys(existing)) if (!(k in set)) set[k] = null;
        res.updated += count;
      } else res.added += count;
      ops.push({ doc: id, set });
      if (ev.alarms?.length) prefs.push({ doc: alarmKey(colId, id), set: { list: ev.alarms } });
    }
    if (ops.length) await store.write(colId, ops);
    if (prefs.length) await store.write(PREFS, prefs);
  }
  return res;
}

/** Writes chosen birthdays from contacts into the «Cumpleaños» calendar. */
export async function applyBirthdays(store, people, colId, now = Date.now()) {
  const thisYear = ymdFromDay(Math.floor(now / DAY_MS)).y;
  const ops = [];
  const prefs = [];
  let added = 0, skipped = 0;
  for (const p of people) {
    const mm = String(p.month).padStart(2, '0'), dd = String(p.day).padStart(2, '0');
    const uid = `bday-${hashText(`${p.name.toLowerCase()}|${mm}-${dd}`)}@elffuss`;
    const id = await docIdFor(uid);
    if (store.get(colId, id)) { skipped++; continue; }
    const start = `${p.year || thisYear}-${mm}-${dd}`;
    ops.push({ doc: id, set: {
      uid, kind: 'birthday', title: p.name, all_day: true, start, end: null, tz: null, rrule: birthdayRule(start),
      exdates: [], rdates: [], status: 'confirmed', location: null, with: null, notes: null, person: null,
      birth_year: p.year || null, seq: 0, by: null, x: null,
    } });
    prefs.push({ doc: alarmKey(colId, id), set: { list: DEFAULT_ALARMS.birthday } });
    added++;
  }
  if (ops.length) await store.write(colId, ops);
  if (prefs.length) await store.write(PREFS, prefs);
  return { added, skipped };
}

// ---------- Export ----------

function itemsOf(store, colId, filter = () => true) {
  return store.live(colId).filter((d) => filter(d)).map((d) => {
    const { x, ...values } = d.values;
    const alarms = store.get(PREFS, alarmKey(colId, d.id))?.list || [];
    return { values, x: x || null, alarms, modified: d.modified };
  });
}

export function exportCalendar(store, colId, now = Date.now()) {
  const col = store.collection(colId);
  const text = writeICS({ name: col.name, events: itemsOf(store, colId), now });
  return { fileName: `${safeFileName(col.name)}.ics`, text };
}

/** All calendars: one .ics, or a .zip when there are several. */
export async function exportAll(store, now = Date.now()) {
  const cols = store.collections();
  if (cols.length === 1) {
    const one = exportCalendar(store, cols[0].id, now);
    return { fileName: one.fileName, bytes: new TextEncoder().encode(one.text), type: 'text/calendar' };
  }
  const used = new Set();
  const files = cols.map((c) => {
    const f = exportCalendar(store, c.id, now);
    let n = f.fileName, i = 2;
    while (used.has(n.toLowerCase())) n = f.fileName.replace(/\.ics$/, ` (${i++}).ics`);
    used.add(n.toLowerCase());
    return { name: n, data: f.text };
  });
  return { fileName: 'Elffuss Calendar.zip', bytes: await writeZip(files, new Date(now)), type: 'application/zip' };
}

/** One event (with its series' overrides) as a file the phone's own calendar opens. */
export function exportOne(store, colId, docId, now = Date.now()) {
  const v = store.get(colId, docId);
  if (!v) return null;
  const items = itemsOf(store, colId, (d) => d.values.uid === v.uid);
  const text = writeICS({ name: null, events: items, now, method: 'PUBLISH' });
  return { fileName: `${safeFileName(v.title, 'evento')}.ics`, text };
}

export const isMeta = (id) => id === META_DOC;
