// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Captures of the main screens at 390 and 1280 px with the fictional demo data
// (tests/fixtures/demo), for docs/screens/ and for design review.
//
//   PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node tests/e2e/screens.mjs [outDir]

import { mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './serve.mjs';

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OUT = process.argv[2] || join(ROOT, 'docs/screens');
const FIX = join(ROOT, 'tests/fixtures');
const NOW = new Date('2026-12-16T09:05:00+01:00');
const BROWSER = process.env.BROWSER || 'chromium';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function lock() {
  const p = process.env.BROWSER_LOCK;
  if (!p) return () => {};
  for (;;) { try { mkdirSync(p); break; } catch { await sleep(5000); } }
  return () => { try { rmdirSync(p); } catch { /* gone */ } };
}

async function importFile(page, wide, file, existing) {
  if (!(await page.locator('.page h1', { hasText: 'Ajustes' }).isVisible())) {
    if (wide) await page.locator('.side .side-link', { hasText: 'Ajustes' }).click();
    else await page.locator('.topbar .gear').click();
  }
  const chooserP = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Importar un archivo/ }).click();
  await (await chooserP).setFiles(join(FIX, file));
  const dlg = page.locator('dialog.import');
  await dlg.waitFor();
  return dlg;
}

async function quiet(page) {
  await page.locator('#toast.on').waitFor({ state: 'hidden', timeout: 6000 }).catch(() => {});
  await page.mouse.move(1, 1);
  await sleep(150);
}

const release = await lock();
const srv = await start(0);
mkdirSync(OUT, { recursive: true });
const browser = await pw[BROWSER].launch({ headless: true, args: BROWSER === 'chromium' ? ['--lang=es-ES'] : [] });
try {
  for (const width of [390, 1280]) {
    const wide = width >= 900;
    const ctx = await browser.newContext({ viewport: { width, height: wide ? 800 : 844 }, deviceScaleFactor: wide ? 1 : 2, locale: 'es-ES', timezoneId: 'Europe/Madrid', acceptDownloads: true });
    const page = await ctx.newPage();
    await page.clock.setFixedTime(NOW);
    const shot = async (name) => { await quiet(page); await page.screenshot({ path: join(OUT, `${width}-${name}.png`) }); };
    await page.goto(srv.url);
    await page.locator('#app[data-ready="1"]').waitFor();

    // Seed: demo events into «Mi calendario», «Familia» as a new calendar, birthdays from contacts.
    let dlg = await importFile(page, wide, 'demo/mi-calendario.ics');
    await dlg.getByText('Uno que ya tienes').click();
    await dlg.locator('select[name="imp-target"]').selectOption({ label: 'Mi calendario' });
    await dlg.getByRole('button', { name: 'Importar', exact: true }).click();
    dlg = await importFile(page, wide, 'demo/familia.ics');
    await dlg.getByRole('button', { name: 'Importar', exact: true }).click();
    dlg = await importFile(page, wide, 'demo/contactos.vcf');
    await dlg.getByRole('button', { name: /Importar/ }).click();
    await page.locator('.page-h button').first().click();

    // Views.
    await page.locator('.topbar .seg button', { hasText: 'Agenda' }).click();
    await shot('agenda');
    await page.locator('.notice .x').click();
    await page.locator('.topbar .seg button', { hasText: 'Mes' }).click();
    await shot('mes');
    await page.locator('.topbar .seg button', { hasText: 'Semana' }).click();
    await shot('semana');
    await page.locator('.topbar .seg button', { hasText: 'Día' }).click();
    await shot('dia');

    // The sheet: a new appointment, as in the approved screen.
    await (wide ? page.locator('.topbar .new') : page.locator('.fab')).click();
    const ed = page.locator('dialog.editor');
    await ed.locator('.kinds button[data-kind="appointment"]').click();
    await ed.locator('input[name="title"]').fill('Dentista');
    await ed.locator('input[name="with"]').fill('Lucía');
    await ed.locator('input[name="where"]').fill('Clínica Ibiza, calle de Ibiza 12');
    await ed.locator('input[name="start-date"]').fill('2027-01-12');
    await ed.locator('input[name="start-time"]').fill('09:30');
    await ed.locator('input[name="start-time"]').dispatchEvent('change');
    await ed.locator('textarea[name="notes"]').fill('Llevar la tarjeta del seguro');
    await ed.locator('textarea[name="notes"]').blur();
    await ed.locator('.sheet-body').evaluate((el) => { el.scrollTop = 0; });
    await shot('cita');
    await ed.locator('.sheet-body').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await shot('cita-recordatorios');
    await ed.getByRole('button', { name: 'Cancelar' }).click();

    // Birthdays, settings, import summary.
    if (wide) await page.locator('.side .side-link', { hasText: 'Cumpleaños' }).click();
    else { await page.locator('.topbar .gear').click(); await page.getByRole('button', { name: 'Ver los cumpleaños' }).click(); }
    await page.locator('.page h1', { hasText: 'Cumpleaños' }).waitFor();
    await shot('cumpleanos');
    await page.locator('.page-h button').first().click();
    if (wide) await page.locator('.side .side-link', { hasText: 'Ajustes' }).click();
    else await page.locator('.topbar .gear').click();
    await shot('ajustes');
    dlg = await importFile(page, wide, 'google.ics');
    await shot('importar');
    await dlg.getByRole('button', { name: 'Cerrar' }).click();
    await page.locator('.page-h button').first().click();
    await ctx.close();
  }
} finally {
  await browser.close();
  await srv.close();
  release();
}
console.log(`screens in ${OUT}`);
