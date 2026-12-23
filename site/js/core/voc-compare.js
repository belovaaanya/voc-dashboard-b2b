/**
 * Сверка VOC 1.0 и VOC 2.1 по одним и тем же оценкам: каналы, роли, триггеры и категории негатива.
 * Методика — `docs/calc-core.md` §10.
 */

import { ignoredCauseKey } from './analytical-causes.js';
import { CATEGORY_CUT } from './antidrivers.js';
import { UNLABELLED } from './breakdown.js';
import { createLabels } from './labels.js';
import { voc } from './metrics.js';
import { ROLE_ORDER } from './digest.js';
import { ALL_ROLES, firingsIn, missingWeighted, scenariosOf, weightedMeasure } from './voc-weighted.js';

export const NO_ROLE_FIRINGS = 'Срабатываний без роли в счётчике нет';

const gapOf = (left, right) => (left === null || right === null ? null : right - left);

/* Оценки, которые есть в VOC 1.0, но не вошли в VOC 2.1: у них нет сценария или он ни разу не сработал */
function uncountedRatings(ratings, { scenarios }, mapping) {
  const counted = new Set(scenarios.map(({ scenario }) => scenario));
  return ratings.filter((row) => ![...scenariosOf(row, mapping)].some((name) => counted.has(name))).length;
}

function versionsOf(ratings, { reference, channel, role, period }) {
  const detail = weightedMeasure({ reference, channel, role })(ratings, period);
  return { role, ratings: detail.ratings, firings: detail.weight, uncounted: uncountedRatings(ratings, detail, reference?.operations?.[channel] ?? {}), voc10: detail.ratingsVoc, voc21: detail.voc,
    gap: gapOf(detail.ratingsVoc, detail.voc), missing: missingWeighted(detail) };
}

const withoutRole = (ratings) => ({ role: null, ratings: ratings.length, firings: 0, uncounted: ratings.length, voc10: voc(ratings), voc21: null, gap: null, missing: NO_ROLE_FIRINGS });

const ratedIn = (rows, channel, { from, to }) => rows.filter((row) => row.channel === channel && Number.isFinite(row.mark)
  && row.appeal_date >= from && row.appeal_date <= to);

/** Обе версии канала целиком и его ролей: четыре роли «Главной» всегда, прочие — если за период есть их оценки, последними — без роли. */
export function compareRoles({ rows, reference, channel, period }) {
  const ratings = ratedIn(rows, channel, period);
  const byRole = new Map(ROLE_ORDER.map((role) => [role, []]));
  for (const row of ratings) {
    const role = row.role || null;
    if (!byRole.has(role)) byRole.set(role, []);
    byRole.get(role).push(row);
  }
  const others = [...byRole].filter(([role]) => !ROLE_ORDER.includes(role))
    .sort(([left, a], [right, b]) => Number(left === null) - Number(right === null) || b.length - a.length || left.localeCompare(right, 'ru'));
  const roles = [...ROLE_ORDER.map((role) => [role, byRole.get(role)]), ...others];
  return {
    channel,
    total: versionsOf(ratings, { reference, channel, role: ALL_ROLES, period }),
    roles: roles.map(([role, list]) => (role === null ? withoutRole(list) : versionsOf(list, { reference, channel, role, period }))),
  };
}

const add = (map, key, amount) => map.set(key, (map.get(key) ?? 0) + amount);

function entryOf(entries, key) {
  if (!entries.has(key)) entries.set(key, { key, ratings: 0, markSum: 0, scenarioRatings: new Map(), scenarioMarks: new Map(), firings: 0, scenarioFirings: new Map() });
  return entries.get(key);
}

/* VOC 2.1 без оценок и срабатываний элемента: сценарий, оставшийся без веса или оценок, выходит из расчёта, как в `weightedVoc` */
function weightedWithout(scenarios, entry) {
  let sum = 0;
  let total = 0;
  for (const { scenario, weight, ratings, voc: level } of scenarios) {
    const restWeight = weight - (entry.scenarioFirings.get(scenario) ?? 0);
    const restRatings = ratings - (entry.scenarioRatings.get(scenario) ?? 0);
    if (restWeight <= 0 || restRatings <= 0) continue;
    sum += restWeight * ((level * ratings - (entry.scenarioMarks.get(scenario) ?? 0)) / restRatings);
    total += restWeight;
  }
  return total ? sum / total : null;
}

/* Доля оценок элемента внутри сценариев, взвешенная их срабатываниями */
const weightedShare = (scenarios, entry, weight) => (weight
  ? scenarios.reduce((sum, { scenario, weight: own, ratings }) => sum + (own * (entry.scenarioRatings.get(scenario) ?? 0)) / ratings, 0) / weight : null);

function compareInfluence({ rows, reference, channel, role, period }, { keysOf, dimension, ownFirings }) {
  const ratings = ratedIn(rows, channel, period).filter((row) => role === ALL_ROLES || row.role === role);
  const detail = weightedMeasure({ reference, channel, role })(ratings, period);
  const mapping = reference?.operations?.[channel] ?? {};
  const label = createLabels(reference);
  const entries = new Map();
  let markSum = 0;
  for (const row of ratings) {
    markSum += row.mark;
    const scenarios = scenariosOf(row, mapping);
    for (const key of new Set(keysOf(row))) {
      const entry = entryOf(entries, key);
      entry.ratings += 1;
      entry.markSum += row.mark;
      for (const scenario of scenarios) {
        add(entry.scenarioRatings, scenario, 1);
        add(entry.scenarioMarks, scenario, row.mark);
      }
    }
  }
  const firings = ownFirings ? firingsIn({ reference, channel, role }, period) : [];
  for (const { trigger, count, scenario: own } of firings) {
    const entry = entryOf(entries, trigger);
    entry.firings += count;
    const scenario = mapping[trigger]?.scenario ?? own;
    if (scenario) add(entry.scenarioFirings, scenario, count);
  }
  const counted = new Set(detail.scenarios.map(({ scenario }) => scenario));
  const countedFirings = ({ scenarioFirings }) => [...scenarioFirings].reduce((sum, [scenario, count]) => sum + (counted.has(scenario) ? count : 0), 0);
  const compared = [...entries.values()].filter(({ key }) => !ignoredCauseKey(dimension, key, label)).map((entry) => {
    const rest = ratings.length - entry.ratings;
    const without10 = rest > 0 ? (markSum - entry.markSum) / rest : null;
    const without21 = detail.voc === null ? null : weightedWithout(detail.scenarios, entry);
    const influence10 = gapOf(without10, detail.ratingsVoc);
    const influence21 = gapOf(without21, detail.voc);
    return {
      key: entry.key, ratings: entry.ratings, voc: entry.ratings ? entry.markSum / entry.ratings : null, firings: entry.firings,
      share10: ratings.length ? entry.ratings / ratings.length : null,
      share21: ownFirings ? (detail.weight ? countedFirings(entry) / detail.weight : null) : weightedShare(detail.scenarios, entry, detail.weight),
      influence10, influence21, gap: gapOf(influence10, influence21),
    };
  });
  /* Первыми — где версии расходятся сильнее; без разницы — по числу оценок */
  const items = compared.sort((left, right) => Math.abs(right.gap ?? 0) - Math.abs(left.gap ?? 0) || right.ratings - left.ratings || left.key.localeCompare(right.key, 'ru'));
  return { items, ratings: ratings.length, missing: ratings.length ? missingWeighted(detail) : null };
}

const triggersOf = (row) => (row.operations?.length ? row.operations : [UNLABELLED]);

/** Влияние триггеров на VOC каждой версии: из VOC 2.1 вместе с оценками триггера уходят и его срабатывания. */
export const compareTriggers = (slice) => compareInfluence(slice, { keysOf: triggersOf, dimension: 'trigger', ownFirings: true });

/** Влияние категорий негатива — у жалоб (оценки 1–4), как в «Сравнении выборок»; срабатываний у категории нет, веса сценариев прежние. */
export const compareCategoryInfluence = (slice) => compareInfluence(slice, {
  keysOf: (row) => (row.mark > 4 ? [] : CATEGORY_CUT.values(row, slice.reference)), dimension: 'category', ownFirings: false,
});
