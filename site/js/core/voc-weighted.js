/**
 * VOC 2.1 роли: средневзвешенное VOC сценариев ДКО с весом — числом срабатываний их триггеров за дни периода в роли и
 * канале. Сценарий триггера — `scenario` справочника сборки (триггер → сценарий → продукт). Методика — `docs/calc-core.md` §9.
 */

import { recentCache } from './recent.js';

/* `vocVersion` в состоянии; у VOC 2.1 — и `voc` записи плана. Роли считаются по VOC 1.0, VOC 2.1 — выбор разработчика (`voc=2.1` в URL) */
export const VOC_21 = '2.1';
export const VOC_10 = '1.0';

export const NO_EXPORT = 'Не загружены оценки для VOC 2.1';
export const FAILED_EXPORT = 'Не удалось получить оценки для VOC 2.1';
export const NO_SCENARIOS = 'нет сценариев ДКО в справочнике';
/* Канал целиком — только для сверки версий (core/voc-compare.js): утверждённой формулы VOC 2.1 для канала нет */
export const ALL_ROLES = '*';
const ofRole = (role) => (item) => role === ALL_ROLES || item.role === role;

const inPeriod = (date, { from, to }) => date >= from && date <= to;

/* Сценарии оценки без повторов: два триггера одного сценария не удваивают оценку внутри него (data-model §5.2) */
export function scenariosOf(row, mapping) {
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

/** Почему у оценок нет VOC 2.1: VOC 1.0 вместо него не подставляется. */
export function missingWeighted({ voc: value, reason, coverage }) {
  if (value !== null) return null;
  if (reason === NO_SCENARIOS) return 'В справочнике канала нет сценариев';
  if (!coverage.mappedWeight && !coverage.unmappedFirings) return 'Не загружены срабатывания триггеров за период';
  return 'Срабатывания не сопоставились с оценками по сценариям';
}

/* Срабатывания роли по датам — один раз на справочник: линия спрашивает веса на каждый интервал */
const roleFirings = recentCache(32);
function firingsOfRole(reference, channel, role) {
  return roleFirings(reference, JSON.stringify([channel, role]), () => (reference.firings ?? [])
    .filter((firing) => firing.channel === channel && ofRole(role)(firing))
    .sort((left, right) => (left.date < right.date ? -1 : Number(left.date > right.date))));
}

function firstFrom(firings, date) {
  let low = 0;
  let high = firings.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (firings[middle].date < date) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * Влияние продуктов на VOC 2.1: на сколько он отличается от VOC 2.1 без сценариев продукта, `W_п × (VOC_п − VOC) / (W − W_п)`.
 * `mentions` и `others` — оценки без повторов в вошедших сценариях продукта и остальных: оценки вне расчёта влияния не подтверждают.
 */
export function weightedProducts({ voc: total, weight: all, scenarios }, ratings, { reference, channel }) {
  const mapping = reference?.operations?.[channel] ?? {};
  const productOfScenario = new Map(scenarios.map(({ scenario, product }) => [scenario, product]));
  const products = new Map();
  for (const { product, weight, voc } of scenarios) {
    if (!product) continue;
    const entry = products.get(product) ?? { key: product, weight: 0, vocSum: 0, mentions: 0, others: 0 };
    entry.weight += weight;
    entry.vocSum += weight * voc;
    products.set(product, entry);
  }
  for (const row of ratings) {
    const rated = new Set([...scenariosOf(row, mapping)].filter((name) => productOfScenario.has(name)).map((name) => productOfScenario.get(name)));
    for (const entry of products.values()) {
      if (rated.has(entry.key)) entry.mentions += 1;
      if (rated.size > Number(rated.has(entry.key))) entry.others += 1;
    }
  }
  return [...products.values()].map(({ key, weight, vocSum, mentions, others }) => {
    const rest = all - weight;
    const vocWithout = rest > 0 ? (total * all - vocSum) / rest : null;
    return { key, mentions, others, voc: vocSum / weight, vocWithout, influence: vocWithout === null ? null : total - vocWithout };
  });
}

/** Срабатывания роли в канале за дни периода. */
export function firingsIn({ reference, channel, role }, period) {
  const firings = reference ? firingsOfRole(reference, channel, role) : [];
  const start = firstFrom(firings, period.from);
  let end = start;
  while (end < firings.length && firings[end].date <= period.to) end += 1;
  return firings.slice(start, end);
}

/** Расчёт VOC 2.1 роли в канале: `(оценки, период) → weightedVoc`. */
export const weightedMeasure = ({ reference, channel, role }) => (ratings, period) => (
  weightedVoc({ ratings, reference, firings: firingsIn({ reference, channel, role }, period), period, channel, role }));

/**
 * `slice` — фильтр оценок дополнительного разреза (регион, сегмент, ОС); веса он не сужает. `weightsOs` — веса только
 * из строк срабатываний с этой ОС (`ios` / `and`); по умолчанию веса общие для роли и канала.
 * Роль оценок и срабатываний — только по разметке роли (`D-65`).
 */
export function weightedVoc({ ratings, reference, firings, period, channel, role, slice = null, weightsOs = null }) {
  const mapping = reference?.operations?.[channel] ?? {};
  const sameRole = ofRole(role);
  /* Без сценариев VOC 2.1 не подменяется продуктом: срабатывания и оценки уходят в покрытие, VOC — null с причиной */
  const hasScenarios = Object.values(mapping).some((entry) => entry?.scenario);
  const scenarios = new Map();
  const unmappedTriggers = new Map();
  let firingsWithoutOs = 0;

  for (const firing of firings) {
    if (firing.channel !== channel || !sameRole(firing) || !inPeriod(firing.date, period)) continue;
    if (weightsOs && firing.os !== weightsOs) {
      if (!firing.os) firingsWithoutOs += firing.count;
      continue;
    }
    const entry = mapping[firing.trigger];
    /* Первым — сценарий справочника, по нему же сгруппированы оценки; счётчик называет его триггеру без оценок */
    const scenario = entry?.scenario ?? firing.scenario;
    if (scenario) {
      const found = scenarioEntry(scenarios, scenario);
      found.weight += firing.count;
      if (entry?.product) found.products.add(entry.product);
    } else unmappedTriggers.set(firing.trigger, (unmappedTriggers.get(firing.trigger) ?? 0) + firing.count);
  }

  const eligible = ratings.filter((row) => row.channel === channel && sameRole(row)
    && Number.isFinite(row.mark) && inPeriod(row.appeal_date, period) && (!slice || slice(row)));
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
    },
  };
}
