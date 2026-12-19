// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Ajustes, «Importar o exportar», the import sheet and a calendar's own sheet.

import { h, icon, download } from '../dom.js';
import { t, currentLang, fmtFullYear, fmtDayMonth } from '../i18n.js';
import { openSheet, sheetHead, toast, switchEl } from '../ui.js';
import { readFiles, summary, applyImport, applyBirthdays, fitCheck, calendarNameFor, exportCalendar } from '../model/files.js';
import { LIMITS } from '../ics/parse.js';
import { PREFS, META_DOC } from '../store/store.js';
import { confirmSheet } from './editor.js';
import { DAY_MS } from '../ics/civil.js';
import { utcToWall } from '../ics/tz.js';
import { SITE, VERSION } from '../config.js';

// ---------- Files in ----------

/** Opens the system file picker and then the import sheet. */
export function pickFiles(app, accept = '.ics,.zip,.vcf,text/calendar,text/vcard,text/x-vcard,application/zip') {
  const inp = h('input', { type: 'file', accept, hidden: true, name: 'import-file' });
  inp.addEventListener('change', async () => {
    const files = [...inp.files];
    inp.remove();
    if (!files.length) return;
    const list = [];
    for (const f of files) {
      if (f.size > LIMITS.fileBytes) { openImport(app, { calendars: [], people: [], vcfStats: null, errors: [{ file: f.name, reason: 'tooBig' }], fileName: f.name }); return; }
      list.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
    }
    const read = await readFiles(list, { deviceTz: app.tz });
    openImport(app, read);
  });
  document.body.append(inp);
  inp.click();
}

function line(iconName, text, sub = null) {
  return h('div.row', null, iconName ? icon(iconName, 's muted') : null, h('span.t', null, h('b.plain.wrap', { text }), sub ? h('small.wrap', { text: sub }) : null));
}

export function openImport(app, read) {
  const store = app.store;
  const isVcf = read.people.length > 0 || (read.vcfStats && !read.calendars.length);
  openSheet({
    label: t(isVcf ? 'imp.bdays' : 'imp.title'), cls: 'tall import',
    build(dlg, close) {
      dlg.append(h('div.handle'), sheetHead(t(isVcf ? 'imp.bdays' : 'imp.title'), close));
      const body = h('div.sheet-body');
      const foot = h('div.sheet-foot');
      dlg.append(body, foot);
      const fileName = read.fileName || read.calendars[0]?.fileName || '';
      const problems = read.errors.map((e) => t(`imp.${e.reason}`));

      if (isVcf) {
        const people = read.people;
        const checks = people.map(() => true);
        const g = h('div.group', { role: 'group', aria: { label: t('imp.bdays') } });
        people.forEach((p, i) => {
          const date = fmtDayMonth(Math.floor(Date.UTC(2024, p.month - 1, p.day) / DAY_MS));
          const cb = h('input.chkbox', { type: 'checkbox', checked: true, name: `bday-${i}` });
          cb.addEventListener('change', () => { checks[i] = cb.checked; go.textContent = t('imp.goN', checks.filter(Boolean).length); go.disabled = !checks.some(Boolean); });
          g.append(h('label.row', null, cb, h('span.t', null, h('b', { text: p.name }), h('small', { text: [date, p.year ? String(p.year) : null].filter(Boolean).join(' · ') }))));
        });
        body.append(h('div.group', null, h('div.row.file', null, h('span.ic.lg', { aria: { hidden: 'true' } }, icon('file')), h('span.t', null, h('b', { text: fileName }), h('small', { text: t('vcf.into') })))));
        if (people.length) body.append(h('h3.sec', { text: t('imp.birthdays', people.length) }), g);
        else body.append(h('p.empty', { text: t('vcf.none') }));
        const dropped = [];
        if (read.vcfStats?.withoutBirthday) dropped.push(line(null, t('vcf.noBday', read.vcfStats.withoutBirthday)));
        for (const p of problems) dropped.push(line(null, p));
        body.append(h('h3.sec', { text: t('imp.dropped') }), h('div.group', null, ...dropped, line(null, t('vcf.only'))));
        const go = h('button.btn.wide', { type: 'button', disabled: !people.length }, t('imp.goN', people.length));
        go.addEventListener('click', async () => {
          go.disabled = true;
          const col = app.birthdaysCol()?.id || await store.createCollection({ name: t('cal.birthdays'), color: 1, kind: 'birthdays' });
          const res = await applyBirthdays(store, people.filter((_, i) => checks[i]), col);
          close();
          toast(res.added ? t('imp.doneBdays', res.added) : t('imp.doneNone'));
        });
        foot.append(go);
        return;
      }

      const s = summary(read);
      const nothing = !read.calendars.length || !s.events;
      body.append(h('div.group.lines', null,
        h('div.row.file', null, h('span.ic.lg', { aria: { hidden: 'true' } }, icon('file')), h('span.t', null, h('b', { text: fileName }), h('small', { text: t('imp.brings') }))),
        read.calendars.length > 1 ? line('cal', t('imp.calendars', read.calendars.length), read.calendars.map((c) => calendarNameFor(c, t('cal.imported'))).join(', ')) : null,
        line('cal', t('imp.events', s.events)),
        s.repeating ? line('repeat', t('imp.repeat', s.repeating)) : null,
        s.minYear ? line('clock', t('imp.range', s.minYear, s.maxYear)) : null,
        s.birthdays ? line('gift', t('imp.birthdays', s.birthdays)) : null));

      const dropped = [];
      const add = (n, key, subKey) => { if (n) dropped.push(line(null, t(key, n), subKey ? t(subKey) : null)); };
      add(s.emails, 'imp.emails', 'imp.emailsSub');
      add(s.tasks, 'imp.tasks', 'imp.tasksSub');
      add(s.journals, 'imp.journals', 'imp.tasksSub');
      add(s.freebusy, 'imp.freebusy', 'imp.tasksSub');
      add(s.simplified, 'imp.simplified', 'imp.simplifiedSub');
      add(s.endsFixed, 'imp.ends', 'imp.endsSub');
      add(s.shortened, 'imp.shortened');
      add(s.unknownZones, 'imp.zones', 'imp.zonesSub');
      add(s.approxZones, 'imp.approx');
      for (const p of problems) dropped.push(line(null, p));
      body.append(h('h3.sec', { text: t('imp.dropped') }), h('div.group', null, ...(dropped.length ? dropped : [line(null, t('imp.nothingDropped'))])));

      // Where.
      const own = store.collections().filter((c) => store.get(c.id, META_DOC)?.kind !== 'birthdays');
      let mode = 'new';
      const newName = read.calendars.length === 1 ? t('imp.new', calendarNameFor(read.calendars[0], t('cal.imported'))) : t('imp.newMany');
      const rNew = h('input.radio', { type: 'radio', name: 'imp-where', value: 'new', checked: true });
      const rOld = h('input.radio', { type: 'radio', name: 'imp-where', value: 'existing' });
      const sel = h('select.v', { name: 'imp-target', aria: { label: t('imp.existing') } });
      for (const c of own) sel.append(h('option', { value: c.id }, c.name));
      sel.disabled = true;
      const sync = () => { mode = rOld.checked ? 'existing' : 'new'; sel.disabled = mode !== 'existing'; check(); };
      rNew.addEventListener('change', sync);
      rOld.addEventListener('change', sync);
      sel.addEventListener('change', () => check());
      body.append(h('h3.sec', { text: t('imp.where') }), h('div.group', { role: 'radiogroup', aria: { label: t('imp.where') } },
        h('label.row', null, rNew, h('span.t', null, h('b.wrap', { text: newName }))),
        own.length ? h('label.row', null, rOld, h('span.t', null, h('b', { text: t('imp.existing') })), sel) : null));
      body.append(h('p.foot', { text: t('imp.same') }));
      const warn = h('p.foot.warn', { role: 'alert' });
      body.append(warn);
      const go = h('button.btn.wide', { type: 'button' }, t('imp.go'));
      function check() {
        warn.textContent = '';
        let bad = nothing;
        if (s.tooMany) { warn.textContent = t('imp.tooMany', s.events); bad = true; }
        else if (fitCheck(store, read, { mode, colId: sel.value })) { warn.textContent = t('imp.wontFit'); bad = true; }
        else if (nothing && !problems.length) warn.textContent = t('imp.empty');
        go.disabled = bad;
      }
      check();
      go.addEventListener('click', async () => {
        go.disabled = true;
        const res = await applyImport(store, read, { mode, colId: sel.value, fallbackName: t('cal.imported'), nextColor: () => app.nextColor() });
        close();
        toast(res.added + res.updated ? t('imp.done', res.added + res.updated) : t('imp.doneNone'));
      });
      foot.append(go);
    },
  });
}

// ---------- «Importar o exportar» ----------

export function openIO(app) {
  openSheet({
    label: t('io.title'), cls: 'peek io',
    build(dlg, close) {
      dlg.append(h('div.handle'), sheetHead(t('io.title'), close));
      const body = h('div.sheet-body');
      body.append(h('div.group', null,
        h('button.row.action', { type: 'button', on: { click: () => { close(); pickFiles(app); } } }, h('span.ic.brass', { aria: { hidden: 'true' } }, icon('import', 's')),
          h('span.t', null, h('b', { text: t('io.import') }), h('small.wrap', { text: t('io.importHint') }))),
        h('button.row.action', { type: 'button', on: { click: async () => { close(); await app.exportAll(); } } }, h('span.ic.brass', { aria: { hidden: 'true' } }, icon('export', 's')),
          h('span.t', null, h('b', { text: t('io.exportAll') }), h('small.wrap', { text: t('io.exportAllHint') })))));
      const cals = h('div.group');
      for (const c of app.store.collections()) {
        cals.append(h('button.row', { type: 'button', on: { click: () => exportOneCalendar(app, c.id) } }, h('span.ic.dotbox', { aria: { hidden: 'true' } }, h(`span.dot.t${c.color}`)), h('span.t', null, h('b', { text: t('io.export', c.name) }))));
      }
      body.append(h('h3.sec', { text: t('io.exportSection') }), cals);
      dlg.append(body);
    },
  });
}

export async function exportOneCalendar(app, colId) {
  const f = exportCalendar(app.store, colId);
  download(f.fileName, f.text, 'text/calendar');
  if (app.store.collections().length === 1) await app.store.setMeta('lastExport', Date.now());
  toast(t('toast.exported'));
}

// ---------- A calendar's sheet ----------

export function openCalendarSheet(app, colId = null) {
  const store = app.store;
  const col = colId ? store.collection(colId) : null;
  const kind = col ? store.get(colId, META_DOC)?.kind : 'normal';
  let color = col ? col.color : app.nextColor();
  let shown = col ? app.isShown(colId) : true;
  openSheet({
    label: col ? col.name : t('cal.new'), cls: 'peek calsheet',
    build(dlg, close) {
      dlg.append(h('div.handle'), sheetHead(col ? t('cal.title') : t('cal.new'), close));
      const body = h('div.sheet-body');
      const name = h('input.v', { name: 'cal-name', value: col ? col.name : '', maxlength: 60, placeholder: t('cal.default'), autocomplete: 'off' });
      const swatches = h('div.swatches', { role: 'radiogroup', aria: { label: t('cal.color') } });
      for (let i = 0; i < 16; i++) {
        const b = h(`button.sw.t${i}`, { type: 'button', role: 'radio', aria: { checked: String(i === color), label: t(`color.${i}`) } });
        b.addEventListener('click', () => { color = i; for (const x of swatches.children) x.setAttribute('aria-checked', String(x === b)); });
        swatches.append(b);
      }
      body.append(h('div.group', null,
        h('label.row', null, h('span.k', { text: t('cal.name') }), name),
        h('div.row.stack', null, h('span.k', { id: 'color-k', text: t('cal.color') }), swatches)));
      swatches.setAttribute('aria-labelledby', 'color-k');
      if (col) {
        body.append(h('div.group', null,
          h('div.row', null, h('span.k.ink', { id: 'show-k', text: t('cal.show') }), h('span.grow'), switchEl(shown, t('cal.show'), (on) => { shown = on; }))));
        const acts = h('div.group');
        acts.append(h('button.row.action', { type: 'button', on: { click: () => exportOneCalendar(app, colId) } }, h('span.ic.brass', { aria: { hidden: 'true' } }, icon('export', 's')), h('span.t', null, h('b', { text: t('cal.export') }))));
        if (kind !== 'birthdays') {
          acts.append(h('button.row.action.danger', { type: 'button', on: { click: async () => {
            const n = store.count(colId);
            if (!(await confirmSheet(`${t('cal.delete')}? ${t('cal.deleteConfirm', n)}`, t('cal.deleteYes')))) return;
            await store.deleteCollection(colId);
            close();
            toast(t('toast.deleted'));
          } } }, h('span.ic', { aria: { hidden: 'true' } }, icon('trash', 's')), h('span.t', null, h('b', { text: t('cal.delete') }))));
        }
        body.append(acts);
      }
      const save = h('button.btn.wide', { type: 'button' }, col ? t('save') : t('cal.create'));
      save.addEventListener('click', async () => {
        const n = name.value.trim() || t('cal.default');
        if (col) {
          await store.updateCollection(colId, { name: n, color });
          if (shown !== app.isShown(colId)) await store.write(PREFS, [{ doc: `view/${colId}`, set: { shown } }]);
          toast(t('toast.saved'));
        } else {
          await store.createCollection({ name: n, color, kind: 'normal' });
          toast(t('toast.created'));
        }
        close();
      });
      dlg.append(body, h('div.sheet-foot', null, save));
      if (!col) requestAnimationFrame(() => name.focus());
    },
  });
}

// ---------- Ajustes ----------

export function renderSettings(app, el) {
  const store = app.store;
  const page = h('div.page');
  page.append(h('div.page-h', null,
    h('button.ib', { type: 'button', aria: { label: t('back') }, on: { click: app.closePage } }, icon('back')),
    h('h1', { text: t('set.title') })));

  // Where it is kept.
  const persistLine = h('small.wrap', { text: '' });
  navigator.storage?.persisted?.().then((p) => { persistLine.textContent = p ? t('set.persisted') : t('set.notPersisted'); }).catch(() => {});
  const lastExport = store.getMeta('lastExport');
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  page.append(h('h2.sec', { text: t('set.where') }), h('div.group', null,
    h('div.row.start', null, h('span.ic', { aria: { hidden: 'true' } }, icon('lock', 's')), h('span.t', null, h('b.wrap', { text: t('set.whereBody') }), persistLine,
      h('small.wrap', { text: lastExport ? t('set.lastExport', fmtFullYear(Math.floor(utcToWall(lastExport, app.tz) / DAY_MS))) : t('set.noExport') }))),
    !standalone ? h('div.row.start', null, h('span.ic', { aria: { hidden: 'true' } }, icon('home', 's')), h('span.t', null, h('b.wrap.plain', { text: t('install.body') }), h('small.wrap', { text: t('install.ios') })),
      app.installPrompt ? h('button.btn.sm', { type: 'button', on: { click: () => app.installPrompt.prompt() } }, t('install.action')) : null) : null,
    h('button.row.action', { type: 'button', on: { click: () => pickFiles(app) } }, h('span.ic.brass', { aria: { hidden: 'true' } }, icon('import', 's')), h('span.t', null, h('b', { text: t('io.import') }), h('small.wrap', { text: t('io.importHint') }))),
    h('button.row.action', { type: 'button', on: { click: () => app.exportAll() } }, h('span.ic.brass', { aria: { hidden: 'true' } }, icon('export', 's')), h('span.t', null, h('b', { text: t('io.exportAll') }), h('small.wrap', { text: t('io.exportAllHint') })))));

  // Calendars.
  const cals = h('div.group');
  for (const c of store.collections()) {
    const n = store.count(c.id);
    cals.append(h('button.row', { type: 'button', on: { click: () => app.openCalendar(c.id) } }, h('span.ic.dotbox', { aria: { hidden: 'true' } }, h(`span.dot.t${c.color}`)),
      h('span.t', null, h('b', { text: c.name }), h('small', { text: [t('set.events', n), app.isShown(c.id) ? null : t('set.hidden')].filter(Boolean).join(' · ') })), icon('next', 'xs chev')));
  }
  cals.append(h('button.row.action', { type: 'button', on: { click: () => app.openCalendar(null) } }, h('span.ic.brass', { aria: { hidden: 'true' } }, icon('plus', 's')), h('span.t', null, h('b', { text: t('cal.new') }))));
  cals.append(h('button.row', { type: 'button', on: { click: () => app.openPage('cumpleanos') } }, h('span.ic', { aria: { hidden: 'true' } }, icon('gift', 's')), h('span.t', null, h('b', { text: t('bday.open') })), icon('next', 'xs chev')));
  page.append(h('h2.sec', { text: t('set.calendars') }), cals);

  // Reminders.
  const rem = h('div.group', null, h('div.row.start', null, h('span.ic', { aria: { hidden: 'true' } }, icon('bell', 's')), h('span.t', null, h('b.wrap.plain', { text: t('alarm.line') }))));
  if ('Notification' in window) {
    if (Notification.permission === 'default') {
      rem.append(h('button.row.action', { type: 'button', on: { click: async () => { try { await Notification.requestPermission(); } catch { /* ignored */ } app.render(); } } }, h('span.ic.brass', { aria: { hidden: 'true' } }, icon('bell', 's')), h('span.t', null, h('b', { text: t('alarm.notify') }))));
    } else {
      rem.append(h('div.row', null, h('span.t', null, h('small.wrap', { text: Notification.permission === 'granted' ? t('alarm.notifyOn') : t('alarm.notifyBlocked') }))));
    }
  }
  page.append(h('h2.sec', { text: t('set.reminders') }), rem);

  // Language and zone.
  const langSel = h('select.v', { name: 'lang', aria: { label: t('set.lang') } },
    h('option', { value: 'es', lang: 'es', selected: currentLang() === 'es' }, t('lang.es')),
    h('option', { value: 'en', lang: 'en', selected: currentLang() === 'en' }, t('lang.en')));
  langSel.addEventListener('change', () => app.setLanguage(langSel.value));
  page.append(h('h2.sec', { text: t('set.lang') }), h('div.group', null, h('label.row', null, h('span.ic', { aria: { hidden: 'true' } }, icon('globe', 's')), h('span.k', { text: t('set.lang') }), langSel)));
  page.append(h('h2.sec', { text: t('set.tz') }), h('div.group', null, h('div.row', null, h('span.ic', { aria: { hidden: 'true' } }, icon('clock', 's')), h('span.t', null, h('b.wrap.plain', { text: t('set.tzBody', app.tz.replace(/_/g, ' ')) })))));

  // About.
  page.append(h('h2.sec', { text: t('set.about') }), h('div.group', null,
    h('div.row.start', null, h('span.ic', { aria: { hidden: 'true' } }, icon('shield', 's')), h('span.t', null, h('b.wrap.plain', { text: t('set.aboutBody') }), h('small', { text: `Elffuss Calendar ${VERSION} · © 2026 UtopiaIA` }))),
    h('a.row.action', { href: SITE, target: '_blank', rel: 'noopener noreferrer' }, h('span.ic.brass', { aria: { hidden: 'true' } }, icon('globe', 's')), h('span.t', null, h('b', { text: 'elffuss.com' })))));
  el.append(page);
}

