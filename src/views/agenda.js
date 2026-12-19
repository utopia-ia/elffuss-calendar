// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Agenda: the phone's first view. Today first, then the coming days that have something.

import { h, icon } from '../dom.js';
import { t, dayHeading } from '../i18n.js';
import { eventRow } from '../ui.js';
import { startDayOf } from '../model/occurrences.js';

export function renderAgenda(app, el) {
  const from = app.state.anchor;
  const span = app.state.agendaSpan;
  const today = app.today();
  const occ = app.occ(from, from + span);
  const byDay = new Map();
  for (const o of occ) {
    // Multi-day all-day events show on each of their days; others on the day they start.
    const first = Math.max(startDayOf(o), from);
    const last = o.allDay ? Math.min(o.endDay - 1, from + span - 1) : first;
    for (let d = first; d <= last; d++) {
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d).push(o);
    }
  }
  if (occ.length && from <= today && today < from + span && !byDay.has(today)) byDay.set(today, []);
  const wrap = h('div.agenda');
  wrap.append(h('button.more.earlier', { type: 'button', on: { click: () => app.go('agenda', from - 7) } }, t('agenda.earlier')));
  const days = [...byDay.keys()].sort((a, b) => a - b);
  for (const d of days) {
    const hd = dayHeading(d, today);
    const sec = h('section.day', { aria: { labelledby: `d${d}` } });
    sec.append(h(`h2.dh${d === today ? '.today' : ''}`, { id: `d${d}` }, h('b', { text: hd.strong }), hd.rest ? ` ${hd.rest}` : ''));
    const list = byDay.get(d);
    if (!list.length) sec.append(h('p.empty-day', { text: t('agenda.todayEmpty') }));
    for (const o of list) sec.append(eventRow(o, app));
    wrap.append(sec);
  }
  if (!occ.length) {
    if (from <= today && today < from + span) {
      const hd = dayHeading(today, today);
      wrap.append(h('h2.dh.today', null, h('b', { text: hd.strong }), ` ${hd.rest}`));
    }
    wrap.append(h('div.empty', null,
      h('p', { text: t('agenda.empty') }),
      h('button.btn.ghost', { type: 'button', on: { click: () => app.newEvent({}) } }, icon('plus', 's'), t('agenda.add'))));
  }
  wrap.append(h('button.more', { type: 'button', on: { click: () => { app.state.agendaSpan += 28; app.render(); } } }, t('agenda.more')));
  el.append(wrap);
}
