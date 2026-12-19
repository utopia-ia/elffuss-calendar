// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Saving and deleting events, including one occurrence of a repeating event: «Solo este»
// (an override or an EXDATE), «Este y los siguientes» (the series is cut and a new one starts),
// «Todos» (the series itself). Produces store ops; the caller writes them.

import { docIdFor, newUid, checkEvent } from './events.js';
import { between } from '../ics/rrule.js';
import { wallOf, localOfWall, DAY_MS } from '../ics/civil.js';
import { PREFS } from '../store/store.js';

const sameJSON = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export const alarmKey = (colId, docId) => `alarm/${colId}/${docId}`;

function timeOrPlaceChanged(a, b) {
  return a.start !== b.start || a.end !== b.end || a.tz !== b.tz || a.all_day !== b.all_day ||
    !sameJSON(a.rrule, b.rrule) || !sameJSON(a.location, b.location);
}

function shift(s, delta) {
  if (!s) return s;
  const isDate = /^\d{4}-\d{2}-\d{2}$/.test(s);
  return localOfWall(wallOf(s) + (isDate ? Math.round(delta / DAY_MS) * DAY_MS : delta), isDate);
}

/** UNTIL that ends a series just before the occurrence `rid` (inclusive UNTIL, RFC 5545). */
function untilBefore(master, rid) {
  if (master.all_day) return localOfWall(wallOf(rid) - DAY_MS, true);
  return localOfWall(wallOf(rid) - 1000).padEnd(19, ':00').slice(0, 19).replace(/T(\d\d:\d\d)$/, 'T$1:00');
}

function untilWall(rule) {
  if (!rule?.until) return Infinity;
  if (/^\d{4}-\d{2}-\d{2}$/.test(rule.until)) return wallOf(rule.until) + DAY_MS - 1;
  return wallOf(rule.until.replace(/Z$/, ''));
}

/** Ops to write [{ colId, ops }] and the prefs ops for reminders. */
function prefsOp(colId, docId, alarms) {
  return { doc: alarmKey(colId, docId), set: { list: alarms } };
}

/**
 * Saves `edited` values (from the sheet). `ctx`: { store, colId, targetColId, docId?, master?, rid?,
 * occStart?, scope, alarms }. Returns [{ colId, ops }].
 */
export async function saveEvent(ctx) {
  const { colId, targetColId = colId, scope = 'all', alarms = null } = ctx;
  const { values: edited, errors } = checkEvent(ctx.edited);
  if (errors.length) return { errors };
  const writes = [];
  const prefs = [];
  const add = (c, op) => {
    let w = writes.find((x) => x.colId === c);
    if (!w) { w = { colId: c, ops: [] }; writes.push(w); }
    w.ops.push(op);
  };

  // New event.
  if (!ctx.docId) {
    const uid = newUid();
    const id = await docIdFor(uid);
    add(targetColId, { doc: id, set: { ...edited, uid, seq: 0 } });
    if (alarms) prefs.push(prefsOp(targetColId, id, alarms));
    return { writes, prefs, id };
  }

  const store = ctx.store;
  const current = store.get(colId, ctx.docId);
  const master = ctx.master ? store.get(colId, ctx.masterId) || ctx.master : current;
  const repeating = !!(master && (master.rrule || (master.rdates || []).length)) && ctx.rid;

  // A plain event, or an override being edited as itself.
  if (!repeating || (current && current.recurrence_id && scope === 'one')) {
    const base = current;
    const v = { ...edited, uid: base.uid, seq: base.seq + (timeOrPlaceChanged(base, edited) ? 1 : 0) };
    if (base.recurrence_id) { v.recurrence_id = base.recurrence_id; v.rrule = null; v.exdates = []; v.rdates = []; }
    if (targetColId !== colId && !base.recurrence_id) {
      add(colId, { doc: ctx.docId, del: true });
      add(targetColId, { doc: ctx.docId, set: v });
      prefs.push({ doc: alarmKey(colId, ctx.docId), del: true });
      if (alarms) prefs.push(prefsOp(targetColId, ctx.docId, alarms));
    } else {
      add(colId, { doc: ctx.docId, set: v });
      if (alarms) prefs.push(prefsOp(colId, ctx.docId, alarms));
    }
    return { writes, prefs, id: ctx.docId };
  }

  const masterId = ctx.masterId;
  const rid = ctx.rid;
  const occStart = ctx.occStart || rid;
  const delta = wallOf(edited.start) - wallOf(occStart);
  const isFirst = wallOf(rid) === wallOf(master.start);
  const overridesOf = () => store.live(colId).filter((d) => d.values.uid === master.uid && d.values.recurrence_id);

  if (scope === 'one') {
    const oid = await docIdFor(master.uid, rid);
    const v = { ...edited, uid: master.uid, recurrence_id: rid, rrule: null, exdates: [], rdates: [], seq: master.seq + 1 };
    add(colId, { doc: oid, set: v });
    if (alarms) prefs.push(prefsOp(colId, oid, alarms));
    return { writes, prefs, id: oid };
  }

  if (scope === 'all' || isFirst) {
    const dur = edited.end ? wallOf(edited.end) - wallOf(edited.start) : null;
    const start = shift(master.start, delta);
    let rrule = edited.rrule;
    // A cut series ends at a time just before a later occurrence: it moves with the series.
    if (delta && rrule?.until && !/^\d{4}-\d{2}-\d{2}$/.test(rrule.until)) {
      rrule = { ...rrule, until: localOfWall(wallOf(rrule.until.replace(/Z$/, '')) + delta).padEnd(19, ':00').slice(0, 19) };
    }
    const v = {
      ...edited, rrule, uid: master.uid, start,
      end: dur == null ? null : localOfWall(wallOf(start) + dur, edited.all_day),
      exdates: delta ? (master.exdates || []).map((d) => shift(d, delta)) : master.exdates || [],
      rdates: delta ? (master.rdates || []).map((d) => shift(d, delta)) : master.rdates || [],
      x: master.x || null,
    };
    v.seq = master.seq + (timeOrPlaceChanged(master, v) ? 1 : 0);
    if (targetColId !== colId) {
      add(colId, { doc: masterId, del: true });
      for (const o of overridesOf()) add(colId, { doc: o.id, del: true });
      add(targetColId, { doc: masterId, set: v });
      prefs.push({ doc: alarmKey(colId, masterId), del: true });
      if (alarms) prefs.push(prefsOp(targetColId, masterId, alarms));
    } else {
      add(colId, { doc: masterId, set: v });
      if (delta) for (const o of overridesOf()) add(colId, { doc: o.id, del: true });
      if (alarms) prefs.push(prefsOp(colId, masterId, alarms));
    }
    return { writes, prefs, id: masterId };
  }

  // «Este y los siguientes»: the old series ends before this occurrence; a new one starts here.
  const cut = cutSeries(master, rid);
  add(colId, { doc: masterId, set: cut.master });
  for (const o of overridesOf()) if (wallOf(o.values.recurrence_id) >= wallOf(rid)) add(colId, { doc: o.id, del: true });
  const uid = newUid();
  const id = await docIdFor(uid);
  const rule = edited.rrule ? { ...edited.rrule } : null;
  if (rule && master.rrule?.count && sameJSON({ ...edited.rrule, count: undefined }, { ...master.rrule, count: undefined })) {
    rule.count = Math.max(1, master.rrule.count - cut.before);
  }
  const v = {
    ...edited, uid, seq: 0, rrule: rule,
    exdates: (master.exdates || []).filter((d) => wallOf(d) > wallOf(rid)).map((d) => shift(d, delta)),
    rdates: (master.rdates || []).filter((d) => wallOf(d) > wallOf(rid)).map((d) => shift(d, delta)),
  };
  add(targetColId, { doc: id, set: v });
  if (alarms) prefs.push(prefsOp(targetColId, id, alarms));
  return { writes, prefs, id };
}

/** The master's rule cut so that its last occurrence is the one before `rid`. */
export function cutSeries(master, rid) {
  const rule = { ...master.rrule };
  let before = 0;
  if (master.rrule) {
    before = between(master.rrule, wallOf(master.start), -Infinity, wallOf(rid), untilWall(master.rrule), 100000).length;
  }
  if (rule.count) { rule.count = Math.max(1, before); delete rule.until; } else { rule.until = untilBefore(master, rid); }
  return {
    master: {
      rrule: master.rrule ? rule : null,
      rdates: (master.rdates || []).filter((d) => wallOf(d) < wallOf(rid)),
      exdates: (master.exdates || []).filter((d) => wallOf(d) < wallOf(rid)),
      seq: master.seq + 1,
    },
    before,
  };
}

/** Deletes an event or occurrences of it. Returns { writes, prefs }. */
export async function deleteEvent({ store, colId, docId, masterId, rid, scope = 'all' }) {
  const writes = [{ colId, ops: [] }];
  const prefs = [];
  const ops = writes[0].ops;
  const current = store.get(colId, docId);
  const master = store.get(colId, masterId || docId) || current;
  const repeating = master && (master.rrule || (master.rdates || []).length) && rid;
  if (!repeating) {
    ops.push({ doc: docId, del: true });
    prefs.push({ doc: alarmKey(colId, docId), del: true });
    return { writes, prefs };
  }
  const overrides = store.live(colId).filter((d) => d.values.uid === master.uid && d.values.recurrence_id);
  const isFirst = wallOf(rid) === wallOf(master.start);
  if (scope === 'one') {
    ops.push({ doc: masterId, set: { exdates: [...new Set([...(master.exdates || []), rid])], seq: master.seq + 1 } });
    const oid = await docIdFor(master.uid, rid);
    if (store.get(colId, oid)) { ops.push({ doc: oid, del: true }); prefs.push({ doc: alarmKey(colId, oid), del: true }); }
    return { writes, prefs };
  }
  if (scope === 'following' && !isFirst) {
    ops.push({ doc: masterId, set: cutSeries(master, rid).master });
    for (const o of overrides) if (wallOf(o.values.recurrence_id) >= wallOf(rid)) ops.push({ doc: o.id, del: true });
    return { writes, prefs };
  }
  ops.push({ doc: masterId, del: true });
  prefs.push({ doc: alarmKey(colId, masterId), del: true });
  for (const o of overrides) { ops.push({ doc: o.id, del: true }); prefs.push({ doc: alarmKey(colId, o.id), del: true }); }
  return { writes, prefs };
}

/** Applies { writes, prefs } to the store. */
export async function apply(store, result) {
  for (const w of result.writes || []) if (w.ops.length) await store.write(w.colId, w.ops);
  if (result.prefs?.length) await store.write(PREFS, result.prefs);
}
