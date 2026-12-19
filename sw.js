// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Serves the app offline. Same-origin GET requests come from the cache and are refreshed in the
// background; nothing else is touched. No push handler in step 0.

const CACHE = 'elffuss-calendar-0.1.0-1';
const FILES = [
  './',
  'index.html',
  'app.css',
  'manifest.webmanifest',
  'fonts/archivo-latin.woff2',
  'fonts/archivo-latin-ext.woff2',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
  'src/app.js',
  'src/config.js',
  'src/dom.js',
  'src/i18n.js',
  'src/i18n/en.js',
  'src/i18n/es.js',
  'src/ics/civil.js',
  'src/ics/lines.js',
  'src/ics/parse.js',
  'src/ics/rrule.js',
  'src/ics/tz.js',
  'src/ics/vcard.js',
  'src/ics/windows-zones.js',
  'src/ics/write.js',
  'src/ics/zip.js',
  'src/model/events.js',
  'src/model/files.js',
  'src/model/occurrences.js',
  'src/model/place.js',
  'src/model/series.js',
  'src/reminders.js',
  'src/store/merge.js',
  'src/store/store.js',
  'src/ui.js',
  'src/views/agenda.js',
  'src/views/birthdays.js',
  'src/views/editor.js',
  'src/views/grid.js',
  'src/views/month.js',
  'src/views/picker.js',
  'src/views/search.js',
  'src/views/settings.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('elffuss-calendar-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const key = req.mode === 'navigate' ? new Request(new URL('./', self.location).href) : req;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(key, { ignoreSearch: true });
    const fresh = fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') cache.put(key, res.clone());
      return res;
    }).catch(() => null);
    if (hit) { e.waitUntil(fresh); return hit; }
    return (await fresh) || cache.match('./') || Response.error();
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./');
  }));
});
