import { buildTimeSeries, sparklineScale } from './timeseries.js';
import { annotationValues } from './annotations.js';

const EMPTY_LABEL = 'Без разметки';

export function validateVerbatim(verbatim) {
  if (!verbatim || typeof verbatim !== 'object' || Array.isArray(verbatim)) {
    throw new Error('verbatim: ожидался объект');
  }
  if (!verbatim.items || typeof verbatim.items !== 'object' || Array.isArray(verbatim.items)) {
    throw new Error('verbatim.items: ожидался объект по voc_ccode');
  }
  return verbatim.items;
}

function commentFor(items, row) {
  const value = items[row.voc_ccode]?.client_comment;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function groupByProblem(rows) {
  const groups = new Map();
  for (const row of rows) {
    for (const problem of annotationValues(row, 'problem')) {
      const group = groups.get(problem) ?? [];
      group.push(row);
      groups.set(problem, group);
    }
  }
  return groups;
}

function dominantCategory(rows, problem) {
  const counts = new Map();
  for (const row of rows) {
    const domains = annotationValues(row, 'domain', problem);
    const categories = domains.length ? domains : annotationValues(row, 'problem_type', problem);
    for (const key of categories.length ? categories : [EMPTY_LABEL]) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], 'ru'))[0]?.[0] ?? EMPTY_LABEL;
}

function representativeQuote(rows, items, mode) {
  return rows
    .map((row) => ({ id: row.voc_ccode, date: row.appeal_date, rating: row.mark, comment: commentFor(items, row) }))
    .filter(({ comment }) => comment)
    .sort((left, right) => mode === 'emerging'
      ? right.date.localeCompare(left.date)
        || left.rating - right.rating
        || left.comment.length - right.comment.length
        || left.id.localeCompare(right.id)
      : left.rating - right.rating || left.comment.length - right.comment.length || left.id.localeCompare(right.id))[0]?.comment ?? null;
}

const nextDay = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

/** Начинается ли с этой даты целый интервал шкалы: неделя — с понедельника, месяц — с 1-го, квартал — с 1-го месяца квартала. */
function opensBucket(iso, scale) {
  const date = new Date(`${iso}T00:00:00Z`);
  if (scale === 'week') return date.getUTCDay() === 1;
  if (scale === 'month') return date.getUTCDate() === 1;
  return date.getUTCDate() === 1 && date.getUTCMonth() % 3 === 0;
}

const isWhole = ({ from, to }, scale) => opensBucket(from, scale) && opensBucket(nextDay(to), scale);

/**
 * Тренд жалоб — по месяцам (R-21). Меньше двух целых месяцев дали бы одну-две обрезанные точки —
 * тогда по неделям; длинный период — шагом D-52, чтобы линия не стала «пилой».
 */
export function problemTrendScale(period) {
  const wholeMonths = buildTimeSeries([], period, 'month').filter((bucket) => isWhole(bucket, 'month')).length;
  if (wholeMonths < 2) return 'week';
  const scale = sparklineScale(period);
  return scale === 'day' || scale === 'week' ? 'month' : scale;
}

/* Обрезанный краем периода интервал помечен: в жалобах он всегда выглядит провалом */
function trendFor(groupRows, period) {
  const scale = problemTrendScale(period);
  const trend = buildTimeSeries(groupRows, period, scale)
    .map(({ from, to, count }) => ({ from, to, count, partial: !isWhole({ from, to }, scale) }));
  return { trendScale: scale, trend };
}

function cardOrder(mode) {
  if (mode === 'frequent') {
    return (left, right) => right.currentShare - left.currentShare || left.key.localeCompare(right.key, 'ru');
  }
  if (mode === 'emerging') {
    return (left, right) => right.lastSeen.localeCompare(left.lastSeen)
      || right.currentShare - left.currentShare
      || left.key.localeCompare(right.key, 'ru');
  }
  throw new Error(`Неизвестный вид прямой речи: ${mode}`);
}

export function buildProblemCards(previous, current, period, verbatim, mode = 'frequent', limit = 5) {
  const items = validateVerbatim(verbatim);
  if (!current.length) return [];

  const previousGroups = groupByProblem(previous);
  const currentGroups = groupByProblem(current);

  const cards = [...currentGroups.entries()].map(([key, rows]) => {
    const previousCount = previousGroups.get(key)?.length ?? 0;
    const currentShare = (rows.length / current.length) * 100;
    /* Без прошлого периода изменения доли нет — не «выросла с нуля» */
    const previousShare = previous.length ? (previousCount / previous.length) * 100 : null;
    return {
      key,
      category: dominantCategory(rows, key),
      count: rows.length,
      currentShare,
      previousShare,
      shareDelta: previousShare === null ? null : currentShare - previousShare,
      lastSeen: rows.reduce((latest, row) => row.appeal_date > latest ? row.appeal_date : latest, ''),
      quote: representativeQuote(rows, items, mode),
      ...trendFor(rows, period),
    };
  }).filter(({ quote }) => quote);

  return cards.sort(cardOrder(mode)).slice(0, limit);
}

const textOf = (value) => typeof value === 'string' && value.trim() ? value.trim() : null;

const OS_NAMES = { and: 'Android', ios: 'iOS' };

/* КП выводится из триггеров через справочник канала, как фильтр шапки (data-model §3.2) */
function cpsOf(row, reference) {
  const mapping = reference?.operations?.[row.channel] ?? {};
  return [...new Set((row.operations ?? []).map((trigger) => mapping[trigger]?.kp).filter(Boolean))];
}

/* Строка детализации — оценка с комментарием клиента или экспертизой ОСЛК (D-05) */
export function buildVerbatimRows(rows, verbatim, reference = null) {
  const items = validateVerbatim(verbatim);
  return rows
    .map((row) => {
      const item = items[row.voc_ccode];
      const comment = textOf(item?.client_comment);
      const expertise = textOf(item?.oslk_expertise_name);
      if (!comment && !expertise) return null;
      const os = textOf(item.device_os);
      const domains = annotationValues(row, 'domain');
      return {
        vocCcode: row.voc_ccode,
        date: row.appeal_date,
        segment: row.segment || null,
        triggers: row.operations ?? [],
        cps: cpsOf(row, reference),
        domain: domains.join(' · ') || null,
        ...(domains.length > 1 ? { domains } : {}),
        role: row.role || null,
        categoryGroup: textOf(item.category_group),
        category: textOf(item.category),
        os: os && (OS_NAMES[os] ?? os),
        appVersion: textOf(item.app_version),
        rating: row.mark,
        comment,
        expertise,
      };
    })
    .filter(Boolean)
    .sort((left, right) => right.date.localeCompare(left.date) || left.vocCcode.localeCompare(right.vocCcode));
}

/* Столбцы с фильтром по значению: у триггера и КП значений в строке может быть несколько */
export const VERBATIM_FILTERS = [
  { key: 'segment', values: (row) => [row.segment] },
  { key: 'triggers', values: (row) => row.triggers },
  { key: 'cps', values: (row) => row.cps },
  { key: 'domain', values: (row) => row.domains ?? [row.domain] },
  { key: 'role', values: (row) => [row.role] },
  { key: 'categoryGroup', values: (row) => [row.categoryGroup] },
  { key: 'category', values: (row) => [row.category] },
  { key: 'os', values: (row) => [row.os] },
  { key: 'appVersion', values: (row) => [row.appVersion] },
  { key: 'rating', values: (row) => [String(row.rating)] },
];

const byKey = new Map(VERBATIM_FILTERS.map((filter) => [filter.key, filter]));

/* Значения фильтра — из всей выборки: иначе выбор в одном столбце сужал бы список в другом до тупика */
export function verbatimFilterOptions(rows, key) {
  const values = new Set();
  for (const row of rows) for (const value of byKey.get(key).values(row)) if (value) values.add(value);
  return [...values].sort((left, right) => left.localeCompare(right, 'ru', { numeric: true }));
}

/* Внутри колонки выбранные значения складываются через «или», колонки между собой — через «и» */
export function filterVerbatimRows(rows, selected) {
  const active = Object.entries(selected).filter(([, values]) => values?.length);
  if (!active.length) return rows;
  return rows.filter((row) => active.every(([key, values]) => byKey.get(key).values(row).some((value) => values.includes(value))));
}

/* Сегмент виден кодом, а полная подпись — в подсказке (D-53): искать можно и по ней */
export function searchVerbatimRows(rows, query, label = (dimension, code) => code) {
  const needle = String(query ?? '').trim().toLocaleLowerCase('ru');
  if (!needle) return rows;
  return rows.filter((row) => [...Object.values(row).flat(), label('segment', row.segment)]
    .some((value) => String(value ?? '').toLocaleLowerCase('ru').includes(needle)));
}
