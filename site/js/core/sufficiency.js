/**
 * Достаточность выборки (`D-25`): срез за период с числом оценок меньше
 * порога помечается «Мало оценок».
 */

import { voc } from './metrics.js';

/** Порог `D-25`: заказчик задал `420` (`R-10`), автор уточнила до `400` оценок за выбранный период. */
export const MINIMUM_RATINGS = 400;

export function sampleSufficiency(ratings, minimumRatings = MINIMUM_RATINGS) {
  const n = ratings.length;
  return { n, mean: voc(ratings), minimumRatings, sufficient: n >= minimumRatings };
}
