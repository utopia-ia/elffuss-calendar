// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Mes: the wide screen's first view. On a phone the grid shows dots and the chosen day's list
// below; on a wide screen the events sit in the cells and trips span the days they cover.

import { h, icon } from '../dom.js';
import { t, fmtTime, fmtFullYear, fmtDayMonth, weekdayNames, startOfWeek, dayHeading } from '../i18n.js';
import { ymdFromDay, dayFromYmd, daysInMonth } from '../ics/civil.js';
import { shownTitle, shortTitle, kindIcon, tintClass, eventRow } from '../ui.js';
import { startDayOf } from '../model/occurrences.js';

export function renderMonth(app, el) {
  const { y, m } = ymdFromDay(app.state.anchor);
  const first = dayFromYmd(y, m, 1);
  const start = startOfWeek(first);
  const weeks = Math.ceil((first + daysInMonth(y, m) - start) / 7);
  const end = start + weeks * 7;
  const today = app.today();
  const occ = app.occ(start, end);
  const wide = app.state.wide;
  let sel = app.state.monthSel;
  if (sel == null || sel < first || sel >= first + daysInMonth(y, m)) sel = today >= first && today < first + daysInMonth(y, m) ? today : first;
  app.state.monthSel = sel;

  const multi = (o) => o.allDay && o.endDay - o.startDay > 1;
  const perDay = new Map();
  for (const o of occ) {
    if (wide && multi(o)) continue;
    const s = o.allDay ? o.startDay : startDayOf(o);
    const e = o.allDay ? o.endDay : s + 1;
    for (let d = Math.max(s, start); d < Math.min(e, end); d++) {
      if (!perDay.has(d)) perDay.set(d, []);
      perDay.get(d).push(o);
    }
  }

  const wrap = h(`div.month${wide ? '.wide' : ''}`);
  wrap.style.setProperty('--weeks', String(weeks));
  const head = h('div.mhead', { aria: { hidden: 'true' } });
  for (const n of weekdayNames(wide ? 'short' : 'narrow')) head.append(h('span', { text: n }));
  wrap.append(head);
  const grid = h('div.mgrid');
  const limit = weeks > 5 ? 2 : 3;
  for (let w = 0; w < weeks; w++) {
    const ws = start + w * 7;
    const week = h('div.mweek');
    // Bars for trips and other multi-day events (wide only).
    let lanes = 0;
    if (wide) {
      const bars = occ.filter((o) => multi(o) && o.endDay > ws && o.startDay < ws + 7).sort((a, b) => a.startDay - b.startDay || b.endDay - a.endDay);
      const laneEnd = [];
      for (const o of bars) {
        const s = Math.max(o.startDay, ws), e = Math.min(o.endDay, ws + 7);
        let lane = laneEnd.findIndex((x) => x <= s);
        if (lane < 0) { lane = laneEnd.length; laneEnd.push(e); } else laneEnd[lane] = e;
        if (lane > 1) continue;
        const bar = h(`button.mbar.${tintClass(app, o.colId)}`, { type: 'button', aria: { label: `${shownTitle(o.v)}, ${fmtDayMonth(o.startDay)} – ${fmtDayMonth(o.endDay - 1)}` }, on: { click: () => app.openOccurrence(o) } },
          kindIcon(o.v), h('span', { text: shownTitle(o.v) }));
        bar.style.setProperty('--c', String(s - ws));
        bar.style.setProperty('--n', String(e - s));
        bar.style.setProperty('--lane', String(lane));
        week.append(bar);
      }
      lanes = Math.min(2, laneEnd.length);
    }
    week.style.setProperty('--lanes', String(lanes));
    for (let i = 0; i < 7; i++) {
      const d = ws + i;
      const dm = ymdFromDay(d);
      const cls = ['mday'];
      if (dm.m !== m) cls.push('out');
      if (d === today) cls.push('td');
      if (i >= 5 && app.state.weekendShade !== false) cls.push('wkend');
      if (!wide && d === sel) cls.push('sel');
      const list = perDay.get(d) || [];
      const cell = h(`div.${cls.join('.')}`, { data: { day: d } });
      const num = h('button.dn', {
        type: 'button',
        aria: { label: `${fmtFullYear(d)}${list.length ? `, ${t('imp.events', list.length)}` : ''}`, current: d === today ? 'date' : null, pressed: wide ? null : String(d === sel) },
        on: { click: () => { if (wide) app.go('dia', d); else { app.state.monthSel = d; app.render(); } } },
      }, String(dm.d));
      cell.append(num);
      if (wide) {
        const shown = list.length > limit ? list.slice(0, limit - 1) : list;
        for (const o of shown) {
          cell.append(h(`button.me1.${tintClass(app, o.colId)}${o.allDay ? '.all' : ''}`, { type: 'button', aria: { label: `${shownTitle(o.v)}${o.allDay ? '' : `, ${fmtTime(o.startWall)}`}` }, on: { click: (e) => { e.stopPropagation(); app.openOccurrence(o); } } },
            o.allDay ? null : h('span.dot'), kindIcon(o.v), h('span.t', { text: shortTitle(o.v, ymdFromDay(d).y) })));
        }
        if (list.length > shown.length) {
          cell.append(h('button.me1.more', { type: 'button', on: { click: (e) => { e.stopPropagation(); app.go('dia', d); } } }, t('nMore', list.length - shown.length)));
        }
        cell.addEventListener('click', (e) => { if (e.target === cell) app.newEvent({ day: d, allDay: true }); });
      } else {
        const dots = h('span.dots', { aria: { hidden: 'true' } });
        for (const o of list.slice(0, 3)) dots.append(h(`span.dot.${tintClass(app, o.colId)}`));
        cell.append(dots);
        cell.addEventListener('click', (e) => { if (e.target === cell || e.target === dots) { app.state.monthSel = d; app.render(); } });
      }
      week.append(cell);
    }
    grid.append(week);
  }
  wrap.append(grid);
  el.append(wrap);

  if (!wide) {
    const list = perDay.get(sel) || [];
    const hd = dayHeading(sel, today);
    const below = h('section.mlist', { aria: { labelledby: 'msel' } },
      h('h2.dh', { id: 'msel' }, h('b', { text: hd.strong }), hd.rest ? ` ${hd.rest}` : ''));
    if (!list.length) below.append(h('p.empty-day', { text: t('day.none') }));
    for (const o of list) below.append(eventRow(o, app));
    below.append(h('button.more.add', { type: 'button', on: { click: () => app.newEvent({ day: sel }) } }, icon('plus', 's'), t('day.add', fmtDayMonth(sel))));
    el.append(below);
  }
}
