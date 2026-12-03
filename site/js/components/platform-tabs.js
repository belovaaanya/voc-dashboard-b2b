/* Быстрый выбор ОС мобильного канала: те же значения, что у фильтра «Опер. система» шапки, — выбор общий для страницы */

import { platformOptions } from '../core/dimensions.js';
import { segmented } from './segmented.js';

const ALL = 'all';

/** Табы «Все / Android / iOS»; `null`, если в канале нет обеих ОС — выбирать нечего. */
export function platformTabs({ dimensions, filters, onChange, size }) {
  const platforms = platformOptions(dimensions);
  if (!platforms.length) return null;
  const dimension = dimensions.find(({ key }) => key === 'os');
  const chosen = filters?.os ?? [];
  return segmented({
    label: dimension.title,
    options: [{ value: ALL, label: 'Все', title: dimension.allCaption }, ...platforms.map((name) => ({ value: name, label: name }))],
    /* Несколько ОС галочками шапки — ни один таб: «Все» снимает и их */
    selected: !chosen.length ? ALL : chosen.length === 1 ? chosen[0] : null,
    onSelect: (value) => onChange(value === ALL ? [] : [value]),
    size,
  });
}
