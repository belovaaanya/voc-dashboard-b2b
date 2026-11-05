/*
  Плитка второй строки метрик (J-85, композиция J-87): сколько дней периода VOC среза
  был ниже, выше и в коридоре плана. Слева крупные числа дней с подписями, кольцо справа —
  их доли, поэтому цвет здесь не единственный носитель (D-26).
*/

import { EMPTY } from '../block.js';
import { element, svgNode } from '../dom.js';
import { formatCount } from '../format.js';
import { ABOVE_PLAN, BELOW_PLAN, IN_PLAN, planDays } from '../plan.js';

const PARTS = [
  { status: BELOW_PLAN, caption: 'Ниже плана' },
  { status: ABOVE_PLAN, caption: 'Выше плана' },
  { status: IN_PLAN, caption: 'В плане' },
];
const CENTER = 18;
const RADIUS = 15;
/* Начало кольца — сверху; pathLength считает дуги в процентах */
const FROM_TOP = 25;
const IN_PLAN_GRADIENT = 'plan-days-in';

/* Серая часть светлеет сверху вниз; шкала — вся высота кольца, поэтому тон не зависит от длины дуги */
function gradientNode() {
  const defs = svgNode('defs');
  const gradient = svgNode('linearGradient', 'plan-days__gradient', {
    id: IN_PLAN_GRADIENT, gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0, y1: CENTER - RADIUS, y2: CENTER + RADIUS,
  });
  gradient.append(svgNode('stop', 'plan-days__gradient-start', { offset: 0 }), svgNode('stop', 'plan-days__gradient-end', { offset: 1 }));
  defs.append(gradient);
  return defs;
}

function ringNode(days) {
  const ring = svgNode('svg', 'plan-days__ring', { viewBox: '0 0 36 36', 'aria-hidden': 'true' });
  ring.append(gradientNode());
  let passed = 0;
  for (const { status } of PARTS) {
    if (days[status] === 0) continue;
    const share = (days[status] * 100) / days.total;
    ring.append(svgNode('circle', `plan-days__arc plan-days__arc--${status}`, {
      cx: CENTER, cy: CENTER, r: RADIUS, pathLength: 100,
      'stroke-dasharray': `${share} ${100 - share}`,
      'stroke-dashoffset': FROM_TOP - passed,
      ...(status === IN_PLAN ? { stroke: `url(#${IN_PLAN_GRADIENT})` } : {}),
    }));
    passed += share;
  }
  return ring;
}

function legendNode(days) {
  const legend = element('ul', 'plan-days__legend');
  for (const { status, caption } of PARTS) {
    const item = element('li', 'plan-days__item');
    const swatch = element('span', `plan-days__swatch plan-days__swatch--${status}`);
    swatch.setAttribute('aria-hidden', 'true');
    const figure = element('span', 'plan-days__figure');
    figure.append(swatch, element('span', 'plan-days__count', formatCount(days[status])));
    item.append(figure, element('span', 'plan-days__caption', caption));
    legend.append(item);
  }
  return legend;
}

export function renderPlanDays(block, { slice, state, reference }) {
  block.setHead();
  if (slice.length === 0) {
    block.setState(EMPTY);
    return;
  }
  const days = planDays(slice, reference?.plan, state.channel);
  if (days.total === 0) {
    block.setState(EMPTY, 'Нет плана на этот период.');
    return;
  }
  const layout = element('div', 'plan-days');
  layout.append(legendNode(days), ringNode(days));
  block.setContent(layout);
}
