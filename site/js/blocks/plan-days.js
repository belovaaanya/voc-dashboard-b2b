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
/* J-96: кольцо тонкое и касается края области рисования: поле до края карточки равно отступу, заданному в CSS */
const STROKE = 1.8;
const RADIUS = CENTER - STROKE / 2;
/* Начало кольца — сверху; pathLength считает дуги в процентах */
const FROM_TOP = 25;
const GRADIENTS = { [BELOW_PLAN]: 'plan-days-below', [IN_PLAN]: 'plan-days-in' };

/*
  Шкала градиента — вся высота кольца, поэтому тон не зависит от длины дуги. Серая часть
  плотнее к низу, сверху — плотность метки легенды; J-90: красная сверху цвета подписи «Антидрайвер» (`--color-negative`), к низу полупрозрачная
*/
function gradientsNode() {
  const defs = svgNode('defs');
  for (const [status, id] of Object.entries(GRADIENTS)) {
    const gradient = svgNode('linearGradient', 'plan-days__gradient', {
      id, gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0, y1: CENTER - RADIUS, y2: CENTER + RADIUS,
    });
    gradient.append(
      svgNode('stop', `plan-days__gradient-start plan-days__gradient-start--${status}`, { offset: 0 }),
      svgNode('stop', `plan-days__gradient-end plan-days__gradient-end--${status}`, { offset: 1 }),
    );
    defs.append(gradient);
  }
  return defs;
}

function ringNode(days) {
  const ring = svgNode('svg', 'plan-days__ring', { viewBox: '0 0 36 36', 'aria-hidden': 'true' });
  ring.append(gradientsNode());
  let passed = 0;
  for (const { status } of PARTS) {
    if (days[status] === 0) continue;
    const share = (days[status] * 100) / days.total;
    ring.append(svgNode('circle', `plan-days__arc plan-days__arc--${status}`, {
      cx: CENTER, cy: CENTER, r: RADIUS, pathLength: 100,
      'stroke-dasharray': `${share} ${100 - share}`,
      'stroke-dashoffset': FROM_TOP - passed,
      ...(GRADIENTS[status] ? { stroke: `url(#${GRADIENTS[status]})` } : {}),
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
