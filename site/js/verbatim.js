import { buildTimeSeries, sparklineScale } from './timeseries.js';
import { annotationValues } from './annotations.js';
import { complaintAnnotations, complaintValues, categoryValues } from './analytical-causes.js';
import { osName } from './dimensions.js';
import { createLabels } from './labels.js';

export function validateVerbatim(verbatim) {
  if (!verbatim || typeof verbatim !== 'object' || Array.isArray(verbatim)) {
    throw new Error('verbatim: ожидался объект');
  }
  if (!verbatim.items || typeof verbatim.items !== 'object' || Array.isArray(verbatim.items)) {
    throw new Error('verbatim.items: ожидался объект по voc_ccode');
  }
  return verbatim.items;
}

const textOf = (value) => typeof value === 'string' && value.trim() ? value.trim() : null;

const commentFor = (items, row) => textOf(items[row.voc_ccode]?.client_comment);

/**
 * Разрезы «Топ проблем» (R-49): значения разреза у одной оценки. Метки D-58 дают оценку
 * каждому своему значению ровно один раз; оценка без категории негатива в разрез ДКО не входит.
 */
/* ФО стоит и на похвале без проблемы: в «Топ проблем» — только ФО меток с проблемой */
const complaintDomains = (row, reference) => [...new Set(complaintAnnotations(row, reference)
  .filter((annotation) => textOf(annotation.problem))
  .map((annotation) => textOf(annotation.domain))
  .filter(Boolean))];

export const PROBLEM_CUTS = {
  problem: (row, reference) => complaintValues(row, 'problem', reference),
  domain: complaintDomains,
  category: categoryValues,
};

/* J-27: скрываем служебные категории только в соответствующем разрезе топа. */
const emptyTopLabels = { problem: 'проблема не определена', category: 'нет категории' };
const normalizedTopLabel = value => String(value ?? '').trim().replace(/\s+/gu, ' ').replace(/[‐‑‒–—−]/gu, '-').toLocaleLowerCase('ru');
const hiddenTopLabels = new Set(['dlp-блок']);

function groupByCut(rows, valuesOf) {
  const groups = new Map();
  for (const row of rows) {
    for (const value of valuesOf(row)) {
      const group = groups.get(value) ?? [];
      group.push(row);
      groups.set(value, group);
    }
  }
  return groups;
}

function quoteOptions(rows, items, mode) {
  const seen = new Set();
  return rows
    .map((row) => ({ id: row.voc_ccode, date: row.appeal_date, rating: row.mark, segment: row.segment || null, comment: commentFor(items, row) }))
    .filter(({ comment }) => comment)
    .sort((left, right) => mode === 'emerging'
      ? right.date.localeCompare(left.date)
        || left.rating - right.rating
        || left.comment.length - right.comment.length
        || left.id.localeCompare(right.id)
      : left.rating - right.rating || left.comment.length - right.comment.length || left.id.localeCompare(right.id))
    .filter(({ comment }) => {
      if (seen.has(comment)) return false;
      seen.add(comment);
      return true;
    })
    .map(({ comment, segment, date, rating }) => ({ quote: comment, quoteSegment: segment, quoteDate: date, quoteRating: rating }));
}

/** Случайная другая цитата того же значения разреза; одинаковые тексты не считаются сменой. */
export function nextProblemQuote(card, currentQuote, random = Math.random) {
  const alternatives = card.quoteOptions.filter(({ quote }) => quote !== currentQuote);
  return alternatives.length ? alternatives[Math.floor(random() * alternatives.length)]
    : { quote: card.quote, quoteSegment: card.quoteSegment, quoteDate: card.quoteDate, quoteRating: card.quoteRating };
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

/** Карточки выбранного разреза: доля — от всех оценок среза, у любого разреза (R-49). */
export function buildProblemCards(previous, current, period, verbatim, mode = 'frequent', { cut = 'problem', limit = 5, reference = null } = {}) {
  const items = validateVerbatim(verbatim);
  const cutValues = PROBLEM_CUTS[cut];
  if (!cutValues) throw new Error(`Неизвестный разрез топа проблем: ${cut}`);
  const label = createLabels(reference);
  const omitted = emptyTopLabels[cut];
  const valuesOf = (row) => cutValues(row, reference).filter(value =>
    [value, label(cut, value)].every(text => {
      const normalized = normalizedTopLabel(text);
      return !hiddenTopLabels.has(normalized) && (!omitted || normalized !== omitted);
    }));
  if (!current.length) return [];

  const previousGroups = groupByCut(previous, valuesOf);
  const currentGroups = groupByCut(current, valuesOf);

  const cards = [...currentGroups.entries()].map(([key, rows]) => {
    const previousCount = previousGroups.get(key)?.length ?? 0;
    const currentShare = (rows.length / current.length) * 100;
    /* Без прошлого периода изменения доли нет — не «выросла с нуля» */
    const previousShare = previous.length ? (previousCount / previous.length) * 100 : null;
    const options = quoteOptions(rows, items, mode);
    const quote = options[0];
    return {
      key,
      count: rows.length,
      /* J-51: частотность прошлого периода рядом с текущей; без прошлого периода — null */
      previousCount: previous.length ? previousCount : null,
      currentShare,
      previousShare,
      shareDelta: previousShare === null ? null : currentShare - previousShare,
      lastSeen: rows.reduce((latest, row) => row.appeal_date > latest ? row.appeal_date : latest, ''),
      quote: quote?.quote ?? null,
      quoteSegment: quote?.quoteSegment ?? null,
      quoteDate: quote?.quoteDate ?? null,
      quoteRating: quote?.quoteRating ?? null,
      quoteOptions: options,
      ...trendFor(rows, period),
    };
  }).filter(({ quote }) => quote);

  return cards.sort(cardOrder(mode)).slice(0, limit);
}

/* Дирекция и продукт выводятся из триггеров через справочник канала (data-model §3.2). */
function operationValues(row, reference, field) {
  const mapping = reference?.operations?.[row.channel] ?? {};
  return [...new Set((row.operations ?? []).map((trigger) => mapping[trigger]?.[field]).filter(Boolean))];
}

/* J-21: escape-переносы и пункты списка восстанавливаются только в экспертизе. */
export function normalizeExpertise(value) {
  const text = textOf(value);
  if (!text) return null;
  return text
    .replace(/\\r\\n|\\n|\\r/g, '\n')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]*(?<![\d.])([1-4]\.)(?=\s|[^\d\s])/g, (match, marker, offset, source) =>
      offset === 0 || source[offset - 1] === '\n' ? marker : `\n${marker}`)
    .trim() || null;
}

/* Строка детализации на оценку не зависит от среза: одна на оценку, тексты и справочник */
const detailByRow = new WeakMap();

/* Строка детализации — оценка с комментарием клиента или экспертизой УИУКО (D-05, J-21). */
export function buildVerbatimRows(rows, verbatim, reference = null) {
  const items = validateVerbatim(verbatim);
  return rows
    .map((row) => {
      const saved = detailByRow.get(row);
      if (saved?.items === items && saved.reference === reference) return saved.detail;
      const detail = detailRow(row, items, reference);
      detailByRow.set(row, { items, reference, detail });
      return detail;
    })
    .filter(Boolean)
    .sort((left, right) => right.date.localeCompare(left.date) || left.vocCcode.localeCompare(right.vocCcode));
}

function detailRow(row, items, reference) {
  const item = items[row.voc_ccode];
  const comment = textOf(item?.client_comment);
  const expertise = normalizeExpertise(item?.oslk_expertise_name);
  if (!comment && !expertise) return null;
  const domains = annotationValues(row, 'domain');
  const problemTypes = annotationValues(row, 'problem_type');
  const problems = annotationValues(row, 'problem');
  return {
    vocCcode: row.voc_ccode,
    channel: row.channel,
    date: row.appeal_date,
    segment: row.segment || null,
    triggers: row.operations ?? [],
    cps: operationValues(row, reference, 'kp'),
    products: operationValues(row, reference, 'product'),
    domain: domains.join(' · ') || null,
    ...(domains.length > 1 ? { domains } : {}),
    problemTypes,
    problemType: problemTypes.join(' · ') || null,
    problems,
    problem: problems.join(' · ') || null,
    role: row.role || null,
    categoryGroup: textOf(item.category_group),
    category: textOf(item.category),
    os: osName(item.device_os),
    appVersion: textOf(item.app_version),
    rating: row.mark,
    comment,
    expertise,
  };
}

/* Столбцы с фильтром по значению: у триггера и КП значений в строке может быть несколько */
export const VERBATIM_FILTERS = [
  { key: 'segment', values: (row) => [row.segment] },
  { key: 'triggers', values: (row) => row.triggers },
  { key: 'cps', values: (row) => row.cps },
  { key: 'products', values: (row) => row.products ?? [] },
  { key: 'domain', values: (row) => row.domains ?? [row.domain] },
  { key: 'problemType', values: (row) => row.problemTypes ?? [row.problemType] },
  { key: 'problem', values: (row) => row.problems ?? [row.problem] },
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
