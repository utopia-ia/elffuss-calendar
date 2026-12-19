// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Birthdays from a contacts file (vCard 2.1, 3 and 4). Only FN (or N) and BDAY are read; every
// other field (phones, e-mails, addresses, photos, notes) is skipped while parsing and never
// returned, so it cannot be stored.

import { decodeText, parseLine, unescapeText, cleanShown, clip } from './lines.js';
import { daysInMonth } from './civil.js';

function unfoldVcf(text) {
  const raw = text.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    let line = raw[i];
    if (/^[ \t]/.test(line) && out.length) { out[out.length - 1] += line.slice(1); continue; }
    // vCard 2.1 quoted-printable soft breaks: a line ending in '=' continues on the next.
    if (/ENCODING=QUOTED-PRINTABLE/i.test(line)) {
      while (line.endsWith('=') && i + 1 < raw.length) { line = line.slice(0, -1) + raw[++i]; }
    }
    if (line.trim()) out.push(line);
  }
  return out;
}

function decodeQP(s) {
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { bytes.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(...new TextEncoder().encode(s[i]));
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes));
}

function valueOf(p) {
  let v = p.value;
  if (/^quoted-printable$/i.test(p.params.ENCODING || '')) v = decodeQP(v);
  return v;
}

function parseBday(p) {
  if (/^text$/i.test(p.params.VALUE || '')) return null;
  const v = p.value.trim();
  let y = null, m, d;
  let r = /^(\d{4})-?(\d{2})-?(\d{2})(?:T.*)?$/.exec(v);
  if (r) { y = +r[1]; m = +r[2]; d = +r[3]; }
  else {
    r = /^--(\d{2})-?(\d{2})$/.exec(v);
    if (!r) return null;
    m = +r[1]; d = +r[2];
  }
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(2024, m)) return null;
  if (p.params['X-APPLE-OMIT-YEAR'] != null || y === 1604 || (y != null && (y < 1900 || y > 2100))) y = null;
  return { year: y, month: m, day: d };
}

/** Returns { people: [{ name, month, day, year }], stats: { contacts, withoutBirthday, unreadable } }. */
export function parseVCF(input) {
  const lines = unfoldVcf(decodeText(input));
  const people = [];
  const stats = { contacts: 0, withoutBirthday: 0, unreadable: 0 };
  let cur = null;
  for (const line of lines) {
    const p = parseLine(line);
    const name = p.name.includes('.') ? p.name.slice(p.name.indexOf('.') + 1) : p.name;
    if (name === 'BEGIN' && /^vcard$/i.test(p.value.trim())) { cur = { fn: '', n: '', bday: null, badBday: false }; continue; }
    if (!cur) continue;
    if (name === 'END' && /^vcard$/i.test(p.value.trim())) {
      stats.contacts++;
      const who = cur.fn || cur.n;
      if (!cur.bday) { if (cur.badBday) stats.unreadable++; else stats.withoutBirthday++; }
      else if (!who) stats.unreadable++;
      else people.push({ name: clip(who, 200)[0], ...cur.bday });
      cur = null;
      continue;
    }
    if (name === 'FN') cur.fn = cleanShown(unescapeText(valueOf(p)));
    else if (name === 'N' && !cur.n) {
      const parts = valueOf(p).split(';').map((s) => cleanShown(unescapeText(s)));
      const [family = '', given = '', additional = '', prefix = '', suffix = ''] = parts;
      cur.n = [prefix, given, additional, family, suffix].filter(Boolean).join(' ');
    } else if (name === 'BDAY') {
      const b = parseBday(p);
      if (b) cur.bday = b; else cur.badBday = true;
    }
    // Everything else is ignored on purpose.
  }
  return { people, stats };
}
