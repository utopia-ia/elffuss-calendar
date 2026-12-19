// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Elffuss Calendar, step 0: everything on this device. Boot, the shell, routing and the views.

import { h, icon, leaf, clear } from './dom.js';
import { t, setLanguage, pickLanguage, fmtMonthYear, fmtFull, fmtFullYear, capitalize, startOfWeek, fmtDayMonthShort, weekdayNames } from './i18n.js';
import { openStore, IdbBackend, PREFS, META_DOC } from './store/store.js';
import { deviceZone, utcToWall } from './ics/tz.js';
import { DAY_MS, dayOf, fmtDay, ymdFromDay, dayFromYmd, daysInMonth } from './ics/civil.js';
import { occurrences } from './model/occurrences.js';
import { WIDE } from './config.js';
import { renderAgenda } from './views/agenda.js';
import { renderGrid } from './views/grid.js';
import { renderMonth } from './views/month.js';
import { openEditor } from './views/editor.js';
import { renderBirthdays } from './views/birthdays.js';
import { renderSettings, openIO, openCalendarSheet, pickFiles } from './views/settings.js';
import { renderSearch } from './views/search.js';
import { startReminders } from './reminders.js';
import { exportAll } from './model/files.js';
import { download } from './dom.js';
import { toast } from './ui.js';

const VIEWS = { agenda: 'view.agenda', dia: 'view.day', semana: 'view.week', mes: 'view.month' };
const PAGES = ['cumpleanos', 'ajustes', 'buscar'];

const app = {
  store: null,
  tz: deviceZone(),
  state: { view: 'agenda', anchor: 0, page: null, agendaSpan: 28, monthSel: null, wide: false },
  refs: {},
  installPrompt: null,
};
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); app.installPrompt = e; });

app.today = () => Math.floor(utcToWall(Date.now(), app.tz) / DAY_MS);
app.nowWall = () => utcToWall(Date.now(), app.tz);

// ---------- Data ----------

let itemsCache = null;
app.invalidate = () => { itemsCache = null; };

app.isShown = (colId) => app.store.get(PREFS, `view/${colId}`)?.shown !== false;

app.items = () => {
  if (!itemsCache) {
    itemsCache = [];
    for (const c of app.store.collections()) {
      if (!app.isShown(c.id)) continue;
      for (const d of app.store.live(c.id)) itemsCache.push({ colId: c.id, id: d.id, values: d.values });
    }
  }
  return itemsCache;
};

app.occ = (fromDay, toDay) => occurrences(app.items(), fromDay, toDay, app.tz);

app.birthdaysCol = () => app.store.collections().find((c) => app.store.get(c.id, META_DOC)?.kind === 'birthdays') || null;
app.defaultCol = () => {
  const last = app.store.getMeta('lastCol');
  const cols = app.store.collections();
  if (last && cols.some((c) => c.id === last)) return last;
  return (cols.find((c) => app.store.get(c.id, META_DOC)?.kind !== 'birthdays') || cols[0])?.id;
};
app.nextColor = () => {
  const used = new Set(app.store.collections().map((c) => c.color));
  for (let i = 0; i < 16; i++) if (!used.has(i)) return i;
  return app.store.collections().length % 16;
};

async function ensureDefaults() {
  if (app.store.collections().length) return;
  await app.store.createCollection({ name: t('cal.default'), color: 0, kind: 'normal' });
  await app.store.createCollection({ name: t('cal.birthdays'), color: 1, kind: 'birthdays' });
}

// ---------- Routing ----------

function parseHash() {
  const [name, a, b] = decodeURIComponent(location.hash.slice(1)).split('/');
  const today = app.today();
  if (PAGES.includes(name)) return { page: name };
  if (name === 'evento' && a && b) return { event: { colId: a, docId: b } };
  if (VIEWS[name]) {
    const d = a ? dayOf(a) : NaN;
    return { view: name, anchor: Number.isFinite(d) ? d : today };
  }
  return null;
}

function hashFor(view, anchor) {
  return `#${view}/${fmtDay(anchor)}`;
}

app.go = (view, anchor = app.state.anchor, { push = false } = {}) => {
  app.state.view = view;
  app.state.page = null;
  app.state.anchor = view === 'mes' ? monthStart(anchor) : anchor;
  if (view !== 'agenda') app.state.agendaSpan = 28;
  app.store.setMeta('lastView', view);
  const hash = hashFor(view, app.state.anchor);
  if (push) history.pushState(null, '', hash); else history.replaceState(null, '', hash);
  render();
};

app.openPage = (page) => {
  app.state.page = page;
  history.pushState(null, '', `#${page}`);
  render();
};

app.closePage = () => {
  app.state.page = null;
  history.replaceState(null, '', hashFor(app.state.view, app.state.anchor));
  render();
};

function monthStart(day) {
  const { y, m } = ymdFromDay(day);
  return dayFromYmd(y, m, 1);
}

function step(dir) {
  const { view, anchor } = app.state;
  if (view === 'dia') return app.go(view, anchor + dir);
  if (view === 'semana' || view === 'agenda') return app.go(view, anchor + 7 * dir);
  const { y, m } = ymdFromDay(anchor);
  const mi = y * 12 + (m - 1) + dir;
  app.state.monthSel = null;
  return app.go(view, dayFromYmd(Math.floor(mi / 12), (mi % 12) + 1, 1));
}
app.step = step;

app.goToday = () => {
  const today = app.today();
  app.state.monthSel = today;
  app.state.scrollKey = null;
  app.go(app.state.view, app.state.view === 'semana' ? today : today);
};

// ---------- Events ----------

app.openOccurrence = (o) => openEditor(app, { occ: o });
app.newEvent = (opts = {}) => openEditor(app, opts);
app.openCalendar = (colId) => openCalendarSheet(app, colId);
app.openIO = () => openIO(app);
app.importFiles = () => pickFiles(app);

app.exportAll = async () => {
  const f = await exportAll(app.store);
  download(f.fileName, f.bytes, f.type);
  await app.store.setMeta('lastExport', Date.now());
  toast(t('toast.exported'));
  render();
};

// ---------- Shell ----------

function seg() {
  const nav = h('nav.seg', { aria: { label: t('views') } });
  for (const [v, key] of Object.entries(VIEWS)) {
    nav.append(h('button', { type: 'button', data: { view: v }, on: { click: () => { app.state.scrollKey = null; app.go(v, v === 'mes' ? app.state.anchor : (app.state.view === 'mes' && app.state.monthSel != null ? app.state.monthSel : app.state.anchor)); } } }, t(key)));
  }
  return nav;
}

function buildShell(root) {
  clear(root);
  const r = app.refs;
  r.side = h('aside.side', { aria: { label: t('cal.mine') } });
  r.title = h('h1.ptitle', { id: 'ptitle' });
  r.prev = h('button.ib.nav', { type: 'button', 'aria-keyshortcuts': 'ArrowLeft', on: { click: () => step(-1) } }, icon('back'));
  r.next = h('button.ib.nav', { type: 'button', 'aria-keyshortcuts': 'ArrowRight', on: { click: () => step(1) } }, icon('next'));
  r.todayBtn = h('button.today-btn', { type: 'button', title: `${t('today')} (T)`, 'aria-keyshortcuts': 't', on: { click: app.goToday } }, t('today'));
  r.search = h('button.ib.search', { type: 'button', title: `${t('search')} (/)`, 'aria-keyshortcuts': '/', aria: { label: t('search') }, on: { click: () => app.openPage('buscar') } }, icon('search'));
  r.gear = h('button.ib.gear', { type: 'button', title: t('settings'), aria: { label: t('settings') }, on: { click: () => app.openPage('ajustes') } }, icon('gear'));
  r.newBtn = h('button.btn.sm.new', { type: 'button', title: `${t('newEvent')} (N)`, 'aria-keyshortcuts': 'n', on: { click: () => app.newEvent({}) } }, icon('plus', 's'), t('new'));
  r.seg = seg();
  r.top = h('header.topbar', null,
    h('span.brand.phone-only', null, leaf(), h('span', { text: t('app.title') })),
    r.title, h('span.navs', null, r.prev, r.next), r.todayBtn, h('span.grow'), r.seg, r.search, r.gear, r.newBtn);
  r.notices = h('div.notices');
  r.pbar = h('div.pbar');
  r.view = h('main.view', { id: 'view', tabindex: '-1' });
  r.fab = h('button.fab', { type: 'button', aria: { label: t('newEvent') }, on: { click: () => app.newEvent({}) } }, icon('plus'));
  r.main = h('div.mainc', null, r.top, r.notices, r.pbar, r.view, r.fab);
  r.banner = h('div.banners', { aria: { live: 'assertive' } });
  root.append(r.side, r.main, r.banner);
  attachSwipe(r.view);
}

function attachSwipe(el) {
  let sx = 0, sy = 0, id = null;
  el.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') return; sx = e.clientX; sy = e.clientY; id = e.pointerId; });
  el.addEventListener('pointerup', (e) => {
    if (e.pointerId !== id) return;
    id = null;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.abs(dx) > 60 && Math.abs(dx) > 1.6 * Math.abs(dy) && !app.state.page) step(dx < 0 ? 1 : -1);
  });
}

function periodTitle() {
  const { view, anchor } = app.state;
  const today = app.today();
  if (view === 'dia') return capitalize(ymdFromDay(anchor).y === ymdFromDay(today).y ? fmtFull(anchor) : fmtFullYear(anchor));
  if (view === 'semana') {
    const a = startOfWeek(anchor);
    return t('week.label', fmtDayMonthShort(a), fmtDayMonthShort(a + 6));
  }
  return fmtMonthYear(anchor);
}

function renderSide() {
  const r = app.refs;
  clear(r.side);
  r.side.append(h('div.brand', null, leaf(), h('span', { text: t('app.title') })));
  r.side.append(miniMonth());
  r.side.append(h('h2.sec', { text: t('cal.mine') }));
  const list = h('ul.cals');
  for (const c of app.store.collections()) {
    const shown = app.isShown(c.id);
    const meta = app.store.get(c.id, META_DOC) || {};
    list.append(h('li.cal', null,
      h(`button.box.t${c.color}`, { type: 'button', role: 'checkbox', aria: { checked: String(shown), label: t('cal.toggle', c.name) }, on: { click: async () => { await app.store.write(PREFS, [{ doc: `view/${c.id}`, set: { shown: !shown } }]); } } }, shown ? icon('check') : null),
      h('button.cal-name', { type: 'button', on: { click: () => (meta.kind === 'birthdays' ? app.openPage('cumpleanos') : app.openCalendar(c.id)) } }, h('b', { text: c.name })),
      h('button.ib.more', { type: 'button', aria: { label: t('cal.options', c.name) }, on: { click: () => app.openCalendar(c.id) } }, icon('more', 's'))));
  }
  r.side.append(list);
  const cur = (p) => (app.state.page === p ? 'page' : null);
  r.side.append(h('div.side-foot', null,
    h('button.side-link', { type: 'button', aria: { current: cur('cumpleanos') }, on: { click: () => app.openPage('cumpleanos') } }, icon('gift', 's'), t('bday.title')),
    h('button.side-link', { type: 'button', on: { click: () => app.openIO() } }, icon('import', 's'), t('io.title')),
    h('button.side-link', { type: 'button', aria: { current: cur('ajustes') }, on: { click: () => app.openPage('ajustes') } }, icon('gear', 's'), t('settings'))));
}

function miniMonth() {
  const sel = app.state.view === 'mes' ? (app.state.monthSel ?? app.today()) : app.state.anchor;
  const base = app.state.miniAnchor ?? monthStart(sel);
  const { y, m } = ymdFromDay(base);
  const first = dayFromYmd(y, m, 1);
  const start = startOfWeek(first);
  const today = app.today();
  const weekA = startOfWeek(app.state.anchor);
  const moveMini = (d) => { const mi = y * 12 + (m - 1) + d; app.state.miniAnchor = dayFromYmd(Math.floor(mi / 12), (mi % 12) + 1, 1); renderSide(); };
  const grid = h('div.mini-g', { role: 'grid', aria: { label: fmtMonthYear(first) } });
  const head = h('div.mini-row', { role: 'row' });
  for (const n of weekdayNames('narrow')) head.append(h('span.mini-wd', { role: 'columnheader', text: n }));
  grid.append(head);
  const weeks = Math.ceil((first + daysInMonth(y, m) - start) / 7);
  for (let w = 0; w < weeks; w++) {
    const row = h('div.mini-row', { role: 'row' });
    for (let i = 0; i < 7; i++) {
      const d = start + w * 7 + i;
      const dm = ymdFromDay(d);
      const cls = ['mini-d'];
      if (dm.m !== m) cls.push('out');
      if (d === today) cls.push('td');
      if (app.state.view === 'semana' && d >= weekA && d < weekA + 7) cls.push('wk');
      if ((app.state.view === 'dia' || app.state.view === 'agenda') && d === app.state.anchor && d !== today) cls.push('sel');
      row.append(h('span', { role: 'gridcell' }, h(`button.${cls.join('.')}`, { type: 'button', aria: { label: fmtFullYear(d), current: d === today ? 'date' : null }, on: { click: () => { app.state.miniAnchor = null; app.state.monthSel = d; app.go(app.state.view === 'mes' || app.state.view === 'agenda' ? 'dia' : app.state.view, d); } } }, String(dm.d))));
    }
    grid.append(row);
  }
  return h('div.mini', null,
    h('div.mini-h', null, h('span', { text: fmtMonthYear(first) }),
      h('span.mini-nav', null,
        h('button.ib', { type: 'button', aria: { label: t('prev.month') }, on: { click: () => moveMini(-1) } }, icon('back', 's')),
        h('button.ib', { type: 'button', aria: { label: t('next.month') }, on: { click: () => moveMini(1) } }, icon('next', 's')))),
    grid);
}

function notices() {
  const r = app.refs;
  clear(r.notices);
  const s = app.store;
  const now = Date.now();
  const dismiss = (key) => async () => { await s.setMeta(key, now); render(); };
  if (!s.getMeta('seenFirstRun')) {
    r.notices.append(h('div.notice', { role: 'note' }, icon('lock', 's'), h('span', { text: t('firstrun') }),
      h('button.x', { type: 'button', aria: { label: t('dismiss') }, on: { click: dismiss('seenFirstRun') } }, icon('x', 'xs'))));
    return;
  }
  const firstUse = s.getMeta('firstUse') || now;
  const lastExport = s.getMeta('lastExport') || 0;
  const since = Math.max(firstUse, lastExport);
  const anyEvents = app.items().length > 0;
  if (anyEvents && now - since > 30 * DAY_MS && s.getMeta('backupNudgeFor') !== since) {
    r.notices.append(h('div.notice.nudge', { role: 'note' }, icon('shield', 's'),
      h('span', null, h('b', { text: t('backup.title') }), ' ', t('backup.body')),
      h('button.btn.sm', { type: 'button', on: { click: async () => { await s.setMeta('backupNudgeFor', since); await app.exportAll(); } } }, t('backup.action')),
      h('button.x', { type: 'button', aria: { label: t('dismiss') }, on: { click: async () => { await s.setMeta('backupNudgeFor', since); render(); } } }, icon('x', 'xs'))));
    return;
  }
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (!standalone && !s.getMeta('installHintSeen') && now - firstUse > DAY_MS) {
    r.notices.append(h('div.notice', { role: 'note' }, icon('home', 's'), h('span', { text: t('install.body') }),
      app.installPrompt ? h('button.btn.sm', { type: 'button', on: { click: async () => { app.installPrompt.prompt(); await s.setMeta('installHintSeen', now); render(); } } }, t('install.action')) : null,
      h('button.x', { type: 'button', aria: { label: t('dismiss') }, on: { click: dismiss('installHintSeen') } }, icon('x', 'xs'))));
  }
}

function periodBar() {
  const r = app.refs;
  clear(r.pbar);
  const { view } = app.state;
  r.pbar.hidden = view === 'agenda' || !!app.state.page;
  if (r.pbar.hidden) return;
  const label = { dia: ['prev.day', 'next.day'], semana: ['prev.week', 'next.week'], mes: ['prev.month', 'next.month'] }[view];
  r.pbar.append(
    h('button.ib', { type: 'button', aria: { label: t(label[0]) }, on: { click: () => step(-1) } }, icon('back', 's')),
    h('h2.ptitle-s', { text: periodTitle() }),
    h('button.ib', { type: 'button', aria: { label: t(label[1]) }, on: { click: () => step(1) } }, icon('next', 's')));
}

let lastWide = null;
function render() {
  const r = app.refs;
  const { view, page } = app.state;
  app.state.wide = matchMedia(WIDE).matches;
  lastWide = app.state.wide;
  document.title = `${page === 'cumpleanos' ? t('bday.title') : page === 'ajustes' ? t('settings') : t('app.title')} · Elffuss`;
  r.main.classList.toggle('paged', !!page);
  document.body.classList.toggle('view-' + view, true);
  for (const v of Object.keys(VIEWS)) document.body.classList.toggle(`view-${v}`, v === view);
  for (const b of r.seg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  r.title.textContent = periodTitle();
  const label = { agenda: ['prev.agenda', 'next.agenda'], dia: ['prev.day', 'next.day'], semana: ['prev.week', 'next.week'], mes: ['prev.month', 'next.month'] }[view];
  r.prev.setAttribute('aria-label', t(label[0]));
  r.next.setAttribute('aria-label', t(label[1]));
  r.prev.title = `${t(label[0])} (←)`;
  r.next.title = `${t(label[1])} (→)`;
  renderSide();
  notices();
  periodBar();
  clear(r.view);
  r.fab.hidden = !!page;
  if (page === 'cumpleanos') renderBirthdays(app, r.view);
  else if (page === 'ajustes') renderSettings(app, r.view);
  else if (page === 'buscar') renderSearch(app, r.view);
  else if (view === 'agenda') renderAgenda(app, r.view);
  else if (view === 'dia') renderGrid(app, r.view, [app.state.anchor]);
  else if (view === 'semana') { const a = startOfWeek(app.state.anchor); renderGrid(app, r.view, Array.from({ length: 7 }, (_, i) => a + i)); }
  else renderMonth(app, r.view);
}
app.render = render;

// ---------- Boot ----------

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  let url = './sw.js';
  if (window.trustedTypes?.createPolicy) {
    const policy = window.trustedTypes.createPolicy('elffuss-calendar-sw', {
      createScriptURL: (u) => { if (u === './sw.js') return u; throw new TypeError('Only the calendar service worker'); },
    });
    url = policy.createScriptURL('./sw.js');
  }
  navigator.serviceWorker.register(url, { scope: './' }).catch(() => {});
}

function onKey(e) {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  if (document.querySelector('dialog[open]')) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable) return;
  if (app.state.page) return;
  if (e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
  else if (e.key === 'ArrowRight') { step(1); e.preventDefault(); }
  else if (e.key === 't' || e.key === 'T') app.goToday();
  else if (e.key === 'n' || e.key === 'N') app.newEvent({});
  else if (e.key === '/') { e.preventDefault(); app.openPage('buscar'); }
}

async function boot() {
  const root = document.getElementById('app');
  app.store = await openStore(new IdbBackend());
  const navLangs = navigator.languages || [navigator.language];
  setLanguage(pickLanguage(app.store.getMeta('lang'), navLangs), navLangs);
  app.setLanguage = async (l) => { await app.store.setMeta('lang', l); setLanguage(l, navLangs); buildShell(root); render(); };
  await ensureDefaults();
  if (!app.store.getMeta('firstUse')) await app.store.setMeta('firstUse', Date.now());
  app.store.subscribe(() => { app.invalidate(); render(); });
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* the browser decides */ }

  const wide = matchMedia(WIDE).matches;
  const lastView = app.store.getMeta('lastView');
  const route = parseHash();
  app.state.view = route?.view || (VIEWS[lastView] ? lastView : wide ? 'mes' : 'agenda');
  app.state.anchor = route?.anchor ?? app.today();
  if (app.state.view === 'mes') app.state.anchor = monthStart(app.state.anchor);
  if (route?.page) app.state.page = route.page;
  buildShell(root);
  if (!route?.page) history.replaceState(null, '', hashFor(app.state.view, app.state.anchor));
  render();
  if (route?.event) {
    const v = app.store.get(route.event.colId, route.event.docId);
    if (v) openEditor(app, { colId: route.event.colId, docId: route.event.docId });
  }
  window.addEventListener('hashchange', () => {
    const r = parseHash();
    if (!r) return;
    if (r.page) { app.state.page = r.page; render(); return; }
    if (r.view) { app.state.page = null; app.state.view = r.view; app.state.anchor = r.view === 'mes' ? monthStart(r.anchor) : r.anchor; render(); }
  });
  window.addEventListener('popstate', () => {
    const r = parseHash();
    app.state.page = r?.page || null;
    if (r?.view) { app.state.view = r.view; app.state.anchor = r.view === 'mes' ? monthStart(r.anchor) : r.anchor; }
    render();
  });
  matchMedia(WIDE).addEventListener('change', () => { if (matchMedia(WIDE).matches !== lastWide) render(); });
  document.addEventListener('keydown', onKey);
  startReminders(app);
  registerServiceWorker();
  root.dataset.ready = '1';
  root.setAttribute('aria-busy', 'false');
}

boot().catch((err) => {
  const root = document.getElementById('app');
  clear(root);
  root.append(h('p.fatal', { role: 'alert' }, t('app.name'), ': ', String(err && err.message || err)));
});
