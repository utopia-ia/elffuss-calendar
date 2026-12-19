// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// The step-0 store: collections of documents with field clocks, kept in IndexedDB
// (`elffuss-calendar`) and in memory. Nothing leaves the device.

import { tick, applyOp, valuesOf, isLive, lastChange, expired } from './merge.js';

export const DB_NAME = 'elffuss-calendar';
export const DB_VERSION = 1;
export const PREFS = 'prefs';
export const META_DOC = '_meta';

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomId(n = 16) {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}

// ---------- Backends ----------

export class MemoryBackend {
  constructor() { this.cols = new Map(); this.docs = new Map(); this.meta = new Map(); }
  async load() {
    return { cols: [...this.cols.values()], docs: [...this.docs.values()], meta: [...this.meta.entries()] };
  }
  async commit({ cols = [], dropCols = [], docs = [], dropDocs = [], meta = [] }) {
    const clone = (v) => JSON.parse(JSON.stringify(v));
    for (const c of cols) this.cols.set(c.id, clone(c));
    for (const id of dropCols) this.cols.delete(id);
    for (const d of docs) this.docs.set(`${d.col}\u0000${d.id}`, clone(d));
    for (const [col, id] of dropDocs) this.docs.delete(`${col}\u0000${id}`);
    for (const [k, v] of meta) this.meta.set(k, clone(v));
  }
}

function req(r) {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

export class IdbBackend {
  constructor(idb = globalThis.indexedDB, name = DB_NAME) { this.idb = idb; this.name = name; this.db = null; }
  async open() {
    if (this.db) return this.db;
    const r = this.idb.open(this.name, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('cols')) db.createObjectStore('cols', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs', { keyPath: ['col', 'id'] }).createIndex('col', 'col');
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    this.db = await req(r);
    return this.db;
  }
  async load() {
    const db = await this.open();
    const tx = db.transaction(['cols', 'docs', 'meta'], 'readonly');
    const [cols, docs, keys, vals] = await Promise.all([
      req(tx.objectStore('cols').getAll()), req(tx.objectStore('docs').getAll()),
      req(tx.objectStore('meta').getAllKeys()), req(tx.objectStore('meta').getAll()),
    ]);
    return { cols, docs, meta: keys.map((k, i) => [k, vals[i]]) };
  }
  async commit({ cols = [], dropCols = [], docs = [], dropDocs = [], meta = [] }) {
    const db = await this.open();
    const tx = db.transaction(['cols', 'docs', 'meta'], 'readwrite');
    const sc = tx.objectStore('cols'), sd = tx.objectStore('docs'), sm = tx.objectStore('meta');
    for (const c of cols) sc.put(c);
    for (const id of dropCols) sc.delete(id);
    for (const d of docs) sd.put(d);
    for (const k of dropDocs) sd.delete(k);
    for (const [k, v] of meta) sm.put(v, k);
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
  }
}

// ---------- Store ----------

export class Store {
  constructor(backend, { now = () => Date.now() } = {}) {
    this.backend = backend;
    this.now = now;
    this.cols = new Map();
    this.docs = new Map();
    this.meta = new Map();
    this.clock = null;
    this.device = null;
    this.listeners = new Set();
  }

  async open() {
    const { cols, docs, meta } = await this.backend.load();
    for (const c of cols) this.cols.set(c.id, c);
    for (const d of docs) {
      if (!this.docs.has(d.col)) this.docs.set(d.col, new Map());
      this.docs.get(d.col).set(d.id, d);
    }
    for (const [k, v] of meta) this.meta.set(k, v);
    this.device = this.meta.get('device') || randomId(16);
    this.clock = this.meta.get('hlc') || null;
    if (!this.meta.has('device')) await this.setMeta('device', this.device);
    await this.gc();
    return this;
  }

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(what) { for (const fn of this.listeners) fn(what); }

  stamp() {
    this.clock = tick(this.clock, this.now(), this.device);
    return this.clock;
  }

  getMeta(k, dflt = null) { return this.meta.has(k) ? this.meta.get(k) : dflt; }
  async setMeta(k, v) { this.meta.set(k, v); await this.backend.commit({ meta: [[k, v]] }); }

  collections() {
    return [...this.cols.values()].filter((c) => c.app === 'calendar').sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
  }

  collection(id) { return this.cols.get(id) || null; }

  async createCollection({ name, color = 0, kind = 'normal', source = null, id = randomId(16) }) {
    const order = this.collections().length;
    const header = { v: 1, id, app: 'calendar', owner: 'me', name, color, share: null, order, at: this.stamp() };
    this.cols.set(id, header);
    this.docs.set(id, new Map());
    await this.write(id, [{ doc: META_DOC, set: { kind, source } }], { cols: [header] });
    return id;
  }

  async updateCollection(id, patch) {
    const c = this.cols.get(id);
    if (!c) return;
    const header = { ...c, ...patch, at: this.stamp() };
    this.cols.set(id, header);
    await this.backend.commit({ cols: [header] });
    this.emit({ col: id });
  }

  /** Step 0 has no other replica, so a calendar is removed with its documents and their reminders. */
  async deleteCollection(id) {
    const docs = this.docs.get(id) || new Map();
    const dropDocs = [...docs.keys()].map((d) => [id, d]);
    const prefs = this.docs.get(PREFS) || new Map();
    for (const key of [...prefs.keys()]) {
      if (key.startsWith(`alarm/${id}/`) || key === `default/${id}`) { dropDocs.push([PREFS, key]); prefs.delete(key); }
    }
    this.cols.delete(id);
    this.docs.delete(id);
    await this.backend.commit({ dropCols: [id], dropDocs });
    this.emit({ col: id });
  }

  meta_(colId) { return this.get(colId, META_DOC) || {}; }

  /** Live documents of a collection as { id, values, modified }. */
  live(colId) {
    const out = [];
    for (const [id, d] of this.docs.get(colId) || []) {
      if (id === META_DOC || !isLive(d)) continue;
      out.push({ id, values: valuesOf(d), modified: lastChange(d) });
    }
    return out;
  }

  count(colId) {
    let n = 0;
    for (const [id, d] of this.docs.get(colId) || []) if (id !== META_DOC && isLive(d)) n++;
    return n;
  }

  get(colId, docId) {
    const d = this.docs.get(colId)?.get(docId);
    return d ? valuesOf(d) : null;
  }

  raw(colId, docId) { return this.docs.get(colId)?.get(docId) || null; }

  /**
   * Applies local ops [{ doc, set?, del? }] in one transaction; each op gets its own clock.
   * A `set` only carries the fields that changed.
   */
  async write(colId, ops, extra = {}) {
    if (!this.docs.has(colId)) this.docs.set(colId, new Map());
    const map = this.docs.get(colId);
    const changed = [];
    for (const op of ops) {
      const cur = map.get(op.doc);
      let set = op.set;
      if (set && cur && isLive(cur)) {
        const vals = valuesOf(cur);
        set = Object.fromEntries(Object.entries(set).filter(([k, v]) => JSON.stringify(vals[k]) !== JSON.stringify(v) || !(k in vals)));
        if (!Object.keys(set).length && !op.del) continue;
      }
      const next = applyOp(cur, { doc: op.doc, set, del: op.del, at: this.stamp() });
      next.col = colId;
      map.set(op.doc, next);
      changed.push(next);
    }
    await this.backend.commit({ ...extra, docs: changed, meta: [['hlc', this.clock]] });
    this.emit({ col: colId, docs: changed.map((d) => d.id) });
    return changed.length;
  }

  async gc() {
    const now = this.now();
    const drop = [];
    for (const [col, map] of this.docs) for (const [id, d] of map) if (expired(d, now)) { map.delete(id); drop.push([col, id]); }
    if (drop.length) await this.backend.commit({ dropDocs: drop });
  }
}

export async function openStore(backend, opts) {
  return new Store(backend, opts).open();
}
