/* Столбики ряда: над каждым — подпись значения в потоке (не обрезается сверху), под ним — шаг; высота — доля максимума */

import { element } from '../ui/dom.js';

const NBSP = '\u00a0';

/*
  Какие подписи значений показать, чтобы соседние не наезжали: не ближе `spacing` столбиков друг к другу. Первым
  берётся максимум, затем последний, первый и каждый `spacing`-й; остальные значения — в подсказке столбика
*/
export function labelledColumns(values, limit) {
  const count = values.length;
  if (count <= limit) return new Set(values.keys());
  const spacing = Math.ceil(count / limit);
  const finite = [...values.keys()].filter((index) => Number.isFinite(values[index]));
  const peak = finite.reduce((best, index) => (best === null || values[index] > values[best] ? index : best), null);
  const candidates = [peak, count - 1, 0, ...Array.from({ length: count }, (_, index) => index).filter((index) => index % spacing === 0)];
  const chosen = new Set();
  for (const index of candidates) {
    if (index === null || chosen.has(index)) continue;
    if ([...chosen].every((other) => Math.abs(other - index) >= spacing)) chosen.add(index);
  }
  return chosen;
}

/*
  `label(value, index)` — подпись над столбиком (null — без подписи), `axis` — подписи шагов под столбиками,
  `title(index)` — подсказка столбика. Нет значения — столбика нет, ноль — столбик нулевой высоты
*/
export function columnBars(values, { tone = 'neutral', label = null, axis = null, title = null } = {}) {
  const max = Math.max(0, ...values.filter(Number.isFinite)) || 1;
  const chart = element('div', `column-bars tone--${tone}`);
  /* Подпись шага шире столбика: у крайних она прижата к краю графика, а не выходит за него */
  const edge = (index) => (values.length < 2 ? '' : index === 0 ? ' column-bars__tick--start' : index === values.length - 1 ? ' column-bars__tick--end' : '');
  values.forEach((value, index) => {
    const column = element('div', 'column-bars__column');
    if (title) column.title = title(index);
    const text = label?.(value, index);
    const bar = element('span', 'column-bars__bar');
    bar.style.setProperty('--bar', String(Number.isFinite(value) ? Math.round((value / max) * 1000) / 1000 : 0));
    if (!(value > 0)) bar.classList.add('column-bars__bar--empty');
    column.append(element('span', 'column-bars__value', text ?? NBSP), bar);
    if (axis) column.append(element('span', `column-bars__tick${edge(index)}`, axis[index] || NBSP));
    chart.append(column);
  });
  return chart;
}
