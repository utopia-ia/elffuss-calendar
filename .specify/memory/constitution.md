<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- Copyright (c) 2026 UtopiaIA -->

# Elffuss Calendar constitution

These rules hold for every change. A change that breaks one is not merged, whatever it adds.

## I. Your days are yours

The calendar keeps a person's data on that person's devices. In step 0 nothing leaves the device:
after the page loads, it asks nothing of any other origin. Later steps may sync between the
person's own devices and share with people they choose, end to end encrypted; never through a
server of ours that can read events.

## II. No third party

No analytics, no telemetry, no advertising, no script, font, image or style from another origin.
The only other origin the page may frame is Elffuss Map's place picker, opened by the person, and
its messages are accepted from that exact origin only.

## III. Files are the bridge

Google, Apple and Outlook are reached through files the person exports and imports (`.ics`,
`.zip`, `.vcf`), never through their accounts. Before an import writes anything, the person sees
what the file brings and what is left out. Importing the same file twice changes nothing. What
the calendar does not understand is kept for export, on the person's own devices only.

## IV. Keep less

Guests' e-mail addresses are dropped on import. From a contacts file only names and birthdays are
read. An imported calendar named like an e-mail address is renamed. A deletion empties the values
of what was deleted.

## V. Strict by construction

The app runs under an enforced Content-Security-Policy with Trusted Types: no inline script or
style, no HTML strings (the DOM is built with `createElement` and `textContent`), one Trusted
Types policy and it only names the service worker. The header set lives in `deploy/headers.txt`
and the end-to-end tests run under it.

## VI. Data shaped for tomorrow

Events are documents with per-field clocks, in the shape of the personal-collections contract, so
sync can be added without migrating anyone's data. Local-only fields (`x`, `person`, `alarms`,
`source`) are named in code and stripped from anything addressed to another person.

## VII. Spanish first, English second

Every string exists in both. Dates, weeks and times come from `Intl` in the person's locale; weeks
start on Monday in Spain.

## VIII. Plain and honest words

The interface says what happens, in plain Spanish: «Se guarda en este aparato», «Sin una Central,
los recordatorios llegan solo con la app abierta». It does not promise what this step does not do.

## IX. Accessible and usable by hand

Every action works by keyboard; every view passes axe at 390 and 1280 px; touch targets are
comfortable on a phone; reduced motion is respected.

## X. Tested before it is called done

Pure modules (parsing, writing, recurrence, zones, store) are tested with `node --test`, with
recurrence checked against a reference implementation. Every user story has an end-to-end test
at 390 and 1280 px in Chromium and WebKit, which fails on any request to another origin.

## XI. Small, plain, ours

Plain ES modules, no framework, no bundler, no runtime dependency. Anything vendored is pinned in
`vendor/` with its licence. Every source file carries the Apache-2.0 SPDX line and the UtopiaIA
copyright.
