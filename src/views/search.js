// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Search across titles, places, «con» and notes of every calendar, on the device.

import { h, icon, clear } from '../dom.js';
import { t, fmtDateShort, capitalize } from '../i18n.js';
import { occurrences, hasAnyDate } from '../model/occurrences.js';
import { shownTitle, tintClass } from '../ui.js';

const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function searchItems(items, q) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return items.filter((it) => {
    const v = it.values;
    if (v.recurrence_id) return false;
    const hay = fold([v.title, v.location?.text, v.location?.place?.name, v.with, v.notes].filter(Boolean).join(' '));
    return words.every((w) => hay.includes(w));
  });
}

export function renderSearch(app, el) {
  const page = h('div.page');
  const q = h('input.search-in', { type: 'search', name: 'q', placeholder: t('search.ph'), aria: { label: t('search') }, autocomplete: 'off', enterkeyhint: 'search' });
  const results = h('div.group.results', { role: 'list', aria: { live: 'polite' } });
  const hint = h('p.foot', { text: t('search.hint') });
  page.append(h('div.page-h', null,
    h('button.ib', { type: 'button', aria: { label: t('back') }, on: { click: app.closePage } }, icon('back')),
    h('label.searchbox', null, icon('search', 's'), q)), hint, results);
  const today = app.today();
  let timer = null;
  const run = () => {
    clear(results);
    const all = [];
    for (const c of app.store.collections()) for (const d of app.store.live(c.id)) all.push({ colId: c.id, id: d.id, values: d.values });
    const found = searchItems(all, q.value).slice(0, 100);
    hint.hidden = !!q.value.trim();
    results.hidden = !q.value.trim();
    if (q.value.trim() && !found.length) results.append(h('p.empty', { text: t('search.none') }));
    for (const it of found) {
      const next = occurrences([it], today, today + 3 * 366, app.tz)[0] || occurrences([it], today - 5 * 366, today, app.tz).pop();
      const when = next ? capitalize(fmtDateShort(next.allDay ? next.startDay : Math.floor(next.startWall / 86400000))) : (hasAnyDate(it.values) ? '' : t('repeat.noDates'));
      const sub = [when, it.values.location?.text, app.store.collection(it.colId)?.name].filter(Boolean).join(' · ');
      results.append(h('button.row.res', { type: 'button', role: 'listitem', on: { click: () => app.newEvent({ colId: it.colId, docId: it.id }) } },
        h('span.ic.dotbox', { aria: { hidden: 'true' } }, h(`span.dot.${tintClass(app, it.colId)}`)), h('span.t', null, h('b', { text: shownTitle(it.values) }), h('small', { text: sub }))));
    }
  };
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 120); });
  el.append(page);
  requestAnimationFrame(() => q.focus());
  run();
}
