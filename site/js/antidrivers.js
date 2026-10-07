import { breakdown, projectKeys } from './breakdown.js';
import { decomposeVocChange } from './impact.js';
import { MARKS, voc } from './metrics.js';
import { ABOVE_PLAN, BELOW_PLAN, planStatus } from './plan.js';
import { roundImpact, roundVoc } from './round.js';
import { buildTimeSeries } from './timeseries.js';

export const HIGHLIGHT_NONE = 'none';
export const HIGHLIGHT_PLAN = 'plan';
export const HIGHLIGHT_DAMAGE = 'damage';

const TOP_MARK = MARKS.at(-1);

export function rankAntidrivers(previous, current, project, limit = 5) {
  const decomposition = decomposeVocChange(previous, current, project);
  const antidrivers = decomposition.contributions.filter(({ impact }) => impact < 0);
  const positiveContext = decomposition.contributions.filter(({ impact }) => impact > 0);
  const ranked = antidrivers.length ? antidrivers : positiveContext;
  return {
    ...decomposition,
    hasAntidrivers: antidrivers.length > 0,
    items: ranked.slice(0, limit),
  };
}

export function buildHeatmap(ratings, period, scale, project, keys) {
  const columns = buildTimeSeries(ratings, period, scale).map(({ from, to }) => ({ from, to }));
  const columnRatings = columns.map(({ from, to }) =>
    ratings.filter(({ appeal_date: date }) => date >= from && date <= to),
  );
  const groupsByColumn = columnRatings.map((rows) => new Map(breakdown(rows, project).map((group) => [group.key, group])));

  const rows = keys.map((key) => ({
    key,
    cells: groupsByColumn.map((groups, index) => {
      const group = groups.get(key);
      return {
        voc: group?.voc ?? null,
        mentions: group?.mentions ?? 0,
        damage: damageOf(columnRatings[index], project, key),
      };
    }),
  }));

  return { columns, rows };
}

/**
 * Damage элемента (`D-46`): VOC интервала минус VOC, в котором все оценки
 * элемента заменены на высшую. Неположителен; ноль — элемент VOC не снижал.
 */
export function damageOf(ratings, project, key) {
  const liftedVoc = voc(
    ratings.map((rating) => (projectKeys(rating, project).includes(key) ? { mark: TOP_MARK } : rating)),
  );
  const actualVoc = voc(ratings);
  return actualVoc === null ? null : actualVoc - liftedVoc;
}

/** Отклонение от ближайшей границы коридора по показанным значениям (`D-22`); внутри коридора — ноль. */
export function planDeviation(value, plan) {
  const status = planStatus(value, plan);
  if (status === BELOW_PLAN) return roundVoc(value) - roundVoc(plan.min);
  if (status === ABOVE_PLAN) return roundVoc(value) - roundVoc(plan.max);
  return status === null ? null : 0;
}

/**
 * Подсветка ячеек под режим (`D-45`, `D-46`): `tone` — токен шкалы `D-27`,
 * `strength` — доля от самого сильного отклонения того же знака на карте.
 * `columnPlans[i]` — коридор, покрывающий колонку `i`, или `null`.
 */
export function highlightHeatmap(heatmap, mode, columnPlans = []) {
  const measured = heatmap.rows.map(({ cells }) =>
    cells.map((cell, index) => {
      if (cell.voc === null) return null;
      if (mode === HIGHLIGHT_PLAN) return planDeviation(cell.voc, columnPlans[index]);
      if (mode === HIGHLIGHT_DAMAGE) return roundImpact(cell.damage);
      return null;
    }),
  );
  const values = measured.flat().filter((value) => value !== null);
  const worst = Math.max(0, ...values.map((value) => -value));
  const best = Math.max(0, ...values);

  return measured.map((row) =>
    row.map((value) => {
      if (value === null) return { tone: null, strength: 0, value: null };
      if (value < 0) return { tone: 'bad', strength: -value / worst, value };
      if (value > 0) return { tone: 'good', strength: value / best, value };
      return { tone: mode === HIGHLIGHT_PLAN ? 'mid' : null, strength: 0, value };
    }),
  );
}
