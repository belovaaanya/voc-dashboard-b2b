/**
 * VOC 2.1 роли: средневзвешенное VOC сценариев (продуктов справочника) с весом — числом срабатываний их триггеров за
 * дни периода в роли и канале. Методика, покрытие и открытые вопросы — `docs/calc-core.md` §9.
 */

import { dashboardRows, isCashbackTrigger } from './cashback.js';
import { roleRule } from './digest.js';

const inPeriod = (date, { from, to }) => date >= from && date <= to;

/* Продукты оценки без повторов: два триггера одного продукта не удваивают оценку внутри него (data-model §5.2) */
function scenariosOf(row, mapping) {
  const found = new Set();
  for (const trigger of row.operations ?? []) {
    const product = mapping[trigger]?.product;
    if (product) found.add(product);
  }
  return found;
}

function scenarioEntry(scenarios, name) {
  if (!scenarios.has(name)) scenarios.set(name, { scenario: name, weight: 0, markSum: 0, ratings: 0 });
  return scenarios.get(name);
}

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
    const product = mapping[firing.trigger]?.product;
    if (product) scenarioEntry(scenarios, product).weight += firing.count;
    else unmappedTriggers.set(firing.trigger, (unmappedTriggers.get(firing.trigger) ?? 0) + firing.count);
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
  }

  const all = [...scenarios.values()].map(({ scenario, weight, markSum, ratings: count }) => ({
    scenario, weight, ratings: count, voc: count ? markSum / count : null,
  }));
  const counted = all.filter(({ weight, ratings: count }) => weight > 0 && count > 0);
  const countedWeight = counted.reduce((sum, { weight }) => sum + weight, 0);
  const weightWithoutRatings = all.filter(({ weight, ratings: count }) => weight > 0 && count === 0);
  const uncoveredWeight = weightWithoutRatings.reduce((sum, { weight }) => sum + weight, 0);
  const mappedWeight = countedWeight + uncoveredWeight;
  const unmappedFirings = [...unmappedTriggers.values()].reduce((sum, count) => sum + count, 0);
  const byName = (left, right) => right.weight - left.weight || left.scenario.localeCompare(right.scenario, 'ru');

  return {
    voc: countedWeight ? counted.reduce((sum, { weight, voc }) => sum + weight * voc, 0) / countedWeight : null,
    /* VOC 1.0 того же среза — для сверки: простое среднее оценок, в которых есть сценарий или нет */
    ratingsVoc: eligible.length ? eligible.reduce((sum, { mark }) => sum + mark, 0) / eligible.length : null,
    ratings: eligible.length,
    weight: countedWeight,
    scenarios: counted.map((entry) => ({ ...entry, weightShare: entry.weight / countedWeight })).sort(byName),
    coverage: {
      mappedWeight,
      uncoveredWeight,
      uncoveredWeightShare: mappedWeight ? uncoveredWeight / mappedWeight : null,
      weightWithoutRatings: weightWithoutRatings.map(({ scenario, weight }) => ({ scenario, weight })).sort(byName),
      ratedWithoutWeight: all.filter(({ weight, ratings: count }) => weight === 0 && count > 0)
        .map(({ scenario, ratings: count, voc }) => ({ scenario, ratings: count, voc }))
        .sort((left, right) => right.ratings - left.ratings || left.scenario.localeCompare(right.scenario, 'ru')),
      unmappedFirings,
      unmappedTriggers: [...unmappedTriggers].map(([trigger, count]) => ({ trigger, firings: count }))
        .sort((left, right) => right.firings - left.firings || left.trigger.localeCompare(right.trigger, 'ru')),
      ratingsWithoutScenario,
      firingsWithoutOs,
      excludedCashbackFirings,
    },
  };
}
