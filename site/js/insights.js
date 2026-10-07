/**
 * Инсайты — дневные аномалии `D-47` текущего среза с оценкой по правилу `D-48`:
 * насколько изменение серьёзно и хорошо ли оно. Методика — `docs/calc-core.md`.
 */

import { ABOVE, BELOW, VOC_METRIC, compareAnomalies } from './anomalies.js';
import { BELOW_PLAN } from './plan.js';
import { buildTimeSeries } from './timeseries.js';

export const NEGATIVE = 'negative';
export const POSITIVE = 'positive';
export const NEUTRAL = 'neutral';

export const VOC_SUBJECT = 'voc';
export const VOLUME_SUBJECT = 'volume';
export const COMPLAINT_SUBJECT = 'complaint';

export const CRITICAL = 'critical';
export const VANISHED = 'vanished';
export const SHARP = 'sharp';
export const MINOR = 'minor';
export const UNMEASURED = 'unmeasured';

/** С какого отклонения в σ изменение резкое, а не незначительное (`D-48`). */
export const SHARP_DEVIATION = 2;

const COMPLAINT_DIMENSIONS = new Set(['problem_type', 'problem']);

/** Спад частотности разреза — оценки пропадают, рост — просто больше обращений (`D-48`). */
const TONES = {
  [VOC_SUBJECT]: { [BELOW]: NEGATIVE, [ABOVE]: POSITIVE },
  [VOLUME_SUBJECT]: { [BELOW]: NEGATIVE, [ABOVE]: NEUTRAL },
  [COMPLAINT_SUBJECT]: { [BELOW]: POSITIVE, [ABOVE]: NEGATIVE },
};

/** Что считает трек: VOC, объём оценок разреза или упоминания проблемы. */
export function anomalySubject({ metric, dimension }) {
  if (metric === VOC_METRIC) return VOC_SUBJECT;
  return COMPLAINT_DIMENSIONS.has(dimension) ? COMPLAINT_SUBJECT : VOLUME_SUBJECT;
}

export function anomalySeverity({ metric, direction, value, deviation, planStatus }) {
  if (metric === VOC_METRIC && direction === BELOW && planStatus === BELOW_PLAN) return CRITICAL;
  if (metric !== VOC_METRIC && value === 0) return VANISHED;
  if (deviation === null) return UNMEASURED;
  return Math.abs(deviation) >= SHARP_DEVIATION ? SHARP : MINOR;
}

export function describeAnomaly(anomaly) {
  const subject = anomalySubject(anomaly);
  return { ...anomaly, subject, tone: TONES[subject][anomaly.direction], severity: anomalySeverity(anomaly) };
}

/** «Влияние» — сначала падения ниже плана, затем по силе в σ; «Хронология» — от свежих дней. */
export function sortInsights(insights, mode = 'influence') {
  const copy = [...insights];
  if (mode === 'chronology') return copy.sort(compareAnomalies);
  if (mode === 'influence') {
    return copy.sort(
      (left, right) =>
        Number(right.severity === CRITICAL) - Number(left.severity === CRITICAL) ||
        Number(left.deviation === null) - Number(right.deviation === null) ||
        Math.abs(right.deviation ?? 0) - Math.abs(left.deviation ?? 0) ||
        compareAnomalies(left, right),
    );
  }
  throw new Error(`Режим сортировки не поддерживается: ${mode}`);
}

export function previousDateForFocus(focus, currentPeriod, previousPeriod) {
  const current = buildTimeSeries([], currentPeriod, 'day');
  const index = current.findIndex(({ from }) => from === focus);
  if (index < 0) return null;
  return buildTimeSeries([], previousPeriod, 'day')[index]?.from ?? null;
}
