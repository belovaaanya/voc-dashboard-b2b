/**
 * VOC 2.1 роли: средневзвешенное VOC сценариев ДКО с весом — числом срабатываний их триггеров за дни периода в роли и
 * канале. Сценарий — колонка `сценарий` справочника (триггер → сценарий → продукт). Методика — `docs/calc-core.md` §9.
 */

import { dashboardRows, isCashbackTrigger } from './cashback.js';
import { roleRule } from './digest.js';

export const NO_SCENARIOS = 'нет сценариев ДКО в справочнике';

const inPeriod = (date, { from, to }) => date >= from && date <= to;

/* Сценарии оценки без повторов: два триггера одного сценария не удваивают оценку внутри него (data-model §5.2) */
function scenariosOf(row, mapping) {
  const found = new Set();
  for (const trigger of row.operations ?? []) {
    const scenario = mapping[trigger]?.scenario;
    if (scenario) found.add(scenario);
  }
  return found;
}

function scenarioEntry(scenarios, name) {
  if (!scenarios.has(name)) scenarios.set(name, { scenario: name, products: new Set(), weight: 0, markSum: 0, ratings: 0 });
  return scenarios.get(name);
}

/* Триггеры одного сценария с разными продуктами — ошибка справочника: продукта нет, сценарий — в покрытии */
const productOf = ({ products }) => (products.size === 1 ? [...products][0] : null);

/**
 * `slice` — фильтр оценок дополнительного разреза (регион, сегмент, ОС); веса он не сужает. `weightsOs` — веса только
 * из строк срабатываний с этой ОС (`ios` / `and`); по умолчанию веса общие для роли и канала.
 * `matchRole` — правило роли из дайджеста (`roleRule`): по нему отбираются оценки и срабатывания с сегментом;
 * срабатывания без сегмента сравниваются с ролью по имени.
 */
export function weightedVoc({
  ratings, reference, firings, period, channel, role,
  slice = null, weightsOs = null, includeCashback = true, matchRole = roleRule(channel, role).match,
}) {
  const mapping = reference?.operations?.[channel] ?? {};
  /* Без сценариев VOC 2.1 не подменяется продуктом: срабатывания и оценки уходят в покрытие, VOC — null с причиной */
  const hasScenarios = Object.values(mapping).some((entry) => entry?.scenario);
  const scenarios = new Map();
  const unmappedTriggers = new Map();
  let firingsWithoutOs = 0;
  let excludedCashbackFirings = 0;

  for (const firing of firings) {
    const inRole = firing.segment ? matchRole(firing) : firing.role === role;
    if (firing.channel !== channel || !inRole || !inPeriod(firing.date, period)) continue;
    if (weightsOs && firing.os !== weightsOs) {
      if (!firing.os) firingsWithoutOs += firing.count;
      continue;
    }
    if (!includeCashback && isCashbackTrigger(firing.trigger, reference)) {
      excludedCashbackFirings += firing.count;
      continue;
    }
    const entry = mapping[firing.trigger];
    if (entry?.scenario) {
      const found = scenarioEntry(scenarios, entry.scenario);
      found.weight += firing.count;
      if (entry.product) found.products.add(entry.product);
    } else unmappedTriggers.set(firing.trigger, (unmappedTriggers.get(firing.trigger) ?? 0) + firing.count);
  }

  const eligible = dashboardRows(ratings, { includeCashback }, reference).filter((row) => row.channel === channel
    && Number.isFinite(row.mark) && inPeriod(row.appeal_date, period) && matchRole(row) && (!slice || slice(row)));
  let ratingsWithoutScenario = 0;
  for (const row of eligible) {
    const found = scenariosOf(row, mapping);
    if (!found.size) ratingsWithoutScenario += 1;
    for (const name of found) {
      const entry = scenarioEntry(scenarios, name);
      entry.markSum += row.mark;
      entry.ratings += 1;
    }
    for (const trigger of row.operations ?? []) {
      const { scenario, product } = mapping[trigger] ?? {};
      if (scenario && product) scenarios.get(scenario).products.add(product);
    }
  }

  const all = [...scenarios.values()].map((entry) => ({
    scenario: entry.scenario, product: productOf(entry), products: entry.products,
    weight: entry.weight, ratings: entry.ratings, voc: entry.ratings ? entry.markSum / entry.ratings : null,
  }));
  const counted = all.filter(({ weight, ratings: count }) => weight > 0 && count > 0);
  const countedWeight = counted.reduce((sum, { weight }) => sum + weight, 0);
  const weightWithoutRatings = all.filter(({ weight, ratings: count }) => weight > 0 && count === 0);
  const uncoveredWeight = weightWithoutRatings.reduce((sum, { weight }) => sum + weight, 0);
  const mappedWeight = countedWeight + uncoveredWeight;
  const unmappedFirings = [...unmappedTriggers.values()].reduce((sum, count) => sum + count, 0);
  const byWeight = (left, right) => right.weight - left.weight || left.scenario.localeCompare(right.scenario, 'ru');
  const byName = (left, right) => left.localeCompare(right, 'ru');

  return {
    voc: countedWeight ? counted.reduce((sum, { weight, voc }) => sum + weight * voc, 0) / countedWeight : null,
    reason: hasScenarios ? null : NO_SCENARIOS,
    /* VOC 1.0 того же среза — для сверки: простое среднее оценок, в которых есть сценарий или нет */
    ratingsVoc: eligible.length ? eligible.reduce((sum, { mark }) => sum + mark, 0) / eligible.length : null,
    ratings: eligible.length,
    weight: countedWeight,
    scenarios: counted.map(({ scenario, product, weight, ratings: count, voc }) => ({
      scenario, product, weight, ratings: count, voc, weightShare: weight / countedWeight,
    })).sort(byWeight),
    coverage: {
      mappedWeight,
      uncoveredWeight,
      uncoveredWeightShare: mappedWeight ? uncoveredWeight / mappedWeight : null,
      weightWithoutRatings: weightWithoutRatings.map(({ scenario, product, weight }) => ({ scenario, product, weight })).sort(byWeight),
      ratedWithoutWeight: all.filter(({ weight, ratings: count }) => weight === 0 && count > 0)
        .map(({ scenario, product, ratings: count, voc }) => ({ scenario, product, ratings: count, voc }))
        .sort((left, right) => right.ratings - left.ratings || left.scenario.localeCompare(right.scenario, 'ru')),
      /* Триггеры срабатываний без сценария ДКО, в том числе без пары в справочнике */
      unmappedFirings,
      unmappedTriggers: [...unmappedTriggers].map(([trigger, count]) => ({ trigger, firings: count }))
        .sort((left, right) => right.firings - left.firings || left.trigger.localeCompare(right.trigger, 'ru')),
      scenariosWithSeveralProducts: all.filter(({ products }) => products.size > 1)
        .map(({ scenario, products }) => ({ scenario, products: [...products].sort(byName) })),
      ratingsWithoutScenario,
      firingsWithoutOs,
      excludedCashbackFirings,
    },
  };
}
