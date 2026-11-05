/**
 * Критическое снижение VOC в календаре (`D-62`): день сравнивается с оценками окна, а не со
 * средним ± σ дневных значений. Почему и какие пороги — `docs/calc-core.md`.
 */

import { ANOMALY_MIN_WINDOW_VALUES, ANOMALY_WINDOW_DAYS, BELOW } from './anomalies.js';
import { MARKS } from './metrics.js';

/** Падение случайно, если такое или большее встречается чаще одного дня из ста. */
export const CRITICAL_DROP_ALPHA = 0.01;
/** Одностороннее нормальное значение для той же вероятности: дни от `EXACT_RATINGS` оценок. */
export const CRITICAL_DROP_Z = 2.326;
/** Падение к среднему окна, меньше которого снижение не показывается, каким бы значимым ни было. */
export const CRITICAL_DROP_MIN = 0.1;
/** Меньше оценок в окне — распределение окна не на что опереть. */
export const CRITICAL_DROP_MIN_WINDOW_RATINGS = 30;
/** До стольких оценок дня включительно вероятность считается точно: у малых дней нормальное приближение врёт. */
export const CRITICAL_DROP_EXACT_RATINGS = 300;

const EPSILON = 1e-9;
const TOP_MARK = MARKS.at(-1);
/* Сглаживание Джеффриса: окно из одних пятёрок не делает другие оценки невозможными */
const SMOOTHING = 0.5;

function smoothedShares(counts, total) {
  const denominator = total + SMOOTHING * MARKS.length;
  return MARKS.map((mark) => ({ loss: TOP_MARK - mark, share: (counts[mark] + SMOOTHING) / denominator }));
}

/**
 * Вероятность за день из `n` оценок при распределении окна потерять до пятёрок не меньше,
 * чем `lost` баллов: свёртка распределения, без случайности и без нормального приближения.
 */
export function dropTail(windowCounts, windowRatings, n, lost) {
  if (lost <= 0) return 1;
  const shares = smoothedShares(windowCounts, windowRatings);
  let below = new Float64Array(lost);
  below[0] = 1;
  for (let rating = 0; rating < n; rating += 1) {
    const next = new Float64Array(lost);
    for (let sum = 0; sum < lost; sum += 1) {
      if (below[sum] === 0) continue;
      for (const { loss, share } of shares) {
        if (sum + loss < lost) next[sum + loss] += below[sum] * share;
      }
    }
    below = next;
  }
  return Math.max(0, 1 - below.reduce((total, value) => total + value, 0));
}

function windowOf(history) {
  const counts = Object.fromEntries(MARKS.map((mark) => [mark, 0]));
  let ratings = 0;
  let sum = 0;
  for (const day of history) {
    ratings += day.n;
    sum += day.mean * day.n;
    for (const mark of MARKS) counts[mark] += day.counts[mark];
  }
  const mean = sum / ratings;
  const spread = MARKS.reduce((total, mark) => total + counts[mark] * (mark - mean) ** 2, 0) / Math.max(1, ratings - 1);
  return { counts, ratings, mean, variance: spread > 0 ? spread : smoothedVariance(counts, ratings) };
}

/* Окно без разброса: дисперсия по сглаженным долям, иначе большой день не с чем сравнить */
function smoothedVariance(counts, ratings) {
  const shares = smoothedShares(counts, ratings);
  const meanLoss = shares.reduce((total, { loss, share }) => total + loss * share, 0);
  return shares.reduce((total, { loss, share }) => total + share * (loss - meanLoss) ** 2, 0);
}

/** Стандартная ошибка разности с поправкой на разброс дней окна сверх случайного: не меньше чисто случайной. */
function adjustedError(day, history, base) {
  const scores = history.map(({ mean, n }) => (mean - base.mean) / Math.sqrt(base.variance / n));
  const center = scores.reduce((total, score) => total + score, 0) / scores.length;
  const spread = Math.sqrt(scores.reduce((total, score) => total + (score - center) ** 2, 0) / (scores.length - 1));
  return Math.sqrt(base.variance / day.n + base.variance / base.ratings) * Math.max(1, spread);
}

function isCritical(day, history, base, drop) {
  if (base.ratings < CRITICAL_DROP_MIN_WINDOW_RATINGS || drop < CRITICAL_DROP_MIN - EPSILON) return false;
  if (day.n > CRITICAL_DROP_EXACT_RATINGS) return drop / adjustedError(day, history, base) > CRITICAL_DROP_Z;
  const lost = MARKS.reduce((total, mark) => total + (TOP_MARK - mark) * day.counts[mark], 0);
  return dropTail(base.counts, base.ratings, day.n, lost) < CRITICAL_DROP_ALPHA;
}

/**
 * `samples` — `markSample` подряд идущих дней, `null` — оценок нет. Форма вердикта та же, что у
 * `bandVerdicts`, без границ коридора: коридора здесь нет. `mean` — средняя всех оценок окна.
 */
export function dropVerdicts(samples, { window = ANOMALY_WINDOW_DAYS } = {}) {
  const verdicts = [];
  samples.forEach((day, index) => {
    const history = samples.slice(Math.max(0, index - window), index).filter(Boolean);
    if (!day || history.length < ANOMALY_MIN_WINDOW_VALUES) {
      verdicts.push(null);
      return;
    }
    const base = windowOf(history);
    const drop = base.mean - day.mean;
    const direction = isCritical(day, history, base, drop) ? BELOW : null;
    const previous = verdicts[index - 1];
    const error = Math.sqrt(base.variance / day.n + base.variance / base.ratings);
    verdicts.push({
      value: day.mean,
      mean: base.mean,
      delta: -drop,
      deviation: -drop / error,
      direction,
      streak: direction ? (previous?.direction === direction ? previous.streak + 1 : 1) : 0,
      windowValues: history.length,
    });
  });
  return verdicts;
}
