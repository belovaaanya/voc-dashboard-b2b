/* Мало оценок у строки (D-25): «*» после названия и одна сноска на блок; сама звёздочка скрыта от screen reader */

import { element } from '../ui/dom.js';
import { formatCount, plural } from '../core/format.js';
import { MINIMUM_RATINGS } from '../core/sufficiency.js';

export const FEW_RATINGS_NOTE = `Мало оценок: меньше ${formatCount(MINIMUM_RATINGS)} ${plural(MINIMUM_RATINGS, ['оценки', 'оценок', 'оценок'])} за период`;

export function fewRatingsMark() {
  const mark = element('span', 'few-ratings', '*');
  mark.setAttribute('aria-hidden', 'true');
  return mark;
}
