// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Reminders in step 0: only while the app is open. An in-app banner always; a system
// notification too once the person has allowed it with a tap. No push.

import { h, icon } from './dom.js';
import { t, fmtTime } from './i18n.js';
import { PREFS } from './store/store.js';
import { alarmKey } from './model/series.js';
import { wallToUtc } from './ics/tz.js';
import { DAY_MS } from './ics/civil.js';
import { shownTitle } from './ui.js';

const LOOKBACK = 10 * 60000;

/** When each reminder of an occurrence rings (instants). */
export function fireTimes(o, alarms, tz) {
  const out = [];
  for (const a of alarms || []) {
    let ms;
    if (a.m != null) {
      const base = o.allDay ? wallToUtc(o.startDay * DAY_MS, tz).ms : o.startMs;
      ms = base - a.m * 60000;
    } else {
      const day = (o.allDay ? o.startDay : Math.floor(o.startWall / DAY_MS)) - (a.d || 0);
      const [hh, mm] = String(a.t || '09:00').split(':').map(Number);
      ms = wallToUtc(day * DAY_MS + (hh * 60 + mm) * 60000, tz).ms;
    }
    out.push({ alarm: a, ms });
  }
  return out;
}

export function alarmsFor(store, o) {
  return store.get(PREFS, alarmKey(o.colId, o.docId))?.list || store.get(PREFS, alarmKey(o.colId, o.masterId))?.list || [];
}

/** Reminders that ring in (fromMs, toMs]. */
export function dueReminders(app, fromMs, toMs) {
  const today = app.today();
  const due = [];
  for (const o of app.occ(today - 1, today + 30)) {
    for (const f of fireTimes(o, alarmsFor(app.store, o), app.tz)) {
      if (f.ms > fromMs && f.ms <= toMs) due.push({ key: `${o.key}|${JSON.stringify(f.alarm)}`, o, ...f });
    }
  }
  return due;
}

function show(app, d) {
  const o = d.o;
  const title = shownTitle(o.v);
  const body = o.allDay ? t('remind.allday') : t('remind.starts', fmtTime(o.startWall));
  const box = app.refs.banner;
  const card = h('div.rbanner', { role: 'alert' }, icon('bell', 's'),
    h('span.t', null, h('b', { text: title }), h('small', { text: body })),
    h('button.btn.sm', { type: 'button', on: { click: () => { card.remove(); app.openOccurrence(o); } } }, t('remind.open')),
    h('button.ib.xs', { type: 'button', aria: { label: t('close') }, on: { click: () => card.remove() } }, icon('x', 'xs')));
  box.append(card);
  if ('Notification' in window && Notification.permission === 'granted') {
    const opts = { body, tag: d.key, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' };
    const fallback = () => { try { new Notification(title, opts); } catch { /* the banner is enough */ } };
    if (navigator.serviceWorker?.controller) navigator.serviceWorker.ready.then((reg) => reg.showNotification(title, opts)).catch(fallback);
    else fallback();
  }
}

export function startReminders(app) {
  let last = Date.now() - LOOKBACK;
  let lastDay = app.today();
  const fired = new Set(app.store.getMeta('fired') || []);
  const tick = async () => {
    const now = Date.now();
    const due = dueReminders(app, last, now).filter((d) => !fired.has(d.key));
    last = now;
    for (const d of due) { fired.add(d.key); show(app, d); }
    if (due.length) await app.store.setMeta('fired', [...fired].slice(-500));
    const today = app.today();
    if (today !== lastDay) { lastDay = today; app.render(); }
  };
  tick();
  setInterval(tick, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
}
