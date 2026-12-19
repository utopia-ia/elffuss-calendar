// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Shared pieces of the interface: sheets (<dialog>), toasts, rows, event lines.

import { h, icon } from './dom.js';
import { t, fmtTime, capitalize, currentLang } from './i18n.js';
import { ageIn } from './model/events.js';
import { ymdFromDay, DAY_MS } from './ics/civil.js';
import { zoneCity } from './ics/tz.js';

/** Opens a modal sheet. `build(dialog, close)` fills it. Returns { dialog, close }. */
export function openSheet({ label, cls = '', build, onClose }) {
  const dlg = h(`dialog.sheet${cls ? `.${cls.split(' ').join('.')}` : ''}`, { aria: { label } });
  const close = () => { if (dlg.open) dlg.close(); };
  dlg.addEventListener('close', () => { dlg.remove(); onClose?.(); });
  dlg.addEventListener('mousedown', (e) => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
  });
  build(dlg, close);
  document.body.append(dlg);
  dlg.showModal();
  return { dialog: dlg, close };
}

/** Sheet header: «Título» with a close button. */
export function sheetHead(title, close, sub = null) {
  return h('div.sheet-h', null,
    h('h2', null, title, sub ? h('small', { text: sub }) : null),
    h('button.ib', { type: 'button', aria: { label: t('close') }, on: { click: close } }, icon('x')));
}

let toastTimer = null;
export function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) { el = h('div.toast', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(el); }
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 3200);
}

export function group(...rows) {
  return h('div.group', null, ...rows);
}

export function sec(text, id) {
  return h('h3.sec', id ? { id } : null, text);
}

/** A birthday's name inside «Cumpleaños de …» (articles in lower case in Spanish). */
export function nameInPhrase(name) {
  if (currentLang() === 'es' && /^(La|El|Los|Las|Mi|Tu) /.test(name)) return name[0].toLowerCase() + name.slice(1);
  return name;
}

export function birthdayName(title) {
  return String(title || '').replace(/^(cumpleaños de|cumple de|birthday of|birthday:)\s*/i, '').replace(/['’]s birthday$/i, '').trim() || title;
}

export function shownTitle(v) {
  if (v.kind === 'birthday') {
    if (/^(cumplea|birthday)|birthday$/i.test(v.title)) return v.title;
    return t('bday.of', nameInPhrase(v.title));
  }
  if (v.kind === 'appointment' && v.with) return `${v.title} · ${v.with}`;
  return v.title;
}

/** «La abuela · 86» in tight places (month cells, all-day chips). */
export function shortTitle(v, year) {
  if (v.kind !== 'birthday') return shownTitle(v);
  const name = capitalize(birthdayName(v.title));
  const age = ageIn(v.birth_year, year);
  return age == null ? name : `${name} · ${age}`;
}

export function birthdayLine(v, year) {
  const age = ageIn(v.birth_year, year);
  if (age == null) return '';
  return t('bday.turns', capitalize(birthdayName(v.title)), age);
}

export function kindIcon(v) {
  if (v.kind === 'appointment') return icon('cita', 'xs');
  if (v.kind === 'birthday') return icon('gift', 'xs');
  return null;
}

/** The line under an event: place, its own zone's time when it differs, a DST note. */
export function subLine(o) {
  const v = o.v;
  const parts = [];
  if (v.kind === 'birthday') {
    const line = birthdayLine(v, ymdFromDay(o.startDay ?? Math.floor(o.startWall / DAY_MS)).y);
    if (line) parts.push(line);
  } else {
    const loc = v.location?.text || v.location?.place?.name;
    if (loc) parts.push(loc);
    if (v.kind !== 'appointment' && v.with) parts.push(v.with);
  }
  if (!o.allDay && o.zoneNote) parts.push(t('zone.in', fmtTime(o.ownWall), zoneCity(o.zoneNote)));
  return parts.join(' · ');
}

/** A row for an occurrence in lists (agenda, a day under the month). */
export function eventRow(o, app) {
  const v = o.v;
  const col = app.store.collection(o.colId);
  const tint = `t${col?.color ?? 0}`;
  const time = o.allDay
    ? h('span.tm', null, h('small.allday', { text: t('allday') }))
    : h('span.tm', null, h('time', { text: fmtTime(o.startWall) }), o.endWall > o.startWall ? h('small', { text: fmtTime(o.endWall) }) : null);
  const sub = subLine(o);
  const label = [shownTitle(v), o.allDay ? t('allday') : fmtTime(o.startWall), sub].filter(Boolean).join(', ');
  return h('button.ev', { type: 'button', data: { key: o.key }, aria: { label }, on: { click: () => app.openOccurrence(o) } },
    time,
    h(`span.dot.${tint}`),
    h('span.tx', null,
      h('b', null, kindIcon(v), h('span', { text: shownTitle(v) })),
      sub ? h('small', { text: sub }) : null,
      o.gap ? h('small.warn', { text: t('zone.gap', fmtTime(o.startWall)) }) : null));
}

export function tintClass(app, colId) {
  return `t${app.store.collection(colId)?.color ?? 0}`;
}

export function switchEl(checked, label, onChange) {
  const b = h('button.switch', { type: 'button', role: 'switch', aria: { checked: String(!!checked), label } });
  b.addEventListener('click', () => {
    const on = b.getAttribute('aria-checked') !== 'true';
    b.setAttribute('aria-checked', String(on));
    onChange(on);
  });
  return b;
}

export const prefersReducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
