// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Content lines shared by iCalendar (RFC 5545) and vCard (RFC 6350): decoding, unfolding,
// parsing a line into name/params/value, text escapes, and folding at 75 octets.

const utf8 = new TextEncoder();

/** Bytes or text → text. A BOM is dropped; an invalid byte becomes U+FFFD. */
export function decodeText(input) {
  if (typeof input === 'string') return input.replace(/^\uFEFF/, '');
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/^\uFEFF/, '');
}

/** Unfolds (CRLF or LF followed by a space or a tab) and splits into non-empty lines. */
export function unfold(text) {
  return text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n').filter((l) => l.trim().length);
}

/** One content line → { name, params, value, raw }. Never throws. */
export function parseLine(line) {
  const n = line.length;
  let i = 0;
  while (i < n && line[i] !== ';' && line[i] !== ':') i++;
  const name = line.slice(0, i).trim().toUpperCase();
  const params = {};
  while (i < n && line[i] === ';') {
    i++;
    let k = i;
    while (k < n && line[k] !== '=' && line[k] !== ';' && line[k] !== ':') k++;
    const pname = line.slice(i, k).trim().toUpperCase();
    i = k;
    const vals = [];
    if (line[i] === '=') {
      i++;
      for (;;) {
        let v;
        if (line[i] === '"') {
          const e = line.indexOf('"', i + 1);
          if (e < 0) { v = line.slice(i + 1); i = n; } else { v = line.slice(i + 1, e); i = e + 1; }
        } else {
          let k2 = i;
          while (k2 < n && line[k2] !== ',' && line[k2] !== ';' && line[k2] !== ':') k2++;
          v = line.slice(i, k2);
          i = k2;
        }
        vals.push(v);
        if (line[i] === ',') { i++; continue; }
        break;
      }
    }
    if (pname) params[pname] = vals.join(',');
  }
  const value = i < n && line[i] === ':' ? line.slice(i + 1) : '';
  return { name, params, value, raw: line };
}

export function unescapeText(v) {
  return v.replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
}

export function escapeText(v) {
  return String(v).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Splits a multi-valued text (CATEGORIES:a,b) on unescaped commas. */
export function splitText(v) {
  const out = [];
  let cur = '';
  for (let i = 0; i < v.length; i++) {
    const c = v[i];
    if (c === '\\' && i + 1 < v.length) { cur += c + v[i + 1]; i++; continue; }
    if (c === ',') { out.push(unescapeText(cur)); cur = ''; continue; }
    cur += c;
  }
  out.push(unescapeText(cur));
  return out.map((s) => s.trim()).filter(Boolean);
}

/**
 * Folds one line at 75 octets without splitting a UTF-8 sequence (or a surrogate pair).
 * Continuation lines start with one space and carry at most 74 octets after it.
 */
export function foldLine(line) {
  const out = [];
  let cur = '';
  let curLen = 0;
  let limit = 75;
  for (const ch of line) {
    const len = utf8.encode(ch).length;
    if (curLen + len > limit) {
      out.push(cur);
      cur = ' ';
      curLen = 1;
      limit = 75;
    }
    cur += ch;
    curLen += len;
  }
  out.push(cur);
  return out.join('\r\n');
}

export function octets(s) {
  return utf8.encode(s).length;
}

/** Removes control, bidi and invisible characters; NFC; trims. `multiline` keeps line breaks. */
export function cleanShown(s, multiline = false) {
  if (s == null) return '';
  let t = String(s).normalize('NFC');
  t = t.replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  t = t.replace(/[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C\u200B\u2060\uFEFF]/g, '');
  t = multiline ? t.replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, '') : t.replace(/[\u0000-\u001F\u007F-\u009F]+/g, ' ');
  if (multiline) t = t.replace(/\n{3,}/g, '\n\n');
  return t.trim();
}

/** Shortens to `max` characters (code points). Returns [text, shortened]. */
export function clip(s, max) {
  const cps = [...s];
  if (cps.length <= max) return [s, false];
  return [cps.slice(0, max - 1).join('').trimEnd() + '…', true];
}

const EMAIL_IN = /[^\s@<>"'(),;:[\]]+@[^\s@<>"'(),;:[\]]+\.[^\s@<>"'(),;:[\]]+/;

export function looksLikeEmail(s) {
  return typeof s === 'string' && /^\s*(mailto:)?[^\s@]+@[^\s@]+\.[^\s@]+\s*$/i.test(s);
}

export function containsEmail(s) {
  return typeof s === 'string' && EMAIL_IN.test(s);
}

export function emailsIn(s) {
  const re = new RegExp(EMAIL_IN.source, 'g');
  return (String(s).match(re) || []).map((e) => e.toLowerCase().replace(/^mailto:/, ''));
}
