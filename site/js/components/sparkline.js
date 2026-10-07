/* Sparkline (C-05, Figma 3030:3263, 3030:3283): сглаженная линия цвета тона без осей; шаг точек — D-52 */

import { linePaths, plotPoints } from '../chart-geometry.js';
import { svgNode } from '../dom.js';

const VIEWBOX = { width: 91, height: 28 };

/** Шкала по умолчанию — от минимума до максимума ряда: форма важнее абсолютного уровня. */
export function sparkline(values, { tone, domain = rangeOf(values) }) {
  const points = plotPoints(values.map((voc) => ({ voc })), { ...VIEWBOX, ...domain });
  const svg = svgNode('svg', `sparkline tone--${tone}`, { viewBox: `0 0 ${VIEWBOX.width} ${VIEWBOX.height}`, 'aria-hidden': 'true', focusable: 'false' });
  for (const d of linePaths(points)) svg.append(svgNode('path', 'sparkline__line', { d }));
  return svg;
}

function rangeOf(values) {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return { min: 0, max: 1 };
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  return min === max ? { min: min - 1, max: max + 1 } : { min, max };
}
