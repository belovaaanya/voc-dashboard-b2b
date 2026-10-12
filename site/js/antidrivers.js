import { breakdown } from './breakdown.js';
import { decomposeVocChange } from './impact.js';
import { MARKS, voc } from './metrics.js';
import { ABOVE_PLAN, BELOW_PLAN, planStatus } from './plan.js';
import { roundImpact, roundShare, roundVoc } from './round.js';
import { buildTimeSeries } from './timeseries.js';

export const HIGHLIGHT_NONE = 'none';
export const HIGHLIGHT_PLAN = 'plan';
export const HIGHLIGHT_DAMAGE = 'damage';
export const HIGHLIGHT_SHARE = 'share';

/* `ДКО` — категория основного негатива факта (`R-38`, `R-48`): не фильтр шапки, поэтому не в `DIMENSIONS` */
export const CATEGORY_CUT = { key: 'category', title: 'ДКО', values: (row) => [row.category] };

const ELEMENT_MODES = [HIGHLIGHT_NONE, HIGHLIGHT_PLAN, HIGHLIGHT_DAMAGE];
const CATEGORY_MODES = [HIGHLIGHT_NONE, HIGHLIGHT_SHARE, HIGHLIGHT_DAMAGE];

export function highlightModes(cutKey) {
  return cutKey === CATEGORY_CUT.key ? CATEGORY_MODES : ELEMENT_MODES;
}

/** Режим, которого у разреза нет, сбрасывается на «Без подсветки» (`R-48`). */
export function highlightFor(cutKey, mode) {
  return highlightModes(cutKey).includes(mode) ? mode : HIGHLIGHT_NONE;
}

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
        damage: damageOf(group, columnRatings[index].length),
      };
    }),
  }));

  return { columns, rows };
}

const hasCategory = (row) => typeof row.category === 'string' && row.category.trim() !== '';
const uniqueCount = (ratings) => new Set(ratings.map(({ voc_ccode: id }) => id)).size;

/** Жалобы категории, доля среди жалоб с категорией и damage — на сколько категория тянет вниз VOC среза (`R-48`, `J-06`). */
function categoryGroups(ratings) {
  const categorised = ratings.filter(hasCategory);
  const total = uniqueCount(categorised);
  const sliceVoc = voc(ratings);
  const groups = breakdown(categorised, CATEGORY_CUT.values).map((group) => {
    const share = group.mentions / total;
    return { key: group.key, complaints: group.mentions, share, damage: share * (sliceVoc - group.voc) };
  });
  return { total, sliceVoc, groups };
}

/** Строки `ДКО` — по damage за весь период, сверху самый большой (`R-48`). */
export function rankCategories(ratings, limit = 5) {
  return categoryGroups(ratings).groups
    .sort((left, right) => right.damage - left.damage || left.key.localeCompare(right.key, 'ru'))
    .slice(0, limit);
}

export function buildCategoryHeatmap(ratings, period, scale, keys) {
  const columns = buildTimeSeries(ratings, period, scale).map(({ from, to }) => ({ from, to }));
  const byColumn = columns.map(({ from, to }) => {
    const { total, sliceVoc, groups } = categoryGroups(ratings.filter(({ appeal_date: date }) => date >= from && date <= to));
    return { total, sliceVoc, groups: new Map(groups.map((group) => [group.key, group])) };
  });

  const rows = keys.map((key) => ({
    key,
    cells: byColumn.map(({ total, sliceVoc, groups }) => {
      if (total === 0) return { complaints: 0, share: null, damage: null, sliceVoc };
      const group = groups.get(key);
      return { complaints: group?.complaints ?? 0, share: group?.share ?? 0, damage: group?.damage ?? 0, sliceVoc };
    }),
  }));

  return { columns, rows, byCategory: true };
}

/** Пустая ячейка: у элемента — без оценок с ним, у `ДКО` — интервал без жалоб с категорией. */
export function isBlankCell(heatmap, cell) {
  return heatmap.byCategory ? cell.share === null : cell.voc === null;
}

/** `D-46`: VOC интервала минус VOC с оценками элемента, поднятыми до высшей; `voc_ccode` уникален. */
export function damageOf(group, intervalSize) {
  if (intervalSize === 0) return null;
  return group ? (group.mentions * (group.voc - TOP_MARK)) / intervalSize : 0;
}

/** Отклонение от ближайшей границы коридора по показанным значениям (`D-22`); внутри коридора — ноль. */
export function planDeviation(value, plan) {
  const status = planStatus(value, plan);
  if (status === BELOW_PLAN) return roundVoc(value) - roundVoc(plan.min);
  if (status === ABOVE_PLAN) return roundVoc(value) - roundVoc(plan.max);
  return status === null ? null : 0;
}

/** `strength` — доля от самого сильного значения того же знака на карте (`D-45`, `D-46`). */
export function highlightHeatmap(heatmap, mode, columnPlans = []) {
  const measured = heatmap.rows.map(({ cells }) =>
    cells.map((cell, index) => {
      if (isBlankCell(heatmap, cell)) return null;
      if (mode === HIGHLIGHT_PLAN) return planDeviation(cell.voc, columnPlans[index]);
      if (mode === HIGHLIGHT_DAMAGE) return roundImpact(cell.damage);
      if (mode === HIGHLIGHT_SHARE) return roundShare(cell.share * 100);
      return null;
    }),
  );
  const values = measured.flat().filter((value) => value !== null);
  /* У `ДКО` больше — хуже: красный тон, как у damage элемента; damage не выше нуля не подсвечен */
  if (mode === HIGHLIGHT_SHARE || (mode === HIGHLIGHT_DAMAGE && heatmap.byCategory)) {
    const worst = Math.max(0, ...values);
    return measured.map((row) =>
      row.map((value) => {
        if (value === null) return { tone: null, strength: 0, value: null };
        return value > 0 ? { tone: 'bad', strength: value / worst, value } : { tone: null, strength: 0, value };
      }),
    );
  }
  const worst = Math.max(0, ...values.map((value) => -value));
  const best = Math.max(0, ...values);

  return measured.map((row) =>
    row.map((value) => {
      if (value === null) return { tone: null, strength: 0, value: null };
      if (value < 0) return { tone: 'bad', strength: -value / worst, value };
      if (value > 0) return { tone: 'good', strength: value / best, value };
      return { tone: mode === HIGHLIGHT_PLAN ? 'neutral' : null, strength: 0, value };
    }),
  );
}
