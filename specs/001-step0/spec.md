<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- Copyright (c) 2026 UtopiaIA -->

# Feature specification: Elffuss Calendar, step 0 (on this device only)

**Status:** implemented · **Address:** https://calendar.elffuss.com

Step 0 is a complete calendar that works on one device with no account, no server and no
connection after the first load. Sync between a person's devices, sharing with people and
reminders with the app closed are later steps and are not part of this one.

## User stories

### US-1: See my days and add an event (P1)

Ana opens the calendar. On a phone she sees **Agenda**: today first, then the coming days with
their events; on a wide screen she sees **Mes** with her calendars on the left. She taps «+»,
writes «Cena con Bea», picks Saturday 21:00, «1 hora antes», and saves. It shows at once.

1. The first time, the app creates «Mi calendario» and «Cumpleaños» and shows Agenda (phone) or
   Mes (900 px and wider), with one line: «Se guarda en este aparato. No sale de ahí salvo que lo
   exportes.» The last view used is remembered on the device.
2. Agenda, Día, Semana and Mes each have «Hoy», arrows (and a swipe on touch screens) to move,
   and a tap on an empty slot starts a new event at that time (the half hour in Día and Semana,
   the day in Mes).
3. An event that repeats («Cada semana, lunes y miércoles, hasta junio»): editing or deleting one
   occurrence asks «Solo este» / «Este y los siguientes» / «Todos».
4. Timed events have a zone (the device's by default): after a trip they show in the new local
   time, with the original zone's time under them when it differs; all-day events stay on their
   dates; floating times stay at their wall-clock time.
5. Everything survives a reload and works with the network cut after the first load.

### US-2: Birthdays (P1)

Ana adds «la abuela, 3 de marzo, 1941». It shows every year with «cumple 86». The «Cumpleaños»
list shows the next ones in order, with how many days are left.

1. Without a year, no age is shown.
2. 29 February shows on 28 February in common years.
3. From a contacts file (`.vcf`) only names and birthdays are read; the sheet lists them with
   checkboxes, all on.

### US-3: Appointments (P1)

«Nuevo → Cita»: with whom, where (text, or a point picked on Elffuss Map), when; reminders the
evening before at 20:00 and one hour before by default. Shown with its own small mark in every
view.

### US-4: Import and export (P1)

Import `.ics`, a `.zip` of `.ics`, or `.vcf` (birthdays only). Before anything is written the sheet
says what the file has (events, how many repeat, the years they span, birthdays) and what is left
out, in plain words («Se quitarán 37 direcciones de correo de invitados», «2 tareas no son
eventos»). The person picks a new calendar (default, named from the file) or one they have.
Importing the same file twice changes nothing. Export one calendar, all of them (`.zip`), or one
event.

## Rules

- **Storage:** IndexedDB database `elffuss-calendar`: collections and documents with per-field
  clocks (last writer wins per field, deletes as tombstones that keep no values). The app asks for
  persistent storage, suggests installing it on the home screen, and after 30 days without an
  export shows «Haz una copia» once.
- **Reminders:** up to three per event, personal (never part of the event). In this step they ring
  only while the app is open: an in-app banner, and a system notification only after the person
  taps to allow it. The sheet says so in one line and offers «Añadir a otro calendario», a one-event
  `.ics` the phone's own calendar opens with its alarms.
- **Place:** text, or «Elegir en el mapa», which opens `https://map.elffuss.com/pick.html` in a
  frame and accepts one `place` by `postMessage` from that exact origin and frame only:
  `{ type: 'place', place: { lat_e7, lon_e7, name?, note?, accuracy_m? } }`, coordinates as
  integers in degrees × 10⁷; anything else is refused.
- **Import:** RFC 5545, tolerant; `VEVENT` only (tasks, journal notes and free/busy blocks are
  counted and skipped); IANA, Windows (CLDR table) and custom `VTIMEZONE` zones; the RRULE subset
  `FREQ` DAILY/WEEKLY/MONTHLY/YEARLY with `INTERVAL`, `COUNT`, `UNTIL` (inclusive), `BYDAY` (with
  ordinals), `BYMONTHDAY`, `BYMONTH`, `BYSETPOS`, `WKST`; other rules are copied date by date for
  two years and marked «repetición simplificada»; overrides (`RECURRENCE-ID`), `EXDATE`, `RDATE`;
  attendees keep their names only; unknown properties are kept for export on this device. Limits:
  20 MB per file, 50 000 events per import, 20 000 per calendar.
- **Export:** RFC 5545 with `PRODID:-//UtopiaIA//Elffuss Calendar//EN`, CRLF, lines folded at 75
  octets without splitting a character, one `VTIMEZONE` per zone generated from `Intl`, UIDs kept.
- **Language:** Spanish first, English second (Ajustes); every string in both; Monday-first weeks
  in Spanish.
- **Installable:** manifest, own icons, a service worker that serves the app offline. No push.
- **Headers:** see `deploy/headers.txt`. The page frames only the map picker and is never framed.

## Out of step 0

Sync between devices, sharing with a chat, event cards in chats, the assistant's calendar tool,
public holidays, and reminders with the app closed.

## Success criteria

- Every story above passes its end-to-end test at 390 and 1280 px in Chromium and WebKit.
- No request to any other origin after load (the map picker only when the person opens it).
- With the network cut after load, every story works.
- axe finds no violation in any view at 390 and 1280 px.
