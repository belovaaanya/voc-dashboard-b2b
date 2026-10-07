/*
  Общие части карточки метрики: дельта со стрелкой, точка тренда, бейдж плана,
  подпись коридора, объём и пометка недостаточной выборки.

  Здесь только представление. Ни одного расчёта: значения приходят из
  metrics.js, plan.js и sufficiency.js, строки — из format.js (D-20).
*/

import { badge } from '../components/badge.js';
import { delta } from '../components/delta.js';
import { statusDot } from '../components/status-dot.js';
import { element } from '../dom.js';
import {
  formatCount,
  formatDelta,
  formatDeltaCount,
  formatDeltaShare,
  formatVoc,
} from '../format.js';
import { trendOf } from '../metrics.js';
import { ABOVE_PLAN, BELOW_PLAN, IN_PLAN, planStatus } from '../plan.js';
import { roundCount, roundDelta, roundShare } from '../round.js';
import { sampleSufficiency } from '../sufficiency.js';

/*
  Округление и формат дельты ходят парой: направление стрелки выводится из того
  же числа, которое напечатано рядом. Разъехавшись, они дадут стрелку роста
  рядом с подписью «+0,0» — то, от чего защищает D-22
*/
export const DELTA_SHAPES = {
  voc: { round: roundDelta, format: formatDelta },
  count: { round: roundCount, format: formatDeltaCount },
  share: { round: roundShare, format: formatDeltaShare },
};

/* Тон дельты — по смыслу роста: рост низких оценок плох, спад числа оценок плох, а его рост ни хорош, ни плох (D-49) */
export const GROWTH = {
  good: { up: 'positive', down: 'negative', flat: 'neutral' },
  bad: { up: 'negative', down: 'positive', flat: 'neutral' },
  volume: { up: 'neutral', down: 'negative', flat: 'neutral' },
};

const TREND_CAPTION = {
  up: 'рост к предыдущему периоду',
  down: 'падение к предыдущему периоду',
  flat: 'без изменений к предыдущему периоду',
};

const PLAN_BADGE = {
  [IN_PLAN]: { caption: 'В плане', tone: 'positive' },
  [ABOVE_PLAN]: { caption: 'Выше плана', tone: 'positive' },
  [BELOW_PLAN]: { caption: 'Ниже плана', tone: 'negative' },
};

export function valueNode(text, modifier) {
  return element('span', modifier ? `metric__value ${modifier}` : 'metric__value', text);
}

/** Направление берётся из знака дельты, а не задаётся отдельно (V-15). */
export function deltaNode(value, { shape = DELTA_SHAPES.voc, growth = GROWTH.good, className, large } = {}) {
  const shown = shape.round(value);
  const direction = trendOf(shown);
  if (!direction) return null;
  return delta({ text: shape.format(shown), direction, tone: growth[direction], caption: TREND_CAPTION[direction], className, large });
}

/** Слот дельты VOC под шапкой есть всегда: без сравнения он пуст, но держит высоту — композиция карточки не перестраивается (B-07). */
export function leadNode(value, { large = false } = {}) {
  const node = deltaNode(value, { className: 'metric__lead', large });
  if (node) return node;
  const empty = delta({ text: '\u00a0', direction: 'flat', large, className: 'metric__lead metric__lead--empty' });
  empty.setAttribute('aria-hidden', 'true');
  return empty;
}

/** Точка тренда в шапке — из макета (`V-24`), только у карточки с дельтой того же направления. */
export function trendDotNode(value, { shape = DELTA_SHAPES.voc, growth = GROWTH.good, size } = {}) {
  const direction = trendOf(shape.round(value));
  return direction ? statusDot(growth[direction], size) : null;
}

/** «В плане» и «Выше плана» одного тона: состояние называет текст бейджа, а не цвет (D-26). */
export function badgeNode(value, plan) {
  const status = planStatus(value, plan);
  if (!status) return null;
  return badge(PLAN_BADGE[status].caption, PLAN_BADGE[status].tone);
}

export function planCaptionNode(plan) {
  if (!plan) return null;
  return element('span', 'metric__meta', `План: ${formatVoc(plan.min)} - ${formatVoc(plan.max)}`);
}

export function countNode(count) {
  return element('span', 'metric__meta', `${formatCount(count)} ${pluralRatings(count)}`);
}

/**
 * Пометка недостаточной выборки (D-25). Несёт полуширину интервала, а не
 * только факт: «мало» без величины не подсказывает, насколько не доверять числу.
 */
export function sufficiencyNode(ratings) {
  const sample = sampleSufficiency(ratings);
  if (sample.n === 0 || sample.sufficient) return null;

  const detail =
    sample.halfWidth === null
      ? 'интервал не определён'
      : `±${formatVoc(sample.halfWidth)} к VOC`;
  /* Узкая карточка переносит пометку только между словом и величиной, а не внутри величины (B-09) */
  return element('span', 'metric__warning', `${nowrap('Мало оценок:')} ${nowrap(detail)}`);
}

function nowrap(text) {
  return text.replaceAll(' ', '\u00a0');
}

/* Согласование числительного: «1 оценка», «2 оценки», «5 оценок» */
function pluralRatings(count) {
  const tail = Math.abs(count) % 100;
  if (tail >= 11 && tail <= 14) return 'оценок';
  switch (tail % 10) {
    case 1:
      return 'оценка';
    case 2:
    case 3:
    case 4:
      return 'оценки';
    default:
      return 'оценок';
  }
}
