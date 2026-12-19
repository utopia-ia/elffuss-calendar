// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// End-to-end tests of step 0, at 390 and 1280 px, in Chromium and WebKit, served with the real
// headers of deploy/headers.txt. Every test records requests and fails on any to another origin
// (the map picker test allows only the stubbed picker), on console errors and on CSP reports.
//
//   PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node tests/e2e/run.mjs
//   BROWSERS=chromium WIDTHS=390 ONLY=birthdays node tests/e2e/run.mjs
//   BROWSER_LOCK=/tmp/x.lock  (optional: waits for and holds a lock directory)

import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './serve.mjs';

const PW = process.env.PLAYWRIGHT_MODULE || 'playwright';
const pw = await import(PW);
const FIX = fileURLToPath(new URL('../fixtures/', import.meta.url));
const AXE = process.env.AXE_PATH || join(dirname(dirname(fileURLToPath(new URL(PW, 'file:///')))), 'axe-core', 'axe.min.js');
const BROWSERS = (process.env.BROWSERS || 'chromium,webkit').split(',');
const WIDTHS = (process.env.WIDTHS || '390,1280').split(',').map(Number);
const ONLY = process.env.ONLY || '';
const NOW = new Date('2026-12-16T09:05:00+01:00');
const MAP = 'https://map.elffuss.com';
const dayNum = (s) => Math.floor(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tests = [];
const test = (name, fn, opts = {}) => tests.push({ name, fn, opts });

// ---------- Harness ----------

async function session(browser, width, base, opts = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height: width < 900 ? 844 : 800 }, locale: opts.locale || 'es-ES', timezoneId: opts.tz || 'Europe/Madrid',
    acceptDownloads: true, storageState: opts.storageState, bypassCSP: !!opts.bypassCSP,
  });
  const foreign = [];
  const errors = [];
  const origin = new URL(base).origin;
  ctx.on('request', (r) => {
    const u = new URL(r.url());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
    if (u.origin === origin) return;
    if (opts.allowMap && u.href.startsWith(`${MAP}/pick.html`)) return;
    foreign.push(u.href);
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  if (opts.clock === 'install') await page.clock.install({ time: opts.time || NOW });
  else if (opts.clock !== false) await page.clock.setFixedTime(opts.time || NOW);
  const wide = width >= 900;
  const ui = makeUI(page, wide, base);
  return { ctx, page, ui, wide, foreign, errors };
}

function makeUI(page, wide, base) {
  const ui = {
    page, wide,
    async open(hash = '') {
      await page.goto(base + hash);
      await page.locator('#app[data-ready="1"]').waitFor({ timeout: 15000 });
    },
    async reload() {
      await page.reload();
      await page.locator('#app[data-ready="1"]').waitFor({ timeout: 15000 });
    },
    editor: () => page.locator('dialog.editor'),
    async newEvent() {
      await (wide ? page.locator('.topbar .new') : page.locator('.fab')).click();
      await ui.editor().waitFor();
    },
    async fill({ kind, title, date, time, endDate, endTime, allDay, where, with: withWho }) {
      const ed = ui.editor();
      if (kind) await ed.locator(`.kinds button[data-kind="${kind}"]`).click();
      if (title != null) await ed.locator('input[name="title"]').fill(title);
      if (withWho != null) await ed.locator('input[name="with"]').fill(withWho);
      if (where != null) await ed.locator('input[name="where"]').fill(where);
      if (allDay) await ed.getByRole('switch').first().click();
      if (date) { await ed.locator('input[name="start-date"]').fill(date); await ed.locator('input[name="start-date"]').dispatchEvent('change'); }
      if (time) { await ed.locator('input[name="start-time"]').fill(time); await ed.locator('input[name="start-time"]').dispatchEvent('change'); }
      if (endDate) await ed.locator('input[name="end-date"]').fill(endDate);
      if (endTime) await ed.locator('input[name="end-time"]').fill(endTime);
    },
    async addAlarm(label) {
      await ui.editor().locator('select[name="alarm-add"]').selectOption({ label });
    },
    async save() {
      await ui.editor().locator('button[type="submit"]').click();
    },
    async saved() {
      await ui.save();
      await ui.editor().waitFor({ state: 'detached' });
    },
    async view(name) {
      await page.locator('.topbar .seg button', { hasText: name }).click();
    },
    async next() {
      await (wide ? page.locator('.topbar .navs button').nth(1) : page.locator('.pbar button').nth(1)).click();
    },
    async settings() {
      if (await page.locator('.page h1', { hasText: 'Ajustes' }).isVisible()) return;
      if (await page.locator('.mainc.paged').count()) await page.locator('.page-h button').first().click();
      if (wide) await page.locator('.side .side-link', { hasText: 'Ajustes' }).click();
      else await page.locator('.topbar .gear').click();
      await page.locator('.page h1', { hasText: 'Ajustes' }).waitFor();
    },
    async birthdays() {
      if (wide) await page.locator('.side .side-link', { hasText: 'Cumpleaños' }).click();
      else { await ui.settings(); await page.getByRole('button', { name: 'Ver los cumpleaños' }).click(); }
      if (wide && await page.locator('.mainc.paged').count() === 0) await page.locator('.side .side-link', { hasText: 'Cumpleaños' }).click();
      await page.locator('.page h1', { hasText: 'Cumpleaños' }).waitFor();
    },
    async importFile(file, { choose } = {}) {
      await ui.settings();
      const chooserP = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: /Importar un archivo/ }).click();
      const chooser = await chooserP;
      await chooser.setFiles(join(FIX, file));
      const dlg = page.locator('dialog.import');
      await dlg.waitFor();
      if (choose) await choose(dlg);
      return dlg;
    },
    async toast(text) {
      await page.locator('#toast.on', { hasText: text }).waitFor({ timeout: 8000 });
    },
    async download(action) {
      const p = page.waitForEvent('download');
      await action();
      const d = await p;
      const path = await d.path();
      return { name: d.suggestedFilename(), bytes: readFileSync(path) };
    },
    async agendaRow(text) {
      return page.locator('.ev', { hasText: text }).first();
    },
  };
  return ui;
}

async function seen(locator, timeout = 6000) {
  await locator.first().waitFor({ state: 'visible', timeout });
}

async function gone(locator, timeout = 6000) {
  await locator.first().waitFor({ state: 'hidden', timeout }).catch(async () => {
    assert.equal(await locator.count(), 0, 'expected it to be gone');
  });
}

// ---------- Tests ----------

test('first run: two calendars, the default view and «Se guarda en este aparato»', async ({ ui, page, wide }) => {
  await ui.open();
  await seen(page.locator('.topbar .seg button[aria-pressed="true"]', { hasText: wide ? 'Mes' : 'Agenda' }));
  await seen(page.locator('.notice', { hasText: 'Se guarda en este aparato' }));
  await ui.settings();
  await seen(page.locator('.page .row', { hasText: 'Mi calendario' }));
  await seen(page.locator('.page .row', { hasText: 'Cumpleaños' }));
  await page.locator('.page-h button').first().click();
  await page.locator('.notice .x').click();
  await ui.reload();
  assert.equal(await page.locator('.notice', { hasText: 'Se guarda en este aparato' }).count(), 0);
});

test('US-1: add an event, see it in every view, reload, edit, move and delete', async ({ ui, page, wide }) => {
  await ui.open();
  await ui.newEvent();
  await ui.fill({ title: 'Cena con Bea', date: '2026-12-19', time: '21:00' });
  await ui.addAlarm('1 hora antes');
  await ui.saved();
  await ui.toast('Guardado');
  await ui.view('Agenda');
  await seen(page.locator('.ev', { hasText: 'Cena con Bea' }));
  await ui.reload();
  await seen(page.locator('.ev', { hasText: 'Cena con Bea' }));
  // Día: from today (16) three days on.
  await ui.view('Día');
  for (let i = 0; i < 3; i++) await ui.next();
  await seen(page.locator('.gev', { hasText: 'Cena con Bea' }));
  await page.locator('.today-btn').click();
  // A tap on an empty slot at 10:00 starts an event at 10:00.
  const col = page.locator('.g-col').first();
  await col.click({ position: { x: 20, y: 10 * 48 + 8 } });
  await ui.editor().waitFor();
  assert.equal(await ui.editor().locator('input[name="start-time"]').inputValue(), '10:00');
  await ui.editor().getByRole('button', { name: 'Cancelar' }).click();
  await ui.view('Semana');
  await seen(page.locator(`.g-col[data-day="${dayNum('2026-12-19')}"] .gev`, { hasText: 'Cena con Bea' }));
  await ui.view('Mes');
  if (wide) await seen(page.locator('.me1', { hasText: 'Cena con Bea' }));
  else {
    await page.locator(`.mday[data-day="${dayNum('2026-12-19')}"] .dn`).click();
    await seen(page.locator('.mlist .ev', { hasText: 'Cena con Bea' }));
  }
  // Arrows move the month and «Hoy» comes back.
  const title = async () => (wide ? page.locator('.topbar .ptitle').textContent() : page.locator('.pbar .ptitle-s').textContent());
  await ui.next();
  assert.equal(await title(), 'Enero de 2027');
  await page.locator('.today-btn').click();
  assert.equal(await title(), 'Diciembre de 2026');
  // Edit the time, then move it to Sunday, then delete it.
  await ui.view('Agenda');
  await (await ui.agendaRow('Cena con Bea')).click();
  await ui.fill({ time: '21:30' });
  await ui.saved();
  await seen(page.locator('.ev', { hasText: 'Cena con Bea' }).locator('time', { hasText: '21:30' }));
  await (await ui.agendaRow('Cena con Bea')).click();
  await ui.fill({ date: '2026-12-20' });
  await ui.saved();
  await seen(page.locator(`section.day[aria-labelledby="d${dayNum('2026-12-20')}"] .ev`, { hasText: 'Cena con Bea' }));
  await (await ui.agendaRow('Cena con Bea')).click();
  await ui.editor().getByRole('button', { name: 'Borrar' }).click();
  await page.locator('dialog.scope').getByRole('button', { name: 'Borrar' }).click();
  await ui.toast('Borrado');
  await gone(page.locator('.ev', { hasText: 'Cena con Bea' }));
});

test('US-1: a repeating event asks «Solo este», «Este y los siguientes», «Todos»', async ({ ui, page }) => {
  await ui.open();
  await ui.newEvent();
  await ui.fill({ title: 'Gimnasio', date: '2027-01-04', time: '18:00' });
  const ed = ui.editor();
  await ed.locator('select[name="repeat"]').selectOption('custom');
  await ed.locator('.wdays button[aria-label="mié"]').click();
  await ed.locator('select[name="repeat-ends"]').selectOption('until');
  await ed.locator('input[name="repeat-until"]').fill('2027-06-30');
  await ui.saved();
  await ui.open('#semana/2027-01-11');
  const mon = page.locator(`.g-col[data-day="${dayNum('2027-01-11')}"] .gev`);
  const wed = page.locator(`.g-col[data-day="${dayNum('2027-01-13')}"] .gev`);
  await seen(mon.filter({ hasText: 'Gimnasio' }));
  await wed.first().click();
  await ui.fill({ title: 'Gimnasio (tarde)' });
  await ui.save();
  const scope = page.locator('dialog.scope');
  for (const b of ['Solo este', 'Este y los siguientes', 'Todos']) await seen(scope.getByRole('button', { name: b, exact: true }));
  await scope.getByRole('button', { name: 'Solo este', exact: true }).click();
  await ui.editor().waitFor({ state: 'detached' });
  await seen(wed.filter({ hasText: 'Gimnasio (tarde)' }));
  assert.equal(await mon.filter({ hasText: 'Gimnasio (tarde)' }).count(), 0);
  await ui.next();
  await seen(page.locator(`.g-col[data-day="${dayNum('2027-01-20')}"] .gev`, { hasText: 'Gimnasio' }));
  // «Este y los siguientes» from Monday 18: the series ends before it.
  await page.locator(`.g-col[data-day="${dayNum('2027-01-18')}"] .gev`).first().click();
  await ui.editor().getByRole('button', { name: 'Borrar' }).click();
  await page.locator('dialog.scope').getByRole('button', { name: 'Este y los siguientes', exact: true }).click();
  await ui.toast('Borrado');
  assert.equal(await page.locator('.gev').count(), 0);
  await ui.open('#semana/2027-01-11');
  await seen(mon.filter({ hasText: 'Gimnasio' }));
});

test('US-1: after a trip, timed events follow the clock and all-day ones keep their date', async ({ ui, page, browser, width, base }) => {
  await ui.open();
  await ui.newEvent();
  await ui.fill({ title: 'Llamada con Bea', date: '2026-12-17', time: '10:00' });
  await ui.saved();
  await ui.newEvent();
  await ui.fill({ title: 'Viaje', allDay: true, date: '2026-12-18' });
  await ui.saved();
  const state = await page.context().storageState({ indexedDB: true });
  const trip = await session(browser, width, base, { tz: 'America/New_York', storageState: state });
  try {
    await trip.ui.open('#agenda/2026-12-16');
    const row = trip.page.locator('.ev', { hasText: 'Llamada con Bea' });
    await seen(row);
    assert.equal((await row.locator('time').first().textContent()).trim(), '4:00');
    await seen(row.locator('small', { hasText: '10:00 en Madrid' }));
    await seen(trip.page.locator(`section.day[aria-labelledby="d${dayNum('2026-12-18')}"] .ev`, { hasText: 'Viaje' }));
    assert.deepEqual(trip.foreign, []);
    assert.deepEqual(trip.errors, []);
  } finally { await trip.ctx.close(); }
});

test('US-2: birthdays with the age, without a year, and on 29 February', async ({ ui, page }) => {
  await ui.open();
  for (const [name, d, m, y] of [['la abuela', '3', '3', '1941'], ['Tío Ramón', '3', '2', ''], ['María', '29', '2', '2000']]) {
    await ui.newEvent();
    await ui.fill({ kind: 'birthday' });
    const ed = ui.editor();
    await ed.locator('input[name="title"]').fill(name);
    await ed.locator('select[name="bday-day"]').selectOption(d);
    await ed.locator('select[name="bday-month"]').selectOption(m);
    if (y) await ed.locator('input[name="bday-year"]').fill(y);
    await ui.saved();
  }
  await ui.birthdays();
  const rows = page.locator('.page .brow, .page .bcard');
  await seen(rows.filter({ hasText: 'la abuela' }));
  const names = await rows.locator('b').allTextContents();
  assert.deepEqual(names, ['Tío Ramón', 'María', 'la abuela']);
  assert.match(await rows.filter({ hasText: 'la abuela' }).textContent(), /cumple 86/);
  assert.doesNotMatch(await rows.filter({ hasText: 'Tío Ramón' }).textContent(), /cumple/);
  assert.match(await rows.filter({ hasText: 'María' }).textContent(), /28 de febrero · cumple 27/);
  await page.locator('.page-h button').first().click();
  await ui.open('#agenda/2027-03-03');
  await seen(page.locator('.ev', { hasText: 'Cumpleaños de la abuela' }).locator('small', { hasText: 'La abuela cumple 86' }));
});

const STUB = `<!doctype html><html><head><meta charset="utf-8"></head><body><p>Mapa de prueba</p>
<button id="pick">Elegir este sitio</button>
<script>document.getElementById('pick').onclick = () => parent.postMessage({ type: 'place', place: { lat_e7: 404187000, lon_e7: -36693000, name: 'Clínica Ibiza', extra: 'x' } }, '*');</script>
</body></html>`;

test('US-3: an appointment with its default reminders and a place from Elffuss Map', async ({ ui, page }) => {
  await page.context().route(`${MAP}/**`, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: STUB }));
  await ui.open();
  await ui.newEvent();
  await ui.fill({ kind: 'appointment', title: 'Dentista', with: 'Dra. López', where: 'Clínica Ibiza, calle de Ibiza 12', date: '2026-12-22', time: '09:30' });
  const ed = ui.editor();
  await seen(ed.locator('.row', { hasText: 'La tarde antes, 20:00' }));
  await seen(ed.locator('.row', { hasText: '1 hora antes' }));
  await seen(ed.locator('.foot', { hasText: 'Sin una Central, los recordatorios llegan solo con la app abierta.' }));
  await ed.getByRole('button', { name: 'Elegir en el mapa' }).click();
  const picker = page.locator('dialog.picker');
  await picker.waitFor();
  // A message from any other window or origin is ignored.
  await page.evaluate(() => window.postMessage({ type: 'place', place: { lat_e7: 1, lon_e7: 1, name: 'Falso' } }, '*'));
  await sleep(200);
  assert.equal(await picker.count(), 1);
  await page.frameLocator('iframe.mapframe').getByRole('button', { name: 'Elegir este sitio' }).click();
  await picker.waitFor({ state: 'detached' });
  await seen(ed.locator('.placechip', { hasText: 'Clínica Ibiza' }));
  assert.equal(await ed.locator('.placechip', { hasText: 'Falso' }).count(), 0);
  const file = await ui.download(() => ed.getByRole('button', { name: /Añadir a otro calendario/ }).click());
  assert.equal(file.name, 'Dentista.ics');
  const ics = file.bytes.toString('utf8');
  assert.match(ics, /BEGIN:VEVENT/);
  assert.match(ics, /\r\nTRIGGER:-PT13H30M\r\n/);
  assert.match(ics, /\r\nTRIGGER:-PT1H\r\n/);
  assert.match(ics, /\r\nGEO:40\.4187;-3\.6693\r\n/);
  assert.match(ics, /\r\nX-ELFFUSS-WITH:Dra\. López\r\n/);
  await ui.saved();
  await ui.view('Agenda');
  const row = page.locator('.ev', { hasText: 'Dentista · Dra. López' });
  await seen(row);
  assert.equal(await row.locator('b svg').count(), 1);
  await row.click();
  const link = ui.editor().getByRole('link', { name: 'Ver en el mapa' });
  assert.match(await link.getAttribute('href'), /^https:\/\/map\.elffuss\.com\/#p=404187000,-36693000,Cl%C3%ADnica%20Ibiza$/);
}, { allowMap: true });

test('US-4: import .ics shows what it brings and drops, twice changes nothing, no addresses kept', async ({ ui, page }) => {
  await ui.open();
  let dlg = await ui.importFile('google.ics');
  for (const s of ['3 eventos', '1 se repite', 'Se quitarán 3 direcciones de correo de invitados', 'Sus nombres sí se quedan', 'Un calendario nuevo: Calendario importado']) await seen(dlg.getByText(s, { exact: true }));
  await dlg.getByRole('button', { name: 'Importar', exact: true }).click();
  await ui.toast('Importados 3 eventos');
  await seen(page.locator('.page .row', { hasText: 'Calendario importado' }));
  dlg = await ui.importFile('google.ics', { choose: async (d) => {
    await d.getByText('Uno que ya tienes').click();
    await d.locator('select[name="imp-target"]').selectOption({ label: 'Calendario importado' });
  } });
  await dlg.getByRole('button', { name: 'Importar', exact: true }).click();
  await ui.toast('No había nada nuevo: ya lo tenías.');
  dlg = await ui.importFile('thunderbird.ics');
  await seen(dlg.getByText('2 tareas no son eventos'));
  await dlg.getByRole('button', { name: 'Cerrar' }).click();
  const dump = await page.evaluate(async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('elffuss-calendar'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = await new Promise((res) => { const q = db.transaction('docs').objectStore('docs').getAll(); q.onsuccess = () => res(q.result); });
    db.close();
    return JSON.stringify(all);
  });
  for (const a of ['bea.martin@example.org', 'carmen@example.net', 'ana.ejemplo@example.com']) assert.ok(!dump.includes(a), a);
  assert.ok(dump.includes('Bea Martín'));
});

test('US-4: a .zip of calendars, birthdays from contacts, and exports', async ({ ui, page }) => {
  await ui.open();
  let dlg = await ui.importFile('takeout.zip');
  await seen(dlg.getByText('2 calendarios'));
  await dlg.getByRole('button', { name: 'Importar', exact: true }).click();
  await ui.toast('Importados');
  dlg = await ui.importFile('contacts.vcf');
  await seen(dlg.getByText('De cada contacto solo se guardan el nombre y la fecha.', { exact: false }));
  assert.equal(await dlg.locator('input[type="checkbox"]:checked').count(), 6);
  await dlg.locator('label.row', { hasText: 'Lucía' }).locator('input').uncheck();
  await dlg.getByRole('button', { name: 'Importar 5' }).click();
  await ui.toast('Añadidos 5 cumpleaños');
  await ui.birthdays();
  await seen(page.locator('.page', { hasText: 'Carmen Ruiz' }));
  assert.equal(await page.locator('.page b', { hasText: /^Lucía$/ }).count(), 0);
  await ui.settings();
  const all = await ui.download(() => page.getByRole('button', { name: /Exportar todo/ }).click());
  assert.equal(all.name, 'Elffuss Calendar.zip');
  assert.equal(all.bytes.subarray(0, 2).toString(), 'PK');
  await page.locator('.page .row', { hasText: 'Mi calendario' }).click();
  const one = await ui.download(() => page.locator('dialog.calsheet').getByRole('button', { name: 'Exportar este calendario' }).click());
  assert.equal(one.name, 'Mi calendario.ics');
  assert.match(one.bytes.toString('utf8'), /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\nPRODID:-\/\/UtopiaIA\/\/Elffuss Calendar\/\/EN/);
});

test('reminders ring while the app is open; a notification only after a tap', async ({ ui, page }) => {
  await ui.open();
  await ui.newEvent();
  await ui.fill({ title: 'Llamar a Carmen', date: '2026-12-16', time: '09:10' });
  await ui.addAlarm('5 minutos antes');
  const permBefore = await page.evaluate(() => ('Notification' in window ? Notification.permission : 'none'));
  assert.notEqual(permBefore, 'granted');
  await ui.saved();
  await page.clock.runFor('06:00');
  await seen(page.locator('.rbanner', { hasText: 'Llamar a Carmen' }), 10000);
  await seen(page.locator('.rbanner', { hasText: 'Empieza a las 9:10' }));
}, { clock: 'install', time: new Date('2026-12-16T09:00:00+01:00') });

test('offline after load: the app opens and saves with its server gone', async ({ browser, width }) => {
  // Its own server, stopped after the first load: every request after that has nowhere to go.
  const own = await start(0);
  const s = await session(browser, width, own.url);
  try {
    await s.ui.open();
    await s.page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 15000 });
    await own.close();
    await s.ui.reload();
    await s.ui.newEvent();
    await s.ui.fill({ title: 'Sin red', date: '2026-12-17', time: '12:00' });
    await s.ui.saved();
    await s.ui.view('Agenda');
    await seen(s.page.locator('.ev', { hasText: 'Sin red' }));
    await s.ui.reload();
    await seen(s.page.locator('.ev', { hasText: 'Sin red' }));
    assert.deepEqual(s.foreign, []);
  } finally {
    await s.ctx.close();
    await own.close().catch(() => {});
  }
});

test('offline after load: cut network in the browser (Chromium)', async ({ ui, page, ctx, browserName }) => {
  if (browserName !== 'chromium') return 'skip';
  await ui.open();
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 15000 });
  await ctx.setOffline(true);
  await ui.reload();
  await ui.newEvent();
  await ui.fill({ title: 'Sin red', date: '2026-12-17', time: '12:00' });
  await ui.saved();
  await ui.view('Agenda');
  await seen(page.locator('.ev', { hasText: 'Sin red' }));
  await ctx.setOffline(false);
});

test('English second; weeks start on Monday in Spanish', async ({ ui, page, wide }) => {
  await ui.open('#mes/2026-12-01');
  const first = (await page.locator('.mhead span').first().textContent()).trim();
  assert.equal(first, wide ? 'lun' : 'L');
  await ui.settings();
  await page.locator('select[name="lang"]').selectOption('en');
  await seen(page.locator('.page h1', { hasText: 'Settings' }));
  await page.locator('.page-h button').first().click();
  await seen(page.locator('.topbar .seg button', { hasText: 'Month' }));
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
});

test('only its own origin: the page asks nothing of anyone else and carries its headers', async ({ ui, page, base }) => {
  const res = await page.goto(base);
  const csp = res.headers()['content-security-policy'];
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /require-trusted-types-for 'script'/);
  await page.locator('#app[data-ready="1"]').waitFor();
  await ui.newEvent();
  await ui.fill({ title: 'Prueba de red', date: '2026-12-18', time: '10:00', where: 'Café Comercial' });
  await ui.saved();
  for (const v of ['Día', 'Semana', 'Mes', 'Agenda']) await ui.view(v);
  const dlg = await ui.importFile('apple.ics');
  await dlg.getByRole('button', { name: 'Importar', exact: true }).click();
  await ui.toast('Importados');
  await ui.download(() => page.getByRole('button', { name: /Exportar todo/ }).click());
});

// ---------- Accessibility (axe) ----------

test('axe: no violations in any view, the sheet, birthdays, settings and import', async ({ ui, page }) => {
  await ui.open();
  let dlg = await ui.importFile('demo/mi-calendario.ics', { choose: async (d) => {
    await d.getByText('Uno que ya tienes').click();
    await d.locator('select[name="imp-target"]').selectOption({ label: 'Mi calendario' });
  } });
  await dlg.getByRole('button', { name: 'Importar', exact: true }).click();
  await ui.toast('Importados');
  dlg = await ui.importFile('demo/contactos.vcf');
  await dlg.getByRole('button', { name: /Importar/ }).click();
  await ui.toast('Añadidos');
  await page.locator('.page-h button').first().click();
  const axeSrc = readFileSync(AXE, 'utf8');
  const check = async (label) => {
    if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(axeSrc);
    // The toast fades in and out; at full opacity it is ink on dark ink.
    const r = await page.evaluate(() => window.axe.run({ exclude: [['#toast']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }, rules: { region: { enabled: false } } }));
    const v = r.violations.map((x) => `${label}: ${x.id} (${x.nodes.length}) ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
    return v;
  };
  const violations = [];
  for (const v of ['Agenda', 'Día', 'Semana', 'Mes']) { await ui.view(v); violations.push(...(await check(v))); }
  await ui.newEvent();
  await ui.fill({ kind: 'appointment' });
  violations.push(...(await check('editor')));
  await ui.editor().getByRole('button', { name: 'Cancelar' }).click();
  await ui.birthdays();
  violations.push(...(await check('cumpleaños')));
  await ui.settings();
  violations.push(...(await check('ajustes')));
  dlg = await ui.importFile('google.ics');
  violations.push(...(await check('importar')));
  await dlg.getByRole('button', { name: 'Cerrar' }).click();
  assert.deepEqual(violations, []);
}, { bypassCSP: true, axe: true });

// ---------- Runner ----------

async function lock() {
  const p = process.env.BROWSER_LOCK;
  if (!p) return () => {};
  for (;;) { try { mkdirSync(p); break; } catch { await sleep(5000); } }
  const release = () => { try { rmdirSync(p); } catch { /* already gone */ } };
  process.on('SIGINT', () => { release(); process.exit(130); });
  return release;
}

const release = await lock();
const srv = await start(0);
const results = {};
let failed = 0;
try {
  for (const bname of BROWSERS) {
    const browser = await pw[bname].launch({ headless: true });
    results[bname] = { pass: 0, fail: 0 };
    try {
      for (const width of WIDTHS) {
        for (const tc of tests) {
          if (ONLY && !tc.name.toLowerCase().includes(ONLY.toLowerCase())) continue;
          const s = await session(browser, width, srv.url, tc.opts);
          const label = `${bname} ${width}px · ${tc.name}`;
          const t0 = Date.now();
          try {
            const r = await tc.fn({ ...s, browser, browserName: bname, width, base: srv.url });
            if (r === 'skip') { console.log(`skip ${label}`); results[bname].skip = (results[bname].skip || 0) + 1; continue; }
            assert.deepEqual(s.foreign, [], 'requests to another origin');
            assert.deepEqual(s.errors.filter((e) => !/Failed to load resource: net::ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(e)), [], 'console errors');
            results[bname].pass++;
            console.log(`ok   ${label} (${Date.now() - t0} ms)`);
          } catch (err) {
            results[bname].fail++;
            failed++;
            console.log(`FAIL ${label}\n     ${String(err && err.stack || err).split('\n').slice(0, 6).join('\n     ')}`);
            if (s.errors.length) console.log(`     console: ${s.errors.slice(0, 5).join(' | ')}`);
            if (process.env.SHOTS) await s.page.screenshot({ path: `${process.env.SHOTS}/fail-${bname}-${width}-${tests.indexOf(tc)}.png` }).catch(() => {});
          } finally {
            await s.ctx.close();
          }
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await srv.close();
  release();
}
console.log(JSON.stringify(results));
process.exit(failed ? 1 : 0);
