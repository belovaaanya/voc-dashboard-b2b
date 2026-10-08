import { buildTimeSeries, sparklineScale } from './timeseries.js';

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
    if (!row.problem) continue;
    const group = groups.get(row.problem) ?? [];
    group.push(row);
    groups.set(row.problem, group);
  }
  return groups;
}

function dominantCategory(rows) {
  const counts = new Map();
  for (const row of rows) {
    const key = row.domain || row.problem_type || EMPTY_LABEL;
    counts.set(key, (counts.get(key) ?? 0) + 1);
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
      category: dominantCategory(rows),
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

export function buildVerbatimRows(rows, verbatim) {
  const items = validateVerbatim(verbatim);
  return rows
    .map((row) => {
      const comment = commentFor(items, row);
      if (!comment) return null;
      return {
        vocCcode: row.voc_ccode,
        date: row.appeal_date,
        channel: row.channel,
        segment: row.segment || '—',
        trigger: row.operations?.length ? row.operations.join(' · ') : '—',
        category: row.problem || row.problem_type || row.domain || EMPTY_LABEL,
        rating: row.mark,
        comment,
      };
    })
    .filter(Boolean)
    .sort((left, right) => right.date.localeCompare(left.date) || left.vocCcode.localeCompare(right.vocCcode));
}

/* Канал и сегмент видны кодом, а полная подпись — в подсказке (D-53): искать можно и по ней */
export function searchVerbatimRows(rows, query, label = (dimension, code) => code) {
  const needle = String(query ?? '').trim().toLocaleLowerCase('ru');
  if (!needle) return rows;
  return rows.filter((row) => [...Object.values(row), label('channel', row.channel), label('segment', row.segment)]
    .some((value) => String(value ?? '').toLocaleLowerCase('ru').includes(needle)));
}
