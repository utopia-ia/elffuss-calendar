// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// Strings in Spanish (first) and English, and dates through Intl with the person's locale.

import es from './i18n/es.js';
import en from './i18n/en.js';
import { DAY_MS, ymdFromDay, weekday } from './ics/civil.js';

const TABLES = { es, en };
let lang = 'es';
let locale = 'es-ES';

export function pickLanguage(saved, navLangs = []) {
  if (saved === 'es' || saved === 'en') return saved;
  for (const l of navLangs) {
    if (/^es\b/i.test(l)) return 'es';
    if (/^en\b/i.test(l)) return 'en';
  }
  return 'es';
}

export function setLanguage(l, navLangs = []) {
  lang = l === 'en' ? 'en' : 'es';
  if (lang === 'es') locale = 'es-ES';
  else locale = navLangs.find((x) => /^en-/i.test(x)) || 'en-GB';
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  // The native time field follows the browser's own clock: «04:00 PM» needs a wider box than «16:00».
  if (typeof document !== 'undefined') {
    const hc = new Intl.DateTimeFormat(navigator.language, { hour: 'numeric' }).resolvedOptions().hourCycle;
    document.documentElement.classList.toggle('h12', hc === 'h11' || hc === 'h12');
  }
}

export const currentLang = () => lang;
export const currentLocale = () => locale;

export function t(key, ...args) {
  const v = TABLES[lang][key] ?? TABLES.es[key];
  if (v === undefined) return key;
  return typeof v === 'function' ? v(...args) : v;
}

/** First day of the week, 0 = Monday … 6 = Sunday. Monday in Spain. */
export function weekStart() {
  if (lang === 'es') return 0;
  try {
    const L = new Intl.Locale(locale);
    const info = (typeof L.getWeekInfo === 'function' ? L.getWeekInfo() : L.weekInfo);
    if (info && info.firstDay) return (info.firstDay + 6) % 7;
  } catch { /* fall through */ }
  return /-(US|CA|MX|BR|JP|IL|PH)$/i.test(locale) ? 6 : 0;
}

const cache = new Map();
function fmt(opts) {
  const key = `${locale}|${JSON.stringify(opts)}`;
  let f = cache.get(key);
  if (!f) { f = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...opts }); cache.set(key, f); }
  return f;
}

const cap = (s) => (s ? s[0].toLocaleUpperCase(locale) + s.slice(1) : s);
const dateOfDay = (day) => new Date(day * DAY_MS);

/** Wall ms → «9:30». */
export function fmtTime(wall) {
  return fmt({ hour: 'numeric', minute: '2-digit' }).format(new Date(wall));
}

export function fmtHour(h) {
  return fmt({ hour: 'numeric' }).format(new Date(h * 3600000));
}

export const fmtWeekday = (day, style = 'long') => fmt({ weekday: style }).format(dateOfDay(day));
export const fmtDayMonth = (day) => fmt({ day: 'numeric', month: 'long' }).format(dateOfDay(day));
export const fmtDayMonthShort = (day) => fmt({ day: 'numeric', month: 'short' }).format(dateOfDay(day));
export const fmtFull = (day) => `${fmtWeekday(day)} ${fmtDayMonth(day)}`;
export const fmtFullYear = (day) => `${fmtFull(day)} ${lang === 'es' ? 'de ' : ''}${ymdFromDay(day).y}`;
export const fmtMonthYear = (day) => cap(fmt({ month: 'long', year: 'numeric' }).format(dateOfDay(day)));
export const fmtMonth = (day) => cap(fmt({ month: 'long' }).format(dateOfDay(day)));
export const fmtYear = (day) => String(ymdFromDay(day).y);
export const fmtDateShort = (day) => fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(dateOfDay(day));

/** «Hoy» / «Mañana» / «Sábado 19» / «Sábado 2 de enero» / with the year when it is another year. */
export function dayHeading(day, today) {
  if (day === today) return { strong: t('today'), rest: fmtFull(day) };
  if (day === today + 1) return { strong: t('tomorrow'), rest: `${fmtWeekday(day)} ${ymdFromDay(day).d}` };
  const a = ymdFromDay(day), b = ymdFromDay(today);
  if (a.y === b.y && a.m === b.m) return { strong: cap(`${fmtWeekday(day)} ${a.d}`), rest: '' };
  if (a.y === b.y) return { strong: cap(fmtFull(day)), rest: '' };
  return { strong: cap(fmtFullYear(day)), rest: '' };
}

/** Weekday names in display order, starting at weekStart(). */
export function weekdayNames(style = 'short') {
  const ws = weekStart();
  const monday = 4; // 1970-01-05 is a Monday (day 4)
  return Array.from({ length: 7 }, (_, i) => fmt({ weekday: style }).format(dateOfDay(monday + ((ws + i) % 7))));
}

export function startOfWeek(day) {
  return day - ((weekday(day) - weekStart() + 7) % 7);
}

export function capitalize(s) { return cap(s); }

export function hasKey(l, k) { return k in TABLES[l]; }
export function keys(l) { return Object.keys(TABLES[l]); }
