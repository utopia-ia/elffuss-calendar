// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 UtopiaIA
//
// «Elegir en el mapa»: Elffuss Map's picker in a frame. One `place` comes back by postMessage,
// accepted only from the map's exact origin and only from this frame.

import { h } from '../dom.js';
import { t } from '../i18n.js';
import { openSheet, sheetHead } from '../ui.js';
import { MAP_ORIGIN, MAP_PICKER } from '../config.js';
import { placeFromMessage, isCancel } from '../model/place.js';

export function openPicker(app, onPlace) {
  openSheet({
    label: t('map.title'), cls: 'tall picker',
    build(dlg, close) {
      const frame = h('iframe.mapframe', {
        src: MAP_PICKER, title: 'Elffuss Map', allow: 'geolocation', referrerpolicy: 'no-referrer',
        sandbox: 'allow-scripts allow-same-origin allow-popups',
      });
      const onMessage = (e) => {
        if (e.origin !== MAP_ORIGIN || e.source !== frame.contentWindow) return;
        const place = placeFromMessage(e.data);
        if (place) { close(); onPlace(place); return; }
        if (isCancel(e.data)) close();
      };
      window.addEventListener('message', onMessage);
      dlg.addEventListener('close', () => window.removeEventListener('message', onMessage));
      dlg.append(sheetHead(t('map.title'), close), h('div.framebox', null, frame), h('p.foot.pad', { text: t('map.note') }));
    },
  });
}
