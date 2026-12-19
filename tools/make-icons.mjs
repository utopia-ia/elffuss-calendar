// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Renders icons/icon.svg and icons/maskable.svg to the PNG sizes the manifest and iOS need.
// Usage: PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node tools/make-icons.mjs

import { fileURLToPath, pathToFileURL } from 'node:url';

const pw = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../', import.meta.url));
const browser = await pw.chromium.launch({ headless: true });
try {
  for (const [src, out, size] of [
    ['icons/icon.svg', 'icons/icon-192.png', 192], ['icons/icon.svg', 'icons/icon-512.png', 512],
    ['icons/maskable.svg', 'icons/maskable-512.png', 512], ['icons/maskable.svg', 'icons/apple-touch-icon.png', 180],
  ]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.goto(pathToFileURL(`${root}${src}`).href);
    await page.screenshot({ path: `${root}${out}`, omitBackground: true });
    await page.close();
  }
} finally {
  await browser.close();
}
