// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// DOM built with createElement and textContent only (Trusted Types: no HTML strings anywhere).

const SVG = 'http://www.w3.org/2000/svg';

/**
 * h('button.btn.ghost', { type: 'button', on: { click } , aria: { label } }, 'Texto', child)
 * Attributes: `class`, `text`, `on`, `aria`, `data`, `hidden`, and any other attribute.
 */
export function h(tag, attrs = null, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (attrs) applyAttrs(el, attrs);
  append(el, children);
  return el;
}

function applyAttrs(el, attrs) {
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === 'aria') for (const [a, av] of Object.entries(v)) { if (av != null) el.setAttribute(`aria-${a}`, String(av)); }
    else if (k === 'data') for (const [a, av] of Object.entries(v)) el.dataset[a] = String(av);
    else if (k === 'class') el.className = [el.className, v].filter(Boolean).join(' ');
    else if (k === 'text') el.textContent = String(v);
    else if (k === 'hidden') el.hidden = !!v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'required' || k === 'multiple') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

// Icons: the proposal's own line drawings (24 × 24, stroke).
const ICONS = {
  back: [['path', { d: 'M15 5l-7 7 7 7' }]],
  next: [['path', { d: 'M9 5l7 7-7 7' }]],
  plus: [['path', { d: 'M12 5v14M5 12h14' }]],
  more: [['circle', { cx: 5, cy: 12, r: 1.2 }], ['circle', { cx: 12, cy: 12, r: 1.2 }], ['circle', { cx: 19, cy: 12, r: 1.2 }]],
  lock: [['rect', { x: 5, y: 11, width: 14, height: 9, rx: 2 }], ['path', { d: 'M8 11V8a4 4 0 0 1 8 0v3' }]],
  check: [['path', { d: 'M5 12.5l4.5 4.5L19 7.5' }]],
  x: [['path', { d: 'M6 6l12 12M18 6L6 18' }]],
  search: [['circle', { cx: 11, cy: 11, r: 6.5 }], ['path', { d: 'M16 16l4.5 4.5' }]],
  gear: [['path', { d: 'M18.79 10.31 L21.10 10.63 L21.10 13.37 L18.79 13.69 L18.00 15.61 L19.40 17.47 L17.47 19.40 L15.61 18.00 L13.69 18.79 L13.37 21.10 L10.63 21.10 L10.31 18.79 L8.39 18.00 L6.53 19.40 L4.60 17.47 L6.00 15.61 L5.21 13.69 L2.90 13.37 L2.90 10.63 L5.21 10.31 L6.00 8.39 L4.60 6.53 L6.53 4.60 L8.39 6.00 L10.31 5.21 L10.63 2.90 L13.37 2.90 L13.69 5.21 L15.61 6.00 L17.47 4.60 L19.40 6.53 L18.00 8.39 Z' }], ['circle', { cx: 12, cy: 12, r: 3.2 }]],
  clock: [['circle', { cx: 12, cy: 12, r: 8.5 }], ['path', { d: 'M12 7.5V12l3 2' }]],
  cal: [['rect', { x: 4, y: 5, width: 16, height: 15, rx: 2.5 }], ['path', { d: 'M4 10h16M9 3v4M15 3v4' }]],
  calplus: [['rect', { x: 4, y: 5, width: 16, height: 15, rx: 2.5 }], ['path', { d: 'M4 10h16M9 3v4M15 3v4M12 12.8v5M9.5 15.3h5' }]],
  cita: [['circle', { cx: 9, cy: 7.8, r: 3.3 }], ['path', { d: 'M3.2 19.5c0-3.3 2.6-5.6 5.8-5.6 1.1 0 2.1.3 3 .8' }], ['circle', { cx: 17.2, cy: 16.4, r: 4.3 }], ['path', { d: 'M17.2 14.3v2.2l1.5 1' }]],
  gift: [['rect', { x: 4.5, y: 10.5, width: 15, height: 9.5, rx: 1.5 }], ['rect', { x: 3.5, y: 7.5, width: 17, height: 3, rx: 1 }], ['path', { d: 'M12 7.5V20M12 7.5C10.6 4.6 7.3 4.2 7.3 6.1S10 7.5 12 7.5zM12 7.5c1.4-2.9 4.7-3.3 4.7-1.4S14 7.5 12 7.5z' }]],
  pin: [['path', { d: 'M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z' }], ['circle', { cx: 12, cy: 10, r: 2.3 }]],
  map: [['path', { d: 'M9 4.5L3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5z' }], ['path', { d: 'M9 4.5v13M15 6.5v13' }]],
  repeat: [['path', { d: 'M17 3.5l3 3-3 3M4 11.5v-2a3 3 0 0 1 3-3h13M7 20.5l-3-3 3-3M20 12.5v2a3 3 0 0 1-3 3H4' }]],
  bell: [['path', { d: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z' }], ['path', { d: 'M10 20.5a2 2 0 0 0 4 0' }]],
  note: [['rect', { x: 5, y: 4, width: 14, height: 16, rx: 2 }], ['path', { d: 'M8.5 9h7M8.5 12.5h7M8.5 16h4' }]],
  file: [['path', { d: 'M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z' }], ['path', { d: 'M14 3.5V8h4.5' }]],
  import: [['path', { d: 'M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14' }]],
  export: [['path', { d: 'M12 15V4M8 8l4-4 4 4M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7' }]],
  users: [['circle', { cx: 9, cy: 8.5, r: 3.2 }], ['path', { d: 'M3.2 19.5c0-3.2 2.6-5.4 5.8-5.4s5.8 2.2 5.8 5.4' }], ['path', { d: 'M15.5 5.4a3.2 3.2 0 0 1 0 6.2M17.6 14.6c1.9.7 3.2 2.5 3.2 4.9' }]],
  trash: [['path', { d: 'M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13' }]],
  pencil: [['path', { d: 'M4.5 19.5l1-4.4L15.6 5a2.1 2.1 0 0 1 3 3L8.5 18.5z' }], ['path', { d: 'M13.6 7l3 3' }]],
  globe: [['circle', { cx: 12, cy: 12, r: 8.5 }], ['path', { d: 'M3.5 12h17M12 3.5c2.5 2.6 3.6 5.4 3.6 8.5s-1.1 5.9-3.6 8.5c-2.5-2.6-3.6-5.4-3.6-8.5S9.5 6.1 12 3.5z' }]],
  home: [['path', { d: 'M4 11.5l8-6.8 8 6.8M6.3 9.8V20h11.4V9.8M10 20v-5h4v5' }]],
  shield: [['path', { d: 'M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z' }], ['path', { d: 'M8.8 12l2.2 2.2 4.2-4.4' }]],
  chevd: [['path', { d: 'M6 9l6 6 6-6' }]],
};

export function icon(name, cls = '') {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `i ${cls}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const [tag, attrs] of ICONS[name] || []) {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    svg.append(el);
  }
  return svg;
}

/** The Elffuss leaf (brand mark). */
export function leaf(cls = 'leaf') {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 40 40');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('class', 'leaf-body');
  p.setAttribute('d', 'M13.5 35C6.5 31.5 3.5 23 6.8 14.6 10 6.6 18.2 3.4 24.2 6.6c5.2 2.7 5 8.4.8 11.4-3.1 2.2-7 2-9 5-1.9 3-.6 7.6 1 12z');
  const c = document.createElementNS(SVG, 'circle');
  c.setAttribute('class', 'leaf-eye');
  c.setAttribute('cx', '19.6'); c.setAttribute('cy', '12.2'); c.setAttribute('r', '2.3');
  svg.append(p, c);
  return svg;
}

/** Saves bytes or text as a file the browser downloads. */
export function download(fileName, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: fileName, hidden: true });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 2000);
}
