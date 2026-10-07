/* Дельта (C-04, Figma 3204:2729): число и стрелка в цвете тона; направление названо и словом для screen reader (D-26) */

import { element } from '../dom.js';
import { icon } from '../icons.js';

const DIRECTIONS = {
  up: { icon: 'trend-up', tone: 'positive' },
  down: { icon: 'trend-down', tone: 'negative' },
  flat: { icon: 'trend-flat', tone: 'neutral' },
};

export const directionTone = (direction) => DIRECTIONS[direction].tone;

/** Тон по умолчанию — из направления; где рост плох (доля жалобы), тон передаётся явно. Без стрелки направление несёт знак числа. */
export function delta({ text, direction, caption, tone = DIRECTIONS[direction].tone, arrow = true, className }) {
  const node = element('span', ['delta', `tone--${tone}`, className].filter(Boolean).join(' '));
  node.append(element('span', 'delta__value', text));
  if (arrow) node.append(icon(DIRECTIONS[direction].icon, 'delta__arrow'));
  if (caption) node.append(element('span', 'visually-hidden', `, ${caption}`));
  return node;
}
