/* Подсказка на графике: стоит в сцене графика у точки или над ячейкой; читатель экрана берёт текст у самой метки */

import { element } from '../ui/dom.js';

export function chartTooltip({ centered = false, className } = {}) {
  const tip = element('div', ['chart-tooltip glass', centered && 'chart-tooltip--centered', className].filter(Boolean).join(' '));
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true');
  return tip;
}

/** x и y — от левого верхнего угла сцены; сбоку от точки подсказка уходит влево, если справа нет места, над ячейкой — прижимается к краю сцены. */
export function showChartTooltip(tip, { x, y, content }) {
  if (content !== undefined) tip.replaceChildren(...[content].flat());
  tip.classList.remove('chart-tooltip--left');
  tip.hidden = false;
  const stage = tip.parentElement.getBoundingClientRect();
  if (tip.classList.contains('chart-tooltip--centered')) {
    const half = tip.offsetWidth / 2;
    x = Math.min(Math.max(x, half), stage.width - half);
  }
  tip.style.setProperty('--tooltip-x', `${x}px`);
  tip.style.setProperty('--tooltip-y', `${y}px`);
  if (!tip.classList.contains('chart-tooltip--centered')) tip.classList.toggle('chart-tooltip--left', tip.getBoundingClientRect().right > stage.right);
}
