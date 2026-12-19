// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// The `place` value of Elffuss Map (integer degrees × 10^7, WGS 84), checked strictly when it
// arrives from the picker frame. Unknown keys are dropped; anything malformed is refused.

import { cleanShown } from '../ics/lines.js';

const LAT = 900000000;
const LON = 1800000000;

export function checkPlace(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const { lat_e7: lat, lon_e7: lon } = p;
  if (!Number.isInteger(lat) || !Number.isInteger(lon)) return null;
  if (lat < -LAT || lat > LAT || lon < -LON || lon > LON) return null;
  const out = { lat_e7: lat, lon_e7: lon === LON ? -LON : lon };
  if (p.name != null) {
    if (typeof p.name !== 'string') return null;
    const n = cleanShown(p.name);
    if ([...n].length > 80) return null;
    if (n) out.name = n;
  }
  if (p.note != null) {
    if (typeof p.note !== 'string') return null;
    const n = cleanShown(p.note, true);
    if ([...n].length > 1000) return null;
    if (n) out.note = n;
  }
  if (p.accuracy_m != null) {
    if (!Number.isInteger(p.accuracy_m) || p.accuracy_m < 0 || p.accuracy_m > 100000) return null;
    out.accuracy_m = p.accuracy_m;
  }
  return out;
}

/** A picker message: { type: 'place', place } (also { kind: 'place', body: { place } }). */
export function placeFromMessage(data) {
  if (!data || typeof data !== 'object') return null;
  if (data.type === 'place') return checkPlace(data.place);
  if (data.kind === 'place' && data.body) return checkPlace(data.body.place);
  return null;
}

export function isCancel(data) {
  return !!data && typeof data === 'object' && (data.type === 'cancel' || data.kind === 'cancel');
}
