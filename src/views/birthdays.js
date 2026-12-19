// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// «Cumpleaños»: the next ones in order, with the age when the year is known.

import { h, icon } from '../dom.js';
import { t, fmtWeekday, fmtDayMonth, capitalize } from '../i18n.js';
import { ageIn, birthdayDate } from '../model/events.js';
import { dayOf, ymdFromDay } from '../ics/civil.js';
import { birthdayName, tintClass } from '../ui.js';
import { pickFiles } from './settings.js';

/** «La abuela» → «A»: the initial of the person, not of the article. */
function initial(name) {
  const n = name.replace(/^(la|el|los|las|mi|tu|the|my)\s+/i, '');
  return (n[0] || name[0] || '?').toLocaleUpperCase();
}

/** Every birthday with its next date on or after `today`. */
export function upcomingBirthdays(app, today) {
  const year = ymdFromDay(today).y;
  const out = [];
  for (const it of app.items()) {
    const v = it.values;
    if (v.kind !== 'birthday' || v.recurrence_id || v.status === 'cancelled') continue;
    let y = year;
    let d = dayOf(birthdayDate(v.start, y));
    if (d < today) { y++; d = dayOf(birthdayDate(v.start, y)); }
    if (d < dayOf(v.start)) { d = dayOf(v.start); y = ymdFromDay(d).y; }
    out.push({ it, day: d, inDays: d - today, age: ageIn(v.birth_year, y), name: birthdayName(v.title) });
  }
  return out.sort((a, b) => a.day - b.day || a.name.localeCompare(b.name));
}

export function renderBirthdays(app, el) {
  const today = app.today();
  const list = upcomingBirthdays(app, today);
  const page = h('div.page');
  page.append(h('div.page-h', null,
    h('button.ib', { type: 'button', aria: { label: t('back') }, on: { click: app.closePage } }, icon('back')),
    h('h1', { text: t('bday.title') }),
    h('button.ib', { type: 'button', aria: { label: t('bday.add') }, on: { click: () => app.newEvent({ kind: 'birthday' }) } }, icon('plus'))));
  const open = (b) => app.newEvent({ colId: b.it.colId, docId: b.it.id });
  const dateLine = (b) => [capitalize(`${fmtWeekday(b.day)} ${fmtDayMonth(b.day)}`), b.age != null ? t('bday.turnsShort', b.age) : null].filter(Boolean).join(' · ');
  const soon = list.filter((b) => b.inDays < 7);
  const later = list.filter((b) => b.inDays >= 7);
  if (soon.length) {
    page.append(h('h2.sec', { text: t('bday.week') }));
    const g = h('div.group.cards');
    for (const b of soon) {
      g.append(h('button.bcard', { type: 'button', on: { click: () => open(b) } },
        h(`span.av.${tintClass(app, b.it.colId)}`, { aria: { hidden: 'true' }, text: initial(b.name) }),
        h('span.t', null, h('b', { text: b.name }), h('small', { text: dateLine(b) }), h('small.ink', { text: t('bday.in', b.inDays) }))));
    }
    page.append(g);
  }
  if (later.length) {
    page.append(h('h2.sec', { text: t('bday.later') }));
    const g = h('div.group');
    for (const b of later) {
      g.append(h('button.row.brow', { type: 'button', on: { click: () => open(b) } },
        h('span.ic.lg.round.bday', { aria: { hidden: 'true' } }, icon('gift', 's')),
        h('span.t', null, h('b', { text: b.name }), h('small', { text: dateLine(b) })),
        h('span.tn', { text: t('bday.days', b.inDays) })));
    }
    page.append(g);
  }
  if (!list.length) page.append(h('p.empty', { text: t('bday.empty') }));
  page.append(h('div.group.spaced', null,
    h('button.row.action', { type: 'button', on: { click: () => pickFiles(app, '.vcf,text/vcard,text/x-vcard') } },
      h('span.ic.brass', { aria: { hidden: 'true' } }, icon('import', 's')),
      h('span.t', null, h('b', { text: t('bday.contacts') }), h('small.wrap', { text: t('bday.contactsHint') })))));
  el.append(page);
}
