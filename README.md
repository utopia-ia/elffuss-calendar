<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- Copyright (c) 2026 UtopiaIA -->

# Elffuss Calendar

A calendar that keeps your days on your own device. Events, appointments (with whom, where, and
reminders the evening before and an hour before) and birthdays (with the age, when you know the
year). It lives at **[calendar.elffuss.com](https://calendar.elffuss.com)** and is part of
**[Elffuss](https://elffuss.com)**. More from the team at
**[huggingface.co/UtopiaIA](https://huggingface.co/UtopiaIA)**.

| Phone | Desktop |
|---|---|
| ![Agenda on a phone](docs/screens/390-agenda.png) | ![Month on a desktop](docs/screens/1280-mes.png) |

## Step 0: everything on this device

This first step needs no account and no server. What you write is stored in your browser
(IndexedDB, database `elffuss-calendar`) and nowhere else. After the page has loaded, it makes no
request to any other address, and it works with no connection at all.

- **Views:** Agenda (the phone's default), Day, Week and Month (the default from 900 px wide).
  «Hoy», arrows or a swipe to move, and a tap on an empty slot starts an event at that time.
- **Time zones:** events with a zone follow the clock when you travel; all-day events stay on
  their dates; floating times stay at their wall-clock time. All from the browser's own `Intl`
  data, with no time library.
- **Repeating events:** daily, weekly, monthly and yearly rules, including «the second Sunday»,
  «the last Friday» and «the last working day of the month». Changing one occurrence asks:
  «Solo este», «Este y los siguientes» or «Todos».
- **Birthdays:** a yearly list in order, «cumple 86» when the year is known, 29 February shown
  on 28 February in common years.
- **Living with Google, Apple and Outlook, by files only:** import `.ics`, a `.zip` of them
  (Google Takeout), or contacts as `.vcf` (only names and birthdays are read). Before anything is
  written, a sheet says what the file has and what is left out, for example the guests' e-mail
  addresses, which are never stored. Importing the same file twice changes nothing. Export one
  calendar, all of them (`.zip`), or a single event for your phone's own calendar and alarms.
- **Reminders:** in this step they ring only while the app is open (a banner, and a system
  notification once you allow it with a tap). «Añadir a otro calendario» hands one event to your
  phone's calendar for its own alarms.
- **Places:** type an address, or pick a point with «Elegir en el mapa», which opens
  [Elffuss Map](https://map.elffuss.com)'s picker in a frame and accepts one place back from
  that exact origin only.
- **Keeping it:** the app asks the browser to keep its data, suggests installing it on the home
  screen, and after 30 days without a copy suggests exporting one.

Syncing between your devices and sharing calendars with people come in a later step.

## Run it

It is plain HTML, CSS and JavaScript modules: no build step, no framework, no runtime
dependency.

```sh
node tests/e2e/serve.mjs 8787     # serves the app with the production headers
```

Then open `http://127.0.0.1:8787/`.

## Tests

```sh
npm test                           # node --test: iCalendar, rules, zones, vCard, zip, store, model
PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node tests/e2e/run.mjs
```

The end-to-end suite runs every story at 390 and 1280 px in Chromium and WebKit, under the real
Content-Security-Policy, fails on any request to another origin, and runs axe on every view.
Recurrence expansion is checked against vectors generated once with python-dateutil
(`tests/fixtures/gen-rrule-vectors.py`).

## Deploying

Static files. The response headers the app is built for are in
[`deploy/headers.txt`](deploy/headers.txt) (enforced, not report-only): a strict
Content-Security-Policy with Trusted Types, `frame-ancestors 'none'`, and a frame allowance for
the map picker only.

## Layout

```
index.html, app.css, manifest.webmanifest, sw.js
src/app.js            shell, routing, views
src/views/            agenda, grid (day/week), month, editor, birthdays, settings, search, picker
src/model/            occurrences, repeating-event edits, import/export, places
src/ics/              parse, write, tz (Intl + CLDR Windows zones), rrule, vcard, zip
src/store/            documents with per-field clocks (ready for sync without migration)
src/i18n/             es.js (first), en.js
tests/                unit (node --test), e2e (Playwright), fixtures
```

## Licence

Apache-2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). The Archivo font is under the SIL Open
Font License (`fonts/OFL-Archivo.txt`). The Windows time-zone table comes from the Unicode CLDR
(`vendor/cldr/`).

---

## En castellano

Un calendario que guarda tus días en tu propio aparato: eventos, citas (con quién, dónde y avisos
la tarde antes y una hora antes) y cumpleaños (con la edad si sabes el año). Vive en
**[calendar.elffuss.com](https://calendar.elffuss.com)** y forma parte de
**[Elffuss](https://elffuss.com)**.

**Paso 0: todo en este aparato.** No hace falta cuenta ni servidor. Lo que escribes se guarda en
el navegador y en ningún otro sitio; una vez cargada, la página no pide nada a ninguna otra
dirección y funciona sin conexión.

- Vistas de agenda (la del móvil), día, semana y mes (la del ordenador), con «Hoy», flechas o
  deslizar, y un toque en un hueco vacío para crear un evento a esa hora.
- Eventos que se repiten; al cambiar uno, te pregunta «Solo este», «Este y los siguientes» o
  «Todos».
- Cumpleaños en orden, con «cumple 86» cuando se sabe el año; el 29 de febrero sale el 28 en los
  años que no son bisiestos.
- Con Google, Apple y Outlook, solo por archivos: importas `.ics`, un `.zip` con varios o tus
  contactos `.vcf` (solo nombres y fechas). Antes de guardar nada te dice qué trae y qué deja
  fuera, como las direcciones de correo de los invitados, que nunca se guardan. Exportas un
  calendario, todos o un solo evento para el calendario del móvil.
- Los recordatorios, en este paso, llegan solo con la app abierta.
- El sitio se escribe o se elige en Elffuss Map.

La sincronización entre tus aparatos y compartir calendarios llegan en un paso posterior.

Licencia Apache-2.0.
