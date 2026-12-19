// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// One sheet for events, appointments (citas) and birthdays; fields change with the kind.

import { h, icon, download, clear } from '../dom.js';
import { t, fmtTime, weekdayNames, currentLocale } from '../i18n.js';
import { openSheet, toast, switchEl, birthdayName } from '../ui.js';
import { checkEvent, blankEvent, DEFAULT_ALARMS, MAX, newUid, birthdayRule } from '../model/events.js';
import { valuesForOccurrence, hasAnyDate } from '../model/occurrences.js';
import { saveEvent, deleteEvent, apply, alarmKey } from '../model/series.js';
import { exportOne } from '../model/files.js';
import { writeICS, safeFileName } from '../ics/write.js';
import { PREFS } from '../store/store.js';
import { DAY_MS, fmtDay, dayOf, parseLocal, pad2, weekday, WEEKDAYS, ymdFromDay, wallOf, localOfWall, daysInMonth } from '../ics/civil.js';
import { zoneCity, isValidZone } from '../ics/tz.js';
import { openPicker } from './picker.js';
import { MAP_ORIGIN } from '../config.js';

const TIMED_ALARMS = [{ m: 0 }, { m: 5 }, { m: 10 }, { m: 15 }, { m: 30 }, { m: 60 }, { m: 120 }, { d: 1, t: '20:00' }, { m: 1440 }, { m: 2880 }, { m: 10080 }];
const ALLDAY_ALARMS = [{ d: 0, t: '09:00' }, { d: 1, t: '09:00' }, { d: 1, t: '20:00' }, { d: 2, t: '09:00' }, { d: 7, t: '09:00' }];

export function alarmLabel(a) {
  if (a.m != null) {
    const m = a.m;
    if (m === 0) return t('alarm.at');
    if (m % 10080 === 0) return t('alarm.week', m / 10080);
    if (m % 1440 === 0) return t('alarm.day', m / 1440);
    if (m % 60 === 0) return t('alarm.hour', m / 60);
    return t('alarm.min', m);
  }
  const time = fmtTime(wallOf(`1970-01-01T${a.t}`));
  if (a.d === 0) return t('alarm.sameDay', time);
  if (a.d === 1) return a.t >= '18:00' ? t('alarm.eve', time) : t('alarm.dayBefore', time);
  return t('alarm.daysBefore', a.d, time);
}

const PRESETS = ['none', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly', 'yearly', 'custom'];

function presetOf(rule, startWd) {
  if (!rule) return 'none';
  const { freq, interval = 1, byday, bymonthday, bymonth, bysetpos } = rule;
  if (bymonthday || bymonth || bysetpos) return 'custom';
  const days = byday || [];
  if (freq === 'DAILY' && interval === 1 && !days.length) return 'daily';
  if (freq === 'WEEKLY' && interval === 1 && days.join() === 'MO,TU,WE,TH,FR') return 'weekdays';
  const plain = !days.length || (days.length === 1 && days[0] === WEEKDAYS[startWd]);
  if (freq === 'WEEKLY' && interval === 1 && plain) return 'weekly';
  if (freq === 'WEEKLY' && interval === 2 && plain) return 'biweekly';
  if (freq === 'MONTHLY' && interval === 1 && !days.length) return 'monthly';
  if (freq === 'YEARLY' && interval === 1 && !days.length) return 'yearly';
  return 'custom';
}

function ruleOfPreset(p) {
  return {
    none: null, daily: { freq: 'DAILY' }, weekdays: { freq: 'WEEKLY', byday: ['MO', 'TU', 'WE', 'TH', 'FR'] },
    weekly: { freq: 'WEEKLY' }, biweekly: { freq: 'WEEKLY', interval: 2 }, monthly: { freq: 'MONTHLY' }, yearly: { freq: 'YEARLY' },
  }[p];
}

let zonesList = null;
function zones() {
  if (!zonesList) { try { zonesList = Intl.supportedValuesOf('timeZone'); } catch { zonesList = []; } }
  return zonesList;
}

function row(k, control, extra = null, cls = '') {
  return h(`label.row${cls ? `.${cls}` : ''}`, null, h('span.k', { text: k }), control, extra);
}

function input(attrs) {
  return h('input.v', { autocomplete: 'off', ...attrs });
}

/** Asks «Solo este / Este y los siguientes / Todos». Resolves to the scope or null. */
export function askScope(kind) {
  return new Promise((resolve) => {
    let answer = null;
    openSheet({
      label: t(kind === 'delete' ? 'scope.delete' : 'scope.edit'), cls: 'peek scope',
      onClose: () => resolve(answer),
      build(dlg, close) {
        const pick = (s) => () => { answer = s; close(); };
        dlg.append(h('div.sheet-body.ask', null,
          h('h2', { text: t(kind === 'delete' ? 'scope.delete' : 'scope.edit') }),
          h('p.note', { text: t(kind === 'delete' ? 'scope.deleteBody' : 'scope.editBody') }),
          h('div.stack', null,
            h('button.btn.ghost.wide', { type: 'button', on: { click: pick('one') } }, t('scope.one')),
            h('button.btn.ghost.wide', { type: 'button', on: { click: pick('following') } }, t('scope.following')),
            h('button.btn.ghost.wide', { type: 'button', on: { click: pick('all') } }, t('scope.all')),
            h('button.btn.text.wide', { type: 'button', on: { click: close } }, t('cancel')))));
      },
    });
  });
}

export function confirmSheet(text, yes) {
  return new Promise((resolve) => {
    let answer = false;
    openSheet({
      label: text, cls: 'peek scope', onClose: () => resolve(answer),
      build(dlg, close) {
        dlg.append(h('div.sheet-body.ask', null, h('h2', { text }),
          h('div.pair', null,
            h('button.btn.ghost.wide', { type: 'button', on: { click: close } }, t('cancel')),
            h('button.btn.wide.danger', { type: 'button', on: { click: () => { answer = true; close(); } } }, yes))));
      },
    });
  });
}

export function openEditor(app, opts = {}) {
  const store = app.store;
  const occ = opts.occ || null;
  let existing = null;
  let v;
  let alarms;
  if (occ) {
    v = valuesForOccurrence(occ);
    existing = { colId: occ.colId, docId: occ.docId, masterId: occ.masterId, rid: occ.rid, master: occ.master, occStart: v.start };
    alarms = store.get(PREFS, alarmKey(occ.colId, occ.docId))?.list || store.get(PREFS, alarmKey(occ.colId, occ.masterId))?.list || [];
  } else if (opts.docId) {
    v = { ...store.get(opts.colId, opts.docId) };
    existing = { colId: opts.colId, docId: opts.docId, masterId: opts.docId, rid: null, master: v, occStart: v.start };
    alarms = store.get(PREFS, alarmKey(opts.colId, opts.docId))?.list || [];
  } else {
    const kind = opts.kind || 'event';
    v = blankEvent(kind);
    const today = app.today();
    const day = opts.day ?? today;
    if (opts.allDay || kind === 'birthday') {
      v.all_day = true;
      v.start = fmtDay(day);
    } else {
      let min = opts.minutes;
      if (min == null) {
        const now = app.nowWall() - today * DAY_MS;
        min = day === today ? Math.min(23 * 60, Math.ceil((now / 60000 + 1) / 60) * 60) : 9 * 60;
      }
      v.start = `${fmtDay(day)}T${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;
      v.end = localOfWall(wallOf(v.start) + 3600000);
      v.tz = app.tz;
    }
    alarms = [...DEFAULT_ALARMS[kind]];
  }
  let colId = existing ? existing.colId : (v.kind === 'birthday' ? app.birthdaysCol()?.id : null) || app.defaultCol();
  const initial = JSON.stringify({ v, alarms, colId });
  let alarmsTouched = false;

  openSheet({
    label: t(`sheet.${existing ? 'edit' : 'new'}.${v.kind}`), cls: 'tall editor',
    build(dlg, close) {
      const form = h('form.edit', { novalidate: true });
      const titleEl = h('h2', { id: 'sheet-title' });
      const submit = h('button.btn.text.go', { type: 'submit' }, t(existing ? 'save' : 'add'));
      form.append(h('div.sheet-nav', null, h('button.btn.text', { type: 'button', on: { click: close } }, t('cancel')), titleEl, submit));
      const body = h('div.sheet-body');
      form.append(body);
      dlg.append(form);
      dlg.setAttribute('aria-labelledby', 'sheet-title');

      const err = h('p.err', { role: 'alert' });
      const fields = {};

      const kindSeg = h('div.seg.kinds', { role: 'group', aria: { label: t('kind.event') } });
      for (const k of ['event', 'appointment', 'birthday']) {
        kindSeg.append(h('button', { type: 'button', data: { kind: k }, on: { click: () => switchKind(k) } }, t(`kind.${k}`)));
      }

      function switchKind(k) {
        if (k === v.kind) return;
        collect();
        const was = v.kind;
        v.kind = k;
        if (k === 'birthday') {
          v.all_day = true;
          if (v.start) v.start = v.start.slice(0, 10);
          v.end = null;
          v.rrule = birthdayRule(v.start || fmtDay(app.today()));
          const bc = app.birthdaysCol();
          if (bc && !existing) colId = bc.id;
        } else if (was === 'birthday') {
          v.rrule = null;
          if (!existing) colId = app.defaultCol();
        }
        if (!alarmsTouched && !existing) alarms = [...DEFAULT_ALARMS[k]];
        build();
      }

      function collect() {
        if (fields.title) v.title = fields.title.value;
        if (fields.name) v.title = fields.name.value;
        if (fields.with) v.with = fields.with.value || null;
        if (fields.where) {
          const text = fields.where.value.trim();
          const place = v.location?.place || null;
          v.location = text || place ? { ...(text ? { text } : {}), ...(place ? { place } : {}) } : null;
        }
        if (fields.notes) v.notes = fields.notes.value || null;
        if (fields.bday) {
          const d = +fields.bday.day.value, m = +fields.bday.month.value;
          const yr = fields.bday.year.value.trim();
          const y = /^\d{4}$/.test(yr) ? +yr : null;
          const keepYear = parseLocal(v.start)?.y || ymdFromDay(app.today()).y;
          const year = y || (v.birth_year ? ymdFromDay(app.today()).y : keepYear);
          const dd = Math.min(d, m === 2 ? 29 : daysInMonth(2024, m));
          v.start = `${year}-${pad2(m)}-${pad2(dd)}`;
          if (m === 2 && dd === 29 && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))) v.start = `2024-02-29`;
          v.birth_year = y;
          v.all_day = true;
        } else if (fields.sDate) {
          const sd = fields.sDate.value, ed = fields.eDate.value || sd;
          if (v.all_day) {
            v.start = sd;
            v.end = ed && ed > sd ? fmtDay(dayOf(ed) + 1) : null;
          } else {
            v.start = sd && fields.sTime.value ? `${sd}T${fields.sTime.value}` : sd;
            v.end = ed && fields.eTime.value ? `${ed}T${fields.eTime.value}` : null;
          }
        }
        if (fields.repeat) v.rrule = fields.repeat();
      }

      function build() {
        clear(body);
        for (const k of Object.keys(fields)) delete fields[k];
        titleEl.textContent = t(`sheet.${existing ? 'edit' : 'new'}.${v.kind}`);
        for (const b of kindSeg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.kind === v.kind));
        if (!existing || existing.rid == null) body.append(kindSeg);
        body.append(err);

        // What, with whom, where.
        if (v.kind === 'birthday') {
          fields.name = input({ name: 'title', value: v.kind === 'birthday' ? birthdayName(v.title) : v.title, placeholder: t('ph.name'), maxlength: MAX.title, required: true, enterkeyhint: 'next' });
          const p = parseLocal(v.start) || parseLocal(fmtDay(app.today()));
          const daySel = h('select.v', { name: 'bday-day', aria: { label: t('f.day') } });
          for (let i = 1; i <= 31; i++) daySel.append(h('option', { value: i, selected: i === p.d }, String(i)));
          const monSel = h('select.v', { name: 'bday-month', aria: { label: t('f.month') } });
          const mf = new Intl.DateTimeFormat(currentLocale(), { month: 'long', timeZone: 'UTC' });
          for (let i = 1; i <= 12; i++) monSel.append(h('option', { value: i, selected: i === p.m }, mf.format(new Date(Date.UTC(2024, i - 1, 1)))));
          const yearIn = input({ name: 'bday-year', inputmode: 'numeric', pattern: '[0-9]{4}', maxlength: 4, placeholder: t('f.yearHint'), value: v.birth_year ? String(v.birth_year) : '' });
          fields.bday = { day: daySel, month: monSel, year: yearIn };
          body.append(h('div.group', null,
            row(t('f.name'), fields.name),
            h('div.row', null, h('span.k', { id: 'bday-k', text: t('f.day') }), h('span.v.pair-sel', { role: 'group', aria: { labelledby: 'bday-k' } }, daySel, monSel)),
            row(t('f.year'), yearIn)));
        } else {
          fields.title = input({ name: 'title', value: v.title, placeholder: t(v.kind === 'appointment' ? 'ph.titleAppointment' : 'ph.title'), maxlength: MAX.title, required: true, enterkeyhint: 'next' });
          const rows = [row(t('f.title'), fields.title)];
          if (v.kind === 'appointment') {
            fields.with = input({ name: 'with', value: v.with || '', placeholder: t('ph.with'), maxlength: MAX.text });
            rows.push(row(t('f.with'), fields.with));
          }
          fields.where = input({ name: 'where', value: v.location?.text || '', placeholder: t('ph.where'), maxlength: MAX.text });
          rows.push(h('div.row.start', null, h('label.k', { for: 'f-where', text: t('f.where') }), h('div.v.col', null, fields.where, placeLine())));
          fields.where.id = 'f-where';
          body.append(h('div.group', null, ...rows));
        }

        // When.
        if (v.kind !== 'birthday') {
          const sp = parseLocal(v.start) || parseLocal(fmtDay(app.today()));
          const ep = v.end ? parseLocal(v.end) : null;
          const sDate = fmtDay(dayOf(v.start.slice(0, 10)));
          let eDate = sDate;
          if (ep) eDate = v.all_day ? fmtDay(dayOf(v.end) - 1) : v.end.slice(0, 10);
          fields.sDate = input({ type: 'date', name: 'start-date', value: sDate, aria: { label: `${t('f.start')}, ${t('f.date')}` }, required: true });
          fields.sTime = input({ type: 'time', name: 'start-time', value: `${pad2(sp.hh)}:${pad2(sp.mm)}`, step: 300, aria: { label: `${t('f.start')}, ${t('f.time')}` }, hidden: v.all_day });
          fields.eDate = input({ type: 'date', name: 'end-date', value: eDate, aria: { label: `${t('f.end')}, ${t('f.date')}` } });
          fields.eTime = input({ type: 'time', name: 'end-time', value: ep && !v.all_day ? `${pad2(ep.hh)}:${pad2(ep.mm)}` : (v.all_day ? '' : localOfWall(wallOf(v.start) + 3600000).slice(11, 16)), step: 300, aria: { label: `${t('f.end')}, ${t('f.time')}` }, hidden: v.all_day });
          let lastStart = wallOf(v.start);
          const keepDuration = () => {
            collect();
            const ns = wallOf(v.start);
            if (Number.isFinite(ns) && Number.isFinite(lastStart) && v.end) {
              const ne = wallOf(v.end) + (ns - lastStart);
              const nl = localOfWall(ne, v.all_day);
              fields.eDate.value = v.all_day ? fmtDay(dayOf(nl) - 1) : nl.slice(0, 10);
              if (!v.all_day) fields.eTime.value = nl.slice(11, 16);
              collect();
            }
            lastStart = ns;
          };
          fields.sDate.addEventListener('change', keepDuration);
          fields.sTime.addEventListener('change', keepDuration);
          const sw = switchEl(v.all_day, t('f.allday'), (on) => {
            collect();
            v.all_day = on;
            if (on) { v.start = v.start.slice(0, 10); v.end = null; v.tz = null; alarms = alarms.filter((a) => a.d != null); }
            else {
              v.start = `${v.start.slice(0, 10)}T09:00`; v.end = `${v.start.slice(0, 10)}T10:00`; v.tz = app.tz;
              alarms = alarms.filter((a) => a.m != null || a.t >= '18:00');
            }
            build();
          });
          const timeRows = [
            h('div.row', null, h('span.k.ink', { id: 'allday-k', text: t('f.allday') }), h('span.grow'), sw),
            h('div.row', null, h('span.k', { text: t('f.start') }), h('span.v.dt', null, fields.sDate, fields.sTime)),
            h('div.row', null, h('span.k', { text: t('f.end') }), h('span.v.dt', null, fields.eDate, fields.eTime)),
          ];
          sw.setAttribute('aria-labelledby', 'allday-k');
          if (!v.all_day) timeRows.push(zoneRow());
          timeRows.push(...repeatRows());
          body.append(h('div.group', null, ...timeRows));
        } else {
          fields.repeat = () => birthdayRule(v.start);
        }
        if (v.x?.rule) body.append(h('p.foot', { text: t('repeat.simplified') }));
        const probe = { ...v };
        if (probe.rrule && parseLocal(probe.start) && !hasAnyDate(probe)) body.append(h('p.foot.warn', { text: t('repeat.noDates') }));

        // Reminders.
        body.append(h('h3.sec', { id: 'alarms-h', text: t('alarms') }));
        body.append(alarmsGroup());
        body.append(h('p.foot', null, t('alarm.line'), notifyNote()));
        const notify = notifyLine();
        if (notify) body.append(notify);
        body.append(h('button.row-btn', { type: 'button', on: { click: otherCalendar } }, icon('calplus', 's'),
          h('span', null, h('b', { text: t('alarm.other') }), h('small', { text: t('alarm.otherHint') }))));

        // Calendar and notes.
        const calSel = h('select.v', { name: 'calendar', aria: { label: t('f.calendar') } });
        for (const c of store.collections()) calSel.append(h('option', { value: c.id, selected: c.id === colId }, c.name));
        const dot = h(`span.dot.t${store.collection(colId)?.color ?? 0}`);
        calSel.addEventListener('change', () => { colId = calSel.value; dot.className = `dot t${store.collection(colId)?.color ?? 0}`; });
        if (existing?.rid && existing.colId) calSel.disabled = true;
        fields.notes = h('textarea.v', { name: 'notes', rows: 2, maxlength: MAX.notes, placeholder: t('ph.notes') });
        fields.notes.value = v.notes || '';
        body.append(h('div.group', null,
          h('label.row', null, h('span.k', { text: t('f.calendar') }), h('span.v.sel', null, dot, calSel)),
          h('label.row.start', null, h('span.k', { text: t('f.notes') }), fields.notes)));

        if (existing) {
          body.append(h('button.btn.text.danger.del', { type: 'button', on: { click: remove } }, icon('trash', 's'), t('delete.event')));
        }
      }

      function placeLine() {
        const line = h('span.placeline');
        const p = v.location?.place;
        if (p) {
          const href = `${MAP_ORIGIN}/#p=${p.lat_e7},${p.lon_e7}${p.name ? `,${encodeURIComponent(p.name.slice(0, 80))}` : ''}`;
          line.append(h('span.placechip', null, icon('pin', 'xs'), h('span', { text: p.name || t('map.point') }),
            h('button.ib.xs', { type: 'button', aria: { label: t('map.remove') }, on: { click: () => { collect(); v.location = v.location?.text ? { text: v.location.text } : null; build(); } } }, icon('x', 'xs'))));
          line.append(h('a.linkbtn', { href, target: '_blank', rel: 'noopener noreferrer' }, icon('map', 'xs'), t('map.view')));
        }
        line.append(h('button.linkbtn', { type: 'button', on: { click: pickPlace } }, icon('map', 'xs'), t('map.pick')));
        return line;
      }

      function pickPlace() {
        collect();
        openPicker(app, (place) => {
          collect();
          const text = v.location?.text || place.name || '';
          v.location = { ...(text ? { text } : {}), place };
          build();
        });
      }

      function zoneRow() {
        const zone = v.tz || null;
        // The device's own zone needs no row; another zone (a trip, an import) is shown.
        if (!zone || zone === app.tz) {
          const more = h('button.linkbtn.zone', { type: 'button' }, icon('globe', 'xs'), t('zone.other'));
          const holder = h('div.row.quiet', null, more);
          more.addEventListener('click', () => { collect(); v.tz = v.tz || app.tz; const r = zoneRow2(); holder.replaceWith(r); r.querySelector('button')?.click(); });
          return holder;
        }
        return zoneRow2();
      }

      function zoneRow2() {
        const zone = v.tz || null;
        const label = zone ? zoneCity(zone) : t('zone.device', zoneCity(app.tz));
        const out = h('div.row', null, h('span.k', { text: t('f.tz') }));
        const show = h('button.v.linkish', { type: 'button', aria: { label: `${t('f.tz')}: ${label}` } }, label);
        show.addEventListener('click', () => {
          collect();
          const sel = h('select.v', { name: 'tz', aria: { label: t('f.tz') } });
          const list = zones();
          if (zone && !list.includes(zone)) list.unshift(zone);
          for (const z of list) sel.append(h('option', { value: z, selected: z === (zone || app.tz) }, z.replace(/_/g, ' ')));
          sel.addEventListener('change', () => { if (isValidZone(sel.value)) v.tz = sel.value; });
          show.replaceWith(sel);
          sel.focus();
        });
        out.append(show);
        return out;
      }

      function repeatRows() {
        // The start date may change after this is drawn: read it when it matters.
        const startDay = () => dayOf((fields.sDate?.value || v.start).slice(0, 10));
        const startWdNow = () => weekday(startDay());
        const startWd = startWdNow();
        let rule = v.rrule ? { ...v.rrule } : null;
        let preset = presetOf(rule, startWd);
        const sel = h('select.v', { name: 'repeat', aria: { label: t('f.repeat') } });
        for (const p of PRESETS) sel.append(h('option', { value: p, selected: p === preset }, t(`repeat.${p}`)));
        const custom = h('div.custom');
        const ends = h('div.row', { hidden: !rule });
        const endSel = h('select.v', { name: 'repeat-ends', aria: { label: t('repeat.ends') } },
          h('option', { value: 'never' }, t('repeat.never')), h('option', { value: 'until' }, t('repeat.until')), h('option', { value: 'count' }, t('repeat.count')));
        const untilIn = input({ type: 'date', name: 'repeat-until', aria: { label: t('repeat.until') } });
        const countIn = input({ type: 'number', name: 'repeat-count', min: 1, max: 999, value: 10, inputmode: 'numeric', aria: { label: t('repeat.count') } });
        endSel.value = rule?.count ? 'count' : rule?.until ? 'until' : 'never';
        untilIn.value = rule?.until ? rule.until.slice(0, 10) : fmtDay(startDay() + 90);
        if (rule?.count) countIn.value = String(rule.count);
        const syncEnds = () => { untilIn.hidden = endSel.value !== 'until'; countIn.hidden = endSel.value !== 'count'; };
        endSel.addEventListener('change', syncEnds);
        syncEnds();
        ends.append(h('span.k', { text: t('repeat.ends') }), h('span.v.dt', null, endSel, untilIn, countIn));

        const drawCustom = () => {
          clear(custom);
          custom.hidden = preset !== 'custom';
          if (preset !== 'custom') return;
          if (!rule) rule = { freq: 'WEEKLY', byday: [WEEKDAYS[startWdNow()]] };
          const n = h('input.v.num', { type: 'number', name: 'repeat-interval', min: 1, max: 99, value: rule.interval || 1, inputmode: 'numeric', aria: { label: t('repeat.every') } });
          const unit = h('select.v', { name: 'repeat-freq', aria: { label: t('f.repeat') } });
          for (const f of ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']) unit.append(h('option', { value: f, selected: f === rule.freq }, t(`unit.${f}`, 2)));
          n.addEventListener('change', () => { rule.interval = Math.max(1, Math.min(99, +n.value || 1)); });
          unit.addEventListener('change', () => { rule = { freq: unit.value, interval: rule.interval }; if (unit.value === 'WEEKLY') rule.byday = [WEEKDAYS[startWdNow()]]; drawCustom(); });
          custom.append(h('div.row', null, h('span.k', { text: t('repeat.every') }), h('span.v.dt', null, n, unit)));
          if (rule.freq === 'WEEKLY') {
            const names = weekdayNames('short');
            const order = Array.from({ length: 7 }, (_, i) => WEEKDAYS[(weekdayStart() + i) % 7]);
            const days = h('div.wdays', { role: 'group', aria: { label: t('repeat.on') } });
            order.forEach((code, i) => {
              const on = (rule.byday || []).includes(code);
              days.append(h('button.wd', { type: 'button', aria: { pressed: String(on), label: names[i] }, on: { click: (e) => {
                const set = new Set(rule.byday || []);
                if (set.has(code)) set.delete(code); else set.add(code);
                if (!set.size) set.add(WEEKDAYS[startWdNow()]);
                rule.byday = WEEKDAYS.filter((w) => set.has(w));
                e.currentTarget.setAttribute('aria-pressed', String(set.has(code)));
              } } }, names[i].slice(0, 2)));
            });
            custom.append(h('div.row', null, h('span.k', { text: t('repeat.on') }), days));
          } else if (rule.freq === 'MONTHLY') {
            const sd = ymdFromDay(startDay());
            const wdNow = startWdNow();
            const dim = daysInMonth(sd.y, sd.m);
            const nth = Math.ceil(sd.d / 7);
            const isLast = sd.d + 7 > dim;
            const wdName = new Intl.DateTimeFormat(currentLocale(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(startDay() * DAY_MS));
            const by = h('select.v', { name: 'repeat-monthly', aria: { label: t('repeat.monthlyBy') } },
              h('option', { value: 'day' }, t('repeat.byMonthday', sd.d)),
              nth <= 4 ? h('option', { value: 'nth' }, t('repeat.byNth', t(`nth.${nth}`), wdName)) : null,
              isLast ? h('option', { value: 'last' }, t('repeat.byNth', t('nth.-1'), wdName)) : null);
            by.value = rule.byday?.[0]?.startsWith('-1') ? 'last' : rule.byday?.length ? 'nth' : 'day';
            by.addEventListener('change', () => {
              delete rule.byday; delete rule.bymonthday;
              if (by.value === 'nth') rule.byday = [`${nth}${WEEKDAYS[wdNow]}`];
              if (by.value === 'last') rule.byday = [`-1${WEEKDAYS[wdNow]}`];
            });
            custom.append(h('div.row', null, h('span.k', { text: t('repeat.monthlyBy') }), by));
          }
        };
        sel.addEventListener('change', () => {
          preset = sel.value;
          const wd = startWdNow();
          rule = preset === 'custom' ? (rule && presetOf(rule, wd) === 'custom' ? rule : { ...(ruleOfPreset(presetOf(rule, wd)) || { freq: 'WEEKLY', byday: [WEEKDAYS[wd]] }) }) : (ruleOfPreset(preset) ? { ...ruleOfPreset(preset) } : null);
          if (preset === 'custom' && rule.freq === 'WEEKLY' && !rule.byday) rule.byday = [WEEKDAYS[wd]];
          ends.hidden = !rule;
          drawCustom();
        });
        drawCustom();
        fields.repeat = () => {
          if (!rule) return null;
          const r = { ...rule };
          delete r.count; delete r.until;
          if (r.interval === 1) delete r.interval;
          if (endSel.value === 'count') r.count = Math.max(1, Math.min(9999, +countIn.value || 1));
          if (endSel.value === 'until' && untilIn.value) r.until = untilIn.value;
          return r;
        };
        return [h('div.row', null, h('span.k', { text: t('f.repeat') }), sel), custom, ends];
      }

      function alarmsGroup() {
        const g = h('div.group', { role: 'list', aria: { labelledby: 'alarms-h' } });
        alarms.forEach((a, i) => {
          g.append(h('div.row', { role: 'listitem' }, icon('bell', 's muted'), h('span.v.l', { text: alarmLabel(a) }),
            h('button.ib.xs', { type: 'button', aria: { label: `${t('alarm.remove')}: ${alarmLabel(a)}` }, on: { click: () => { collect(); alarms.splice(i, 1); alarmsTouched = true; build(); } } }, icon('x', 'xs'))));
        });
        if (alarms.length < 3) {
          const opts = v.all_day ? ALLDAY_ALARMS : TIMED_ALARMS;
          const sel = h('select.v.add', { name: 'alarm-add', aria: { label: t('alarm.add') } }, h('option', { value: '' }, t('alarm.add')));
          opts.forEach((a, i) => { if (!alarms.some((x) => JSON.stringify(x) === JSON.stringify(a))) sel.append(h('option', { value: String(i) }, alarmLabel(a))); });
          sel.addEventListener('change', () => {
            if (sel.value === '') return;
            collect();
            alarms.push(opts[+sel.value]);
            alarmsTouched = true;
            build();
            body.querySelector('select[name="alarm-add"]')?.focus();
          });
          g.append(h('div.row', { role: 'listitem' }, icon('plus', 's muted'), sel));
        }
        return g;
      }

      function notifyNote() {
        if (!('Notification' in window)) return null;
        if (Notification.permission === 'granted') return ` ${t('alarm.notifyOn')}`;
        if (Notification.permission === 'denied') return ` ${t('alarm.notifyBlocked')}`;
        return null;
      }

      function notifyLine() {
        if (!('Notification' in window) || Notification.permission !== 'default') return null;
        return h('button.linkbtn.notify', { type: 'button', on: { click: async (e) => {
          const b = e.currentTarget;
          try { await Notification.requestPermission(); } catch { /* ignored */ }
          b.replaceWith(h('p.foot', { text: Notification.permission === 'granted' ? t('alarm.notifyOn') : t('alarm.notifyBlocked') }));
        } } }, icon('bell', 'xs'), t('alarm.notify'));
      }

      function otherCalendar() {
        collect();
        let file;
        if (existing && JSON.stringify(v) === JSON.stringify(JSON.parse(initial).v)) file = exportOne(store, existing.colId, existing.docId);
        if (!file) {
          const { values } = checkEvent({ ...v, uid: v.uid || newUid() });
          const { x, ...vals } = values;
          file = { fileName: `${safeFileName(vals.title, 'evento')}.ics`, text: writeICS({ name: null, events: [{ values: vals, x, alarms }], method: 'PUBLISH' }) };
        }
        download(file.fileName, file.text, 'text/calendar');
      }

      async function remove() {
        let scope = 'all';
        const repeating = existing.rid && (existing.master?.rrule || existing.master?.rdates?.length);
        if (repeating) {
          scope = await askScope('delete');
          if (!scope) return;
        } else if (!(await confirmSheet(t('delete.sure', v.title), t('delete')))) return;
        const res = await deleteEvent({ store, colId: existing.colId, docId: existing.docId, masterId: existing.masterId, rid: existing.rid, scope });
        await apply(store, res);
        close();
        toast(t('toast.deleted'));
      }

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        collect();
        const { values, errors } = checkEvent({ ...v });
        err.textContent = '';
        if (errors.length) {
          const first = errors[0];
          err.textContent = first === 'title' ? t(v.kind === 'birthday' ? 'err.name' : 'err.title') : first === 'end' ? t('err.end') : t('err.start');
          (first === 'title' ? (fields.title || fields.name) : first === 'end' ? fields.eDate : fields.sDate)?.focus();
          return;
        }
        const now = JSON.stringify({ v, alarms, colId });
        if (existing && now === initial) { close(); return; }
        if (existing && JSON.stringify(v) === JSON.stringify(JSON.parse(initial).v) && colId === existing.colId) {
          // Only the reminders changed: they are this person's, never part of the event.
          const key = existing.rid && !v.recurrence_id ? existing.masterId : existing.docId;
          await store.write(PREFS, [{ doc: alarmKey(existing.colId, key), set: { list: alarms } }]);
          close();
          toast(t('toast.saved'));
          return;
        }
        let scope = 'all';
        const repeating = existing && existing.rid && (existing.master?.rrule || existing.master?.rdates?.length) && !v.recurrence_id;
        if (repeating) {
          scope = await askScope('edit');
          if (!scope) return;
        } else if (existing?.rid && v.recurrence_id) scope = 'one';
        const res = await saveEvent({
          store, colId: existing ? existing.colId : colId, targetColId: colId, docId: existing?.docId, masterId: existing?.masterId,
          master: existing?.master, rid: existing?.rid, occStart: existing?.occStart, scope, edited: values, alarms,
        });
        if (res.errors) return;
        await apply(store, res);
        if (!existing) await store.setMeta('lastCol', colId);
        close();
        toast(t('toast.saved'));
      });

      build();
      requestAnimationFrame(() => { if (!existing) (fields.title || fields.name)?.focus(); });
    },
  });
}

function weekdayStart() {
  // Display order of weekday toggles follows the locale's week (Monday first in Spain).
  const first = weekdayNames('long')[0];
  const monday = new Intl.DateTimeFormat(currentLocale(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(4 * DAY_MS));
  return first === monday ? 0 : 6;
}


