// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// The only other origin the calendar talks to: Elffuss Map's place picker, in a frame the person
// opens. Its messages are accepted from this exact origin only. Tests replace what this origin
// serves (request interception); the page and its Content-Security-Policy stay the same.

export const MAP_ORIGIN = 'https://map.elffuss.com';
export const MAP_PICKER = `${MAP_ORIGIN}/pick.html`;
export const VERSION = '0.1.0';
export const SITE = 'https://elffuss.com';
export const WIDE = '(min-width: 900px)';
