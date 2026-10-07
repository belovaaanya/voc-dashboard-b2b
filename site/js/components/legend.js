/* Легенда (C-05, Figma 3204:2883): индикатор с точкой цвета ряда и подпись */

import { element } from '../dom.js';

export function legendItem(label, tone) {
  const item = element('span', 'legend-item');
  const marker = element('span', 'legend-item__marker');
  marker.setAttribute('aria-hidden', 'true');
  marker.append(element('span', `legend-item__dot tone--${tone}`));
  item.append(marker, element('span', null, label));
  return item;
}
