/* Кнопка сортировки в шапке таблицы: имя колонки сортирует, у активной колонки — треугольник направления */

import { element } from '../ui/dom.js';
import { icon } from '../ui/icons.js';

const DIRECTION_TEXT = { asc: 'по возрастанию', desc: 'по убыванию' };

/** `direction` — текущее направление колонки или `null`; `next` — после нажатия, звучит в имени кнопки. */
export function sortButton({ label, name = label, direction = null, next, onSort, className = '' }) {
  const button = element('button', `sort-button${className ? ` ${className}` : ''}`);
  button.type = 'button';
  if (direction) button.dataset.direction = direction;
  button.setAttribute('aria-label', `Сортировать: ${name}, ${DIRECTION_TEXT[next]}`);
  button.append(element('span', 'sort-button__label', label));
  if (direction) button.append(icon(direction === 'asc' ? 'triangle-up' : 'triangle-down', 'sort-button__direction'));
  button.addEventListener('click', onSort);
  return button;
}
