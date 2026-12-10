import { breakdown } from './breakdown.js';
import { categoryValues, ignoredCauseKey } from './analytical-causes.js';
import { OS_ANDROID, OS_IOS, osCode, osName } from './dimensions.js';
import { createLabels, normalizeLabel } from './labels.js';
import { MARKS, voc } from './metrics.js';
import { ABOVE_PLAN, BELOW_PLAN, planStatus } from './plan.js';
import { roundImpact, roundShare, roundVoc } from './round.js';
import { MINIMUM_RATINGS } from './sufficiency.js';
import { buildTimeSeries } from './timeseries.js';

export const HIGHLIGHT_NONE = 'none';
export const HIGHLIGHT_PLAN = 'plan';
export const HIGHLIGHT_DAMAGE = 'damage';
/** J-135: влияние — насколько VOC интервала выше, чем без оценок с элементом. */
export const HIGHLIGHT_INFLUENCE = 'influence';
/* Влияние меньше этого по модулю — около нуля: VOC без элемента на экране (два знака) почти не меняется, ячейка серая */
export const INFLUENCE_NEUTRAL = 0.005;
export const HIGHLIGHT_SHARE = 'share';
/** J-38: частотность ДКО — число жалоб категории, подсвечена как доля и damage. */
export const HIGHLIGHT_FREQUENCY = 'frequency';

/* J-33: исключение только для расчётов ДКО антидрайверов, по ключу и подписи. */
function refusedCategory(key, label) {
  return [key, label('category', key)].some(value => typeof value === 'string'
    && normalizeLabel(value) === 'клиент отказался говорить');
}

function antidriverCategoryValues(row, reference) {
  const label = createLabels(reference);
  const category = Object.hasOwn(row, 'dko_category') ? row.dko_category : row.category;
  return categoryValues({ category }, reference).filter(key => !refusedCategory(key, label));
}

/* `ДКО` — категория основного негатива факта (`R-38`, `R-48`): не фильтр шапки, поэтому не в `DIMENSIONS` */
export const CATEGORY_CUT = { key: 'category', title: 'Категории негатива', fullTitle: 'Категория основного негатива', values: antidriverCategoryValues };

/*
  J-112: разрез версий приложения — только у АБМ, хотя версии бывают и у НИБ. Номера версий
  iOS и Android независимы, поэтому разрез всегда по одной ОС: общей строки версии нет
*/
export const VERSION_CHANNEL = 'АБМ';
export const VERSION_CUT = { key: 'app_version', title: 'Версии', fullTitle: 'Версии приложения' };
export const NO_VERSION = 'Без версии';

/* Порядок ОС в переключателе разреза «Версии» и в параметрах выгрузки (J-213) */
const VERSION_OS_ORDER = [OS_ANDROID, OS_IOS];

const textOf = (value) => (typeof value === 'string' ? value.trim() : '');

/** Код ОС без учёта регистра: выгрузка пишет его по-разному, а другая ОС не входит ни в iOS, ни в Android. */
export function versionOs(row) {
  return osCode(row.device_os);
}

/* В старой сборке без поля поиск идёт по всем оценкам канала: ответ один на массив оценок, а блок перерисовывается часто */
const versionsFound = new WeakMap();

export function offersVersions(rows, channel) {
  if (channel !== VERSION_CHANNEL) return false;
  if (!versionsFound.has(rows)) versionsFound.set(rows, rows.some((row) => row.channel === channel && textOf(row.app_version)));
  return versionsFound.get(rows);
}

/** ОС, которые есть в срезе: фильтр шапки сужает выбор, а не спорит с ним. */
export function versionOsChoices(rows) {
  const found = new Set();
  for (const row of rows) {
    const os = versionOs(row);
    if (os) found.add(os);
    if (found.size === VERSION_OS_ORDER.length) break;
  }
  return VERSION_OS_ORDER.filter((os) => found.has(os));
}

/** Строка версии — номер как есть. J-135: схлопывания «без последней цифры» больше нет. */
export function versionKey(version) {
  return textOf(version) || NO_VERSION;
}

/* J-128: строка версии — платформа и номер вместе: номера iOS и Android независимы и не склеиваются */
export function versionRowKey(row) {
  const os = versionOs(row);
  return os ? `${osName(os)} ${versionKey(row.app_version)}` : null;
}

export function splitVersionKey(key) {
  const space = key.indexOf(' ');
  return space > 0 ? { os: key.slice(0, space), version: key.slice(space + 1) } : { os: null, version: key };
}

/** «Новый срез» календаря — только версия с номером: «Без версии» новой версией не бывает. */
export function numberedVersionKey(row) {
  return textOf(row.app_version) ? versionRowKey(row) : null;
}

/* J-38: режима «Без подсветки» нет ни в одном разрезе */
const ELEMENT_MODES = [HIGHLIGHT_PLAN, HIGHLIGHT_DAMAGE, HIGHLIGHT_INFLUENCE];
const CATEGORY_MODES = [HIGHLIGHT_FREQUENCY, HIGHLIGHT_SHARE, HIGHLIGHT_DAMAGE];

export function highlightModes(cutKey) {
  return cutKey === CATEGORY_CUT.key ? CATEGORY_MODES : ELEMENT_MODES;
}

/** J-504: у категорий негатива по умолчанию доля, у остальных разрезов — «План». */
export function defaultHighlight(cutKey) {
  return cutKey === CATEGORY_CUT.key ? HIGHLIGHT_SHARE : HIGHLIGHT_PLAN;
}

/** Режим, которого у разреза нет, сбрасывается на умолчание разреза (`R-48`, `J-38`). */
export function highlightFor(cutKey, mode) {
  return highlightModes(cutKey).includes(mode) ? mode : defaultHighlight(cutKey);
}

const TOP_MARK = MARKS.at(-1);

/** J-11: текущая частотность — уникальные оценки с элементом, без зависимости от VOC и прошлого периода. */
export function frequentElements(ratings, project, label, dimension = 'trigger') {
  return breakdown(ratings, project)
    .filter(({ key }) => !ignoredCauseKey(dimension, key, label))
    .sort((left, right) => right.mentions - left.mentions || left.key.localeCompare(right.key, 'ru'));
}

/**
  J-149 → один список: строки версий нескольких ОС — одной картой по частотности, как у одной ОС
  (больше оценок — выше, при равенстве — по ключу). Ячейки каждая ОС считает сама: урон и влияние —
  внутри своей платформы, номера версий iOS и Android независимы
*/
export function mergeVersionHeatmaps(parts) {
  const ranked = parts.flatMap((part) => part.ranked)
    .sort((left, right) => right.mentions - left.mentions || left.key.localeCompare(right.key, 'ru'));
  const rows = new Map(parts.flatMap((part) => part.heatmap.rows.map((row) => [row.key, row])));
  return {
    ranked,
    heatmap: { columns: parts[0].heatmap.columns, rows: ranked.map(({ key }) => rows.get(key)).filter(Boolean) },
  };
}

export function buildHeatmap(ratings, period, scale, project, keys) {
  const columns = buildTimeSeries(ratings, period, scale).map(({ from, to }) => ({ from, to }));
  const columnRatings = ratingsByColumn(ratings, columns);
  const groupsByColumn = columnRatings.map((rows) => new Map(breakdown(rows, project).map((group) => [group.key, group])));

  const columnVoc = columnRatings.map((rows) => voc(rows));
  /* Квартал: оценки строки по месяцам, попавшим в период, — веса плана квартала (quarterPlan) */
  const monthsByColumn = scale === 'quarter' ? columns.map((column, index) => monthMentions(columnRatings[index], column, project)) : null;
  const rows = keys.filter(key => !ignoredCauseKey('trigger', key)).map((key) => ({
    key,
    cells: groupsByColumn.map((groups, index) => {
      const group = groups.get(key);
      return {
        voc: group?.voc ?? null,
        mentions: group?.mentions ?? 0,
        damage: elementDamage(group, columnRatings[index].length),
        ...influenceOf(group, columnRatings[index].length, columnVoc[index]),
        ...(monthsByColumn ? { months: monthsByColumn[index].map(({ from, to, groups: month }) => ({ from, to, mentions: month.get(key)?.mentions ?? 0 })) } : {}),
      };
    }),
  }));

  return { columns, rows };
}

/*
  Месяцы колонки, обрезанные её границами, и группы строк в каждом. Код оценки, повторённый в другом месяце,
  ячейка считает один раз (D-09) — и вес он даёт один раз, месяцу первой встречи: сумма весов = оценки ячейки
*/
function monthMentions(ratings, column, project) {
  const months = buildTimeSeries([], column, 'month').map(({ from, to }) => ({ from, to }));
  const seen = new Set();
  const unique = ratings.filter(({ voc_ccode: code }) => !seen.has(code) && seen.add(code));
  return ratingsByColumn(unique, months).map((rows, index) => ({
    ...months[index],
    groups: new Map(breakdown(rows, project).map((group) => [group.key, group])),
  }));
}

/**
 * План квартала для строки: среднее месячных коридоров, взвешенное по оценкам строки в каждом месяце.
 * Месяц без коридора или без оценок строки не участвует; не осталось ни одного — плана нет (null).
 * `planOfMonth({ from, to })` — коридор месяца по обычному правилу planFor. Месяцы и дни так не считаются.
 */
export function quarterPlan(months = [], planOfMonth) {
  let weight = 0;
  let min = 0;
  let max = 0;
  for (const month of months) {
    const plan = month.mentions > 0 ? planOfMonth(month) : null;
    if (!Number.isFinite(plan?.min) || !Number.isFinite(plan?.max)) continue;
    weight += month.mentions;
    min += plan.min * month.mentions;
    max += plan.max * month.mentions;
  }
  return weight ? { min: min / weight, max: max / weight, weighted: true } : null;
}

/* Один проход вместо фильтра на столбец: столбцы идут подряд по датам и не пересекаются */
function ratingsByColumn(ratings, columns) {
  const grouped = columns.map(() => []);
  for (const rating of ratings) {
    const date = rating.appeal_date;
    if (typeof date !== 'string') continue;
    let low = 0;
    let high = columns.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (date < columns[middle].from) high = middle - 1;
      else if (date > columns[middle].to) low = middle + 1;
      else {
        grouped[middle].push(rating);
        break;
      }
    }
  }
  return grouped;
}

const uniqueCount = (ratings) => new Set(ratings.map(({ voc_ccode: id }) => id)).size;

/** Жалобы категории, доля среди жалоб с категорией и урон — часть разрыва `5 − VOC среза` по потерям категории (`R-48`, `J-110`). */
function categoryGroups(ratings, reference) {
  const categorised = ratings.filter(row => CATEGORY_CUT.values(row, reference).length > 0);
  const total = uniqueCount(categorised);
  const sliceVoc = voc(ratings);
  const found = breakdown(categorised, row => CATEGORY_CUT.values(row, reference));
  const lossOf = group => group.mentions * (TOP_MARK - group.voc);
  const totalLoss = found.reduce((sum, group) => sum + lossOf(group), 0);
  const groups = found.map(group => ({
    key: group.key,
    complaints: group.mentions,
    share: group.mentions / total,
    damage: totalLoss > 0 ? (TOP_MARK - sliceVoc) * lossOf(group) / totalLoss : 0,
  }));
  return { total, sliceVoc, groups };
}

/** J-11: строки `ДКО` — по числу уникальных жалоб за текущий период. */
export function rankCategories(ratings, limit = 10, reference = null) {
  return categoryGroups(ratings, reference).groups
    .sort((left, right) => right.complaints - left.complaints || left.key.localeCompare(right.key, 'ru'))
    .slice(0, limit);
}

export function buildCategoryHeatmap(ratings, period, scale, keys, reference = null) {
  const columns = buildTimeSeries(ratings, period, scale).map(({ from, to }) => ({ from, to }));
  const byColumn = ratingsByColumn(ratings, columns).map((rows) => {
    const { total, sliceVoc, groups } = categoryGroups(rows, reference);
    return { total, sliceVoc, groups: new Map(groups.map((group) => [group.key, group])) };
  });

  const label = createLabels(reference);
  const rows = keys.filter(key => !ignoredCauseKey('category', key, label) && !refusedCategory(key, label)).map((key) => ({
    key,
    cells: byColumn.map(({ total, sliceVoc, groups }) => {
      if (total === 0) return { complaints: 0, share: null, damage: null, sliceVoc };
      const group = groups.get(key);
      return { complaints: group?.complaints ?? 0, share: group?.share ?? 0, damage: group?.damage ?? 0, sliceVoc };
    }),
  }));

  return { columns, rows, byCategory: true };
}

/** ПД-212: строка элемента, у которой за весь период оценок меньше порога `D-25`; у `ДКО` жалобы, а не оценки — не помечается. */
export function fewRatingsRow(heatmap, row) {
  if (heatmap.byCategory) return false;
  return row.cells.reduce((sum, cell) => sum + cell.mentions, 0) < MINIMUM_RATINGS;
}

/** Пустая ячейка: у элемента — без оценок с ним, у `ДКО` — интервал без жалоб с категорией. */
export function isBlankCell(heatmap, cell) {
  return heatmap.byCategory ? cell.share === null : cell.voc === null;
}

/** `D-46`: VOC интервала минус VOC с оценками элемента, поднятыми до высшей; `voc_ccode` уникален. */
export function elementDamage(group, intervalSize) {
  if (intervalSize === 0) return null;
  return group ? (group.mentions * (group.voc - TOP_MARK)) / intervalSize : 0;
}

/**
 * Урон `D-46` элемента за весь показанный период и его доля разрыва VOC периода до 5. `groups` — `frequentElements` по тем же
 * оценкам. Подъём оценки целиком не аддитивен: доли строк в сумме могут быть больше 100 %. VOC = 5 — разрыва нет, доли нет.
 */
export function periodGapShares(groups, ratings) {
  const gap = ratings.length ? TOP_MARK - voc(ratings) : 0;
  return new Map(groups.map((group) => {
    const damage = elementDamage(group, ratings.length);
    return [group.key, { damage, gapShare: gap > 0 && damage !== null ? Math.max(0, -damage / gap) : null }];
  }));
}

/**
 * J-135: влияние — VOC интервала минус VOC того же интервала без оценок с элементом (оценка с несколькими
 * элементами уходит целиком). Без элемента VOC ниже — влияние положительное, выше — отрицательное.
 * Алгебраически m · (VOC элемента − VOC интервала) / (N − m); все оценки интервала с элементом — сравнивать не с чем.
 */
export function influenceOf(group, intervalSize, intervalVoc) {
  if (!group || intervalSize === 0) return { influence: null, vocWithout: null };
  const rest = intervalSize - group.mentions;
  if (rest <= 0) return { influence: null, vocWithout: null };
  const vocWithout = (intervalVoc * intervalSize - group.voc * group.mentions) / rest;
  return { influence: intervalVoc - vocWithout, vocWithout };
}

/** Отклонение от ближайшей границы коридора по показанным значениям (`D-22`); внутри коридора — ноль. */
export function planDeviation(value, plan) {
  const status = planStatus(value, plan);
  if (status === BELOW_PLAN) return roundVoc(roundVoc(value) - roundVoc(plan.min));
  if (status === ABOVE_PLAN) return roundVoc(roundVoc(value) - roundVoc(plan.max));
  return status === null ? null : 0;
}

const HEATMAP_CUTOFF_QUANTILE = 0.75;
const HEATMAP_CAP_QUANTILE = 0.95;

function quantile(sorted, p) {
  const index = (sorted.length - 1) * p;
  const low = Math.floor(index);
  return sorted[low] + (sorted[Math.ceil(index)] - sorted[low]) * (index - low);
}

/** Шкала подсветки тепловой карты: ниже Q75 — только рамка (`muted`), выше — сила 0,25…1 до Q95. Её же берёт VOC-дайджест. */
export function colourScale(values) {
  const sorted = values.filter(value => value > 0).sort((a, b) => a - b);
  if (!sorted.length) return () => ({ strength: 0, muted: false });
  const lower = sorted.length < 4 ? 0 : quantile(sorted, HEATMAP_CUTOFF_QUANTILE);
  const upper = sorted.length < 4 ? sorted.at(-1) : quantile(sorted, HEATMAP_CAP_QUANTILE);
  return magnitude => {
    if (magnitude < lower) return { strength: 0, muted: true };
    if (upper === lower) return { strength: 1, muted: false };
    const ratio = Math.min(1, Math.max(0, (magnitude - lower) / (upper - lower)));
    return { strength: lower === 0 ? ratio : 0.25 + 0.75 * ratio, muted: false };
  };
}

/**
 * Зелёная плана — линейно по всему диапазону от верхней границы коридора до 5,00: без отсечки по квантилям,
 * иначе при большинстве ячеек у 5,00 шкала снова схлопывается в одну насыщенность. Отклонение у самой границы —
 * бледная, 5,00 — самая насыщенная.
 */
function planGreenScale(anchor) {
  /* Доля округлена: 0,2 / 0,2 в двоичной арифметике не всегда ровно 1, и 5,00 недотягивало бы до насыщения */
  return magnitude => ({ strength: Math.min(1, Math.max(0, Math.round((magnitude / anchor) * 1e6) / 1e6)), muted: false });
}

/** План: квантили ограничены расстоянием до насыщенных VOC 4,00 / 4,85. */
function planColourScale(values, anchor) {
  const sorted = values.filter(value => value > 0).sort((a, b) => a - b);
  if (!sorted.length) return () => ({ strength: 0, muted: false });
  const lower = sorted.length < 4 ? 0 : Math.min(quantile(sorted, HEATMAP_CUTOFF_QUANTILE), anchor * 0.5);
  const upperQuantile = sorted.length < 4 ? sorted.at(-1) : quantile(sorted, HEATMAP_CAP_QUANTILE);
  const upper = Math.min(anchor, Math.max(anchor * 0.5, lower + anchor * 0.25, upperQuantile));
  return magnitude => {
    if (magnitude < lower) return { strength: 0, muted: true };
    const ratio = Math.min(1, Math.max(0, (magnitude - lower) / (upper - lower)));
    return { strength: lower === 0 ? ratio : 0.25 + 0.75 * ratio, muted: false };
  };
}

/*
  Anchor — расстояние до насыщения: красная — от нижней границы коридора до 4,00, зелёная — от верхней границы
  до 5,00. Порог 4,85 у зелёной насыщал карту уже при +0,05 над коридором: 4,82, 4,88 и 5,00 выглядели одинаково
*/
const PLAN_FLOOR = 4;
const PLAN_CEILING = 5;
function planAnchor(plans, negative) {
  const distances = plans.flatMap(plan => {
    if (!Number.isFinite(plan?.min) || !Number.isFinite(plan?.max)) return [];
    return [Math.max(0.01, negative ? roundVoc(plan.min) - PLAN_FLOOR : PLAN_CEILING - roundVoc(plan.max))];
  });
  // Один anchor на знак: одинаковое показанное отклонение имеет одинаковый цвет во всех колонках.
  return distances.length ? Math.min(...distances) : 1;
}

/* План ячейки: свой у ячейки квартала (cell.plan, quarterPlan), иначе — коридор колонки */
const cellPlan = (cell, columnPlans, index) => (cell.plan === undefined ? columnPlans[index] : cell.plan);

function highlightValues(heatmap, mode, columnPlans) {
  return heatmap.rows.map(({ cells }) => cells.map((cell, index) => {
    if (isBlankCell(heatmap, cell)) return null;
    if (mode === HIGHLIGHT_PLAN) return planDeviation(cell.voc, cellPlan(cell, columnPlans, index));
    if (mode === HIGHLIGHT_DAMAGE) return roundImpact(cell.damage);
    if (mode === HIGHLIGHT_INFLUENCE) {
      if (cell.influence === null || cell.influence === undefined) return null;
      return Math.abs(cell.influence) < INFLUENCE_NEUTRAL ? 0 : roundImpact(cell.influence);
    }
    if (mode === HIGHLIGHT_SHARE) return roundShare(cell.share * 100);
    if (mode === HIGHLIGHT_FREQUENCY) return cell.complaints ?? null;
    return null;
  }));
}

/** Q75 / Q95 separately per sign; plan bounds saturation; calibration includes hidden rows. */
export function highlightHeatmap(heatmap, mode, columnPlans = [], calibration = heatmap) {
  const measured = highlightValues(heatmap, mode, columnPlans);
  const values = highlightValues(calibration, mode, columnPlans).flat().filter(value => value !== null);
  const positiveIsBad = mode === HIGHLIGHT_SHARE || mode === HIGHLIGHT_FREQUENCY || (mode === HIGHLIGHT_DAMAGE && heatmap.byCategory);
  /* Anchor — по коридорам всех ячеек калибровки: у колонок без своих планов ячеек это и есть коридоры колонок */
  const plans = mode === HIGHLIGHT_PLAN ? calibration.rows.flatMap(({ cells }) => cells.map((cell, index) => cellPlan(cell, columnPlans, index))) : [];
  const negative = mode === HIGHLIGHT_PLAN
    ? planColourScale(values.map(value => -value), planAnchor(plans, true))
    : colourScale(values.map(value => -value));
  const positive = mode === HIGHLIGHT_PLAN
    ? planGreenScale(planAnchor(plans, false))
    : colourScale(values);
  return measured.map(row => row.map(value => {
    if (value === null) return { tone: null, strength: 0, muted: false, value: null };
    if (positiveIsBad) {
      return value > 0 ? { tone: 'bad', ...positive(value), value }
        : { tone: null, strength: 0, muted: false, value };
    }
    if (value < 0) return { tone: 'bad', ...negative(-value), value };
    if (value > 0) return { tone: 'good', ...positive(value), value };
    return { tone: mode === HIGHLIGHT_PLAN || mode === HIGHLIGHT_INFLUENCE ? 'neutral' : null, strength: 0, muted: false, value };
  }));
}
