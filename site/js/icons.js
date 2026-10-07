/* Иконки интерфейса: линия цветом текста, сетка 16 — как контурные иконки макета (Figma 3204:2866) */

import { svgNode } from './dom.js';

const PATHS = {
  calendar: ['M3 4.5h10v8.5H3z', 'M3 7.5h10', 'M5.5 3v3', 'M10.5 3v3'],
  expand: ['M5 11 11 5', 'M6.5 5H11v4.5'],
  collapse: ['M11 5 5 11', 'M9.5 11H5V6.5'],
};

const SPARKLE = 'M8 2 9.3 6.7 14 8 9.3 9.3 8 14 6.7 9.3 2 8 6.7 6.7Z';

/* Размер по умолчанию — сетка иконки: без класса svg не растягивается на весь контейнер */
export function icon(name, className = null) {
  if (name !== 'sparkle' && !PATHS[name]) throw new Error(`Нет иконки «${name}»`);
  const svg = svgNode('svg', className, { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true', focusable: 'false' });
  if (name === 'sparkle') {
    svg.append(svgNode('path', null, { d: SPARKLE, fill: 'currentColor' }));
    return svg;
  }
  for (const d of PATHS[name]) {
    svg.append(svgNode('path', null, { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.25, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  }
  return svg;
}
