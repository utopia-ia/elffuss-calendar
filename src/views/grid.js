// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Día and Semana: an hour grid. A tap on an empty slot starts an event at that half hour.

import { h, icon } from '../dom.js';
import { t, fmtTime, fmtHour, fmtWeekday, fmtFullYear } from '../i18n.js';
import { DAY_MS, ymdFromDay } from '../ics/civil.js';
import { shownTitle, kindIcon, tintClass, subLine } from '../ui.js';

const HOUR_PX = 48;

/** Columns for overlapping events (greedy, per cluster). */
function layout(items) {
  items.sort((a, b) => a.s - b.s || b.e - a.e);
  let cluster = [];
  let end = -Infinity;
  const flush = () => {
    const cols = [];
    for (const it of cluster) {
      let c = cols.findIndex((colEnd) => colEnd <= it.s);
      if (c < 0) { c = cols.length; cols.push(it.e); } else cols[c] = it.e;
      it.col = c;
    }
    for (const it of cluster) it.ncols = cols.length;
    cluster = [];
    end = -Infinity;
  };
  for (const it of items) {
    if (cluster.length && it.s >= end) flush();
    cluster.push(it);
    end = Math.max(end, it.e);
  }
  if (cluster.length) flush();
  return items;
}

export function renderGrid(app, el, days) {
  const today = app.today();
  const occ = app.occ(days[0], days[days.length - 1] + 1);
  const isWeek = days.length > 1;
  const wrap = h(`div.grid${isWeek ? '.week' : '.dayv'}`);
  wrap.style.setProperty('--days', String(days.length));
  wrap.style.setProperty('--hour', `${HOUR_PX}px`);

  // Day headers (week) — a tap opens that day.
  if (isWeek) {
    const head = h('div.g-head', null, h('span.g-gut'));
    for (const d of days) {
      head.append(h(`button.g-day${d === today ? '.td' : ''}`, { type: 'button', aria: { label: fmtFullYear(d) }, on: { click: () => app.go('dia', d) } },
        h('small', { text: fmtWeekday(d, 'short') }), h('b', { text: String(ymdFromDay(d).d) })));
    }
    wrap.append(head);
  }

  // All-day strip.
  const allDay = occ.filter((o) => o.allDay || (o.endWall - o.startWall >= DAY_MS));
  const strip = h('div.g-allday', null, h('span.g-gut', { text: allDay.length ? t('allday') : '' }));
  for (const d of days) {
    const cell = h('div.g-adcell');
    for (const o of allDay) {
      const s = o.allDay ? o.startDay : Math.floor(o.startWall / DAY_MS);
      const e = o.allDay ? o.endDay : Math.ceil(o.endWall / DAY_MS);
      if (d < s || d >= e) continue;
      cell.append(h(`button.chip.${tintClass(app, o.colId)}`, { type: 'button', aria: { label: `${shownTitle(o.v)}, ${t('allday')}` }, on: { click: () => app.openOccurrence(o) } },
        kindIcon(o.v), h('span', { text: shownTitle(o.v) })));
    }
    strip.append(cell);
  }
  strip.hidden = !allDay.length;
  wrap.append(strip);

  // Hours.
  const scroller = h('div.g-scroll');
  const body = h('div.g-body');
  const gut = h('div.g-hours', { aria: { hidden: 'true' } });
  for (let i = 1; i < 24; i++) gut.append(h('span', { text: fmtHour(i) }));
  body.append(gut);
  for (const d of days) {
    const col = h(`div.g-col${d === today ? '.td' : ''}`, { data: { day: d } });
    const timed = [];
    for (const o of occ) {
      if (allDay.includes(o)) continue;
      const s = Math.max(o.startWall, d * DAY_MS);
      const e = Math.min(Math.max(o.endWall, o.startWall + 20 * 60000), (d + 1) * DAY_MS);
      if (e <= d * DAY_MS || s >= (d + 1) * DAY_MS) continue;
      timed.push({ o, s: s - d * DAY_MS, e: e - d * DAY_MS });
    }
    for (const it of layout(timed)) {
      const o = it.o;
      const top = (it.s / 3600000) * HOUR_PX;
      const height = Math.max(22, ((it.e - it.s) / 3600000) * HOUR_PX - 2);
      const sub = subLine(o);
      const b = h(`button.gev.${tintClass(app, o.colId)}${height < 40 ? '.short' : ''}`, {
        type: 'button',
        aria: { label: [shownTitle(o.v), `${fmtTime(o.startWall)}–${fmtTime(o.endWall)}`, sub].filter(Boolean).join(', ') },
        on: { click: (e) => { e.stopPropagation(); app.openOccurrence(o); } },
      }, h('b', null, kindIcon(o.v), h('span', { text: shownTitle(o.v) })), h('small', { text: [fmtTime(o.startWall), sub].filter(Boolean).join(' · ') }));
      b.style.setProperty('--top', `${top}px`);
      b.style.setProperty('--h', `${height}px`);
      b.style.setProperty('--col', String(it.col));
      b.style.setProperty('--ncols', String(it.ncols));
      col.append(b);
    }
    if (d === today) {
      const now = app.nowWall() - d * DAY_MS;
      const line = h('div.nowline', { aria: { hidden: 'true' } });
      line.style.setProperty('--top', `${(now / 3600000) * HOUR_PX}px`);
      col.append(line);
    }
    col.addEventListener('click', (e) => {
      if (e.target !== col) return;
      const y = e.offsetY;
      const minutes = Math.max(0, Math.min(23 * 60 + 30, Math.floor((y / HOUR_PX) * 2) * 30));
      app.newEvent({ day: d, minutes });
    });
    body.append(col);
  }
  scroller.append(body);
  wrap.append(scroller);
  wrap.append(h('p.g-hint', null, icon('plus', 'xs'), t('slot.new')));
  el.append(wrap);

  // Scroll to the morning, or to now when today is shown, once per view and date.
  const key = `${app.state.view}|${days[0]}`;
  if (app.state.scrollKey !== key) {
    app.state.scrollKey = key;
    const now = app.nowWall() - today * DAY_MS;
    const target = days.includes(today) ? Math.max(0, (now / 3600000 - 1.5) * HOUR_PX) : 7 * HOUR_PX;
    app.state.scrollTop = target;
    requestAnimationFrame(() => { scroller.scrollTop = target; });
  } else {
    const prev = app.state.scrollTop || 0;
    requestAnimationFrame(() => { scroller.scrollTop = prev; });
  }
  scroller.addEventListener('scroll', () => { app.state.scrollTop = scroller.scrollTop; }, { passive: true });
}
