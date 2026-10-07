/**
 * Дневные аномалии (`D-45`): значение дня вне коридора «среднее ± стандартное
 * отклонение» за предыдущие дни окна. Методика — `docs/calc-core.md` §5b.
 */

import { breakdown, UNLABELLED } from './breakdown.js';
import { DIMENSIONS } from './dimensions.js';
import { planFor, planStatus } from './plan.js';
import { buildTimeSeries } from './timeseries.js';

export const ANOMALY_WINDOW_DAYS = 10;
/** Ширина коридора в стандартных отклонениях — задана заказчиком. */
export const ANOMALY_BAND_WIDTH = 1;
/** Из одного значения разброс не оценить. */
export const ANOMALY_MIN_WINDOW_VALUES = 2;

export const VOC_METRIC = 'voc';
export const FREQUENCY_METRIC = 'frequency';
export const BELOW = 'below';
export const ABOVE = 'above';

/** Сравнение с границей без шума плавающей точки: ровная история не должна давать аномалию. */
const EPSILON = 1e-9;

const productOf = DIMENSIONS.find(({ key }) => key === 'product').values;

/** Разрезы из требований заказчика: VOC — по срезам, частотность — по разметке негатива. */
export const ANOMALY_TRACKS = [
  { metric: VOC_METRIC, dimension: 'channel', project: (row) => [row.channel] },
  { metric: VOC_METRIC, dimension: 'segment', project: (row) => [row.segment] },
  { metric: VOC_METRIC, dimension: 'trigger', project: (row) => row.operations ?? [] },
  { metric: VOC_METRIC, dimension: 'product', project: productOf },
  { metric: FREQUENCY_METRIC, dimension: 'problem_type', project: (row) => [row.problem_type] },
  { metric: FREQUENCY_METRIC, dimension: 'problem', project: (row) => [row.problem] },
];

/**
 * `values` — значения подряд идущих календарных дней, `null` — данных нет.
 * Вердикт на каждый день; `null`, если у дня нет значения или окно короче минимума.
 */
export function bandVerdicts(values, { window = ANOMALY_WINDOW_DAYS, width = ANOMALY_BAND_WIDTH } = {}) {
  const verdicts = [];

  values.forEach((value, index) => {
    const history = values.slice(Math.max(0, index - window), index).filter((item) => item !== null);
    if (value === null || history.length < ANOMALY_MIN_WINDOW_VALUES) {
      verdicts.push(null);
      return;
    }

    const mean = history.reduce((sum, item) => sum + item, 0) / history.length;
    const std = Math.sqrt(history.reduce((sum, item) => sum + (item - mean) ** 2, 0) / (history.length - 1));
    const low = mean - width * std;
    const high = mean + width * std;
    const direction = value < low - EPSILON ? BELOW : value > high + EPSILON ? ABOVE : null;
    const previous = verdicts[index - 1];
    const streak = direction ? (previous?.direction === direction ? previous.streak + 1 : 1) : 0;
    const delta = value - mean;

    verdicts.push({
      value,
      mean,
      std,
      low,
      high,
      delta,
      deviation: std > EPSILON ? delta / std : null,
      direction,
      streak,
      windowValues: history.length,
    });
  });

  return verdicts;
}

/**
 * Аномалии одного канала за период. `rows` — оценки канала **без** обрезки по
 * датам: окно первых дней периода лежит до его начала.
 */
export function detectAnomalies({ rows, reference = null, period, channel, tracks = ANOMALY_TRACKS, window }) {
  const dated = rows.filter(({ appeal_date: date }) => date <= period.to);
  if (dated.length === 0) return [];

  const first = dated.reduce((min, { appeal_date: date }) => (date < min ? date : min), period.from);
  const days = buildTimeSeries([], { from: first, to: period.to }, 'day').map(({ from }) => from);
  const rowsByDay = new Map(days.map((day) => [day, []]));
  for (const row of dated) rowsByDay.get(row.appeal_date).push(row);

  const anomalies = [];
  for (const track of tracks) {
    const project = (row) => track.project(row, reference);
    const groupsByDay = days.map((day) => new Map(breakdown(rowsByDay.get(day), project).map((group) => [group.key, group])));
    const keys = new Set(groupsByDay.flatMap((groups) => [...groups.keys()]));
    keys.delete(UNLABELLED);

    for (const key of keys) {
      const values = days.map((day, index) => valueOf(track.metric, groupsByDay[index].get(key), rowsByDay.get(day)));
      const verdicts = bandVerdicts(values, { window });

      days.forEach((date, index) => {
        const verdict = verdicts[index];
        if (date < period.from || !verdict?.direction) return;
        const group = groupsByDay[index].get(key);
        anomalies.push({
          date,
          metric: track.metric,
          dimension: track.dimension,
          key,
          ...verdict,
          ratings: track.metric === VOC_METRIC ? group.mentions : rowsByDay.get(date).length,
          ...planOf(reference, track, channel, key, date, verdict.value),
        });
      });
    }
  }

  return anomalies.sort(compareAnomalies);
}

/** Частотность — уникальные оценки с этой разметкой; день без оценок канала — пропуск, а не ноль. */
function valueOf(metric, group, dayRows) {
  if (metric === VOC_METRIC) return group?.voc ?? null;
  return dayRows.length === 0 ? null : group?.mentions ?? 0;
}

/** Плановый коридор описан парой (канал, сегмент), поэтому только для них (`D-42`). */
function planOf(reference, track, channel, key, date, value) {
  if (track.metric !== VOC_METRIC || !['channel', 'segment'].includes(track.dimension)) return { plan: null, planStatus: null };
  const segment = track.dimension === 'segment' ? key : null;
  const plan = planFor(reference?.plan, { channel, segment, from: date, to: date });
  return { plan, planStatus: plan ? planStatus(value, plan) : null };
}

/** Нулевой разброс в окне — самое сильное отклонение: любое изменение выходит за коридор. */
function strength({ deviation }) {
  return deviation === null ? Number.MAX_VALUE : Math.abs(deviation);
}

/** Свежие дни первыми, внутри дня — сильнейшее отклонение. */
export function compareAnomalies(left, right) {
  return (
    right.date.localeCompare(left.date) ||
    strength(right) - strength(left) ||
    ANOMALY_TRACKS.findIndex(({ dimension }) => dimension === left.dimension) -
      ANOMALY_TRACKS.findIndex(({ dimension }) => dimension === right.dimension) ||
    String(left.key).localeCompare(String(right.key), 'ru')
  );
}
