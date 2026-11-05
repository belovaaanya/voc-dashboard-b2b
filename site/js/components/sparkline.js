/* Sparkline (C-05, Figma 3030:3263, 3030:3283): сглаженная линия цвета тона без осей и точки ряда на ней; шаг точек — D-52 */

import { areaPaths, linePaths, plotPoints } from '../chart-geometry.js';
import { svgNode } from '../dom.js';

const VIEWBOX = { width: 91, height: 28 };
const DOT_RADIUS = 1.5;
let sequence = 0;

/* Заливка под линией гаснет к низу, как у графика динамики (R-50) */
function appendFill(svg, points) {
  const id = `sparkline-fill-${sequence += 1}`;
  const gradient = svgNode('linearGradient', 'sparkline__gradient', { id, x1: 0, x2: 0, y1: 0, y2: 1 });
  gradient.append(svgNode('stop', 'sparkline__stop', { offset: 0 }), svgNode('stop', 'sparkline__stop sparkline__stop--clear', { offset: 1 }));
  const defs = svgNode('defs');
  defs.append(gradient);
  svg.append(defs);
  for (const d of areaPaths(points, VIEWBOX.height).filter((path) => path.includes(' C '))) svg.append(svgNode('path', 'sparkline__area', { d, fill: `url(#${id})` }));
}

/** Шкала по умолчанию — от минимума до максимума ряда: форма важнее абсолютного уровня. */
export function sparkline(values, { tone, domain = rangeOf(values), area = true, large = false }) {
  const points = plotPoints(values.map((voc) => ({ voc })), { ...VIEWBOX, ...domain });
  const svg = svgNode('svg', `sparkline${large ? ' sparkline--lg' : ''} tone--${tone}`, { viewBox: `0 0 ${VIEWBOX.width} ${VIEWBOX.height}`, 'aria-hidden': 'true', focusable: 'false' });
  if (area) appendFill(svg, points);
  /* Точка без соседей — отрезок нулевой длины: её видно только кружком */
  for (const d of linePaths(points).filter((path) => path.includes(' C '))) svg.append(svgNode('path', 'sparkline__line', { d }));
  for (const { x, y } of points.filter(({ y }) => y !== null)) svg.append(svgNode('circle', 'sparkline__dot', { cx: x, cy: y, r: DOT_RADIUS }));
  return svg;
}

function rangeOf(values) {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return { min: 0, max: 1 };
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  return min === max ? { min: min - 1, max: max + 1 } : { min, max };
}
