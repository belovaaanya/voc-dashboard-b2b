/*
  Сравнение клиентов раскатки и остальных (docs/blocks-rollout.md). Группы — по пину оценки: он есть в списке — «в раскатке»,
  другой — «вне раскатки», пина нет — ни туда, ни туда: отнести такую оценку к остальным значило бы угадать
*/

import { complaintProblemsOf } from './analytical-causes.js';
import { dayCount } from './dates.js';
import { distributionForDisplay } from './distribution.js';
import { DIMENSIONS } from './dimensions.js';
import { deltaOf, summarize, voc } from './metrics.js';
import { pinKey } from './pin-list.js';
import { roundShare, roundVoc } from './round.js';
import { benjaminiHochberg, normalTail } from './significance.js';
import { buildTimeSeries } from './timeseries.js';

export const PIN_KINDS = ['U-pin', 'X-pin'];
/** Меньше клиентов в группе — разницу не оцениваем: нормальное приближение на такой выборке не держится. */
export const MINIMUM_CLIENTS = 30;
export const ALPHA = 0.05;

export function validatePins(data) {
  if (!data?.items || typeof data.items !== 'object') throw new Error('pins: ожидался объект items (data-model §7)');
  return data;
}

/* Разница — между показанными числами: рядом с «4,90» и «4,90» не может стоять «+0,01» */
const vocGap = (left, right) => deltaOf(roundVoc(left), roundVoc(right));
const shareGap = (left, right) => deltaOf(roundShare(left), roundShare(right));

const indexes = new WeakMap();
/* Ключи сверки считаются один раз на файл пинов: список и период меняются чаще данных */
function indexOf(data) {
  if (!indexes.has(data)) {
    const byCode = new Map();
    const known = PIN_KINDS.map(() => new Set());
    for (const [code, pair] of Object.entries(data.items)) {
      const keys = PIN_KINDS.map((_, kind) => pinKey(pair[kind]));
      byCode.set(code, keys);
      keys.forEach((key, kind) => { if (key !== null) known[kind].add(key); });
    }
    indexes.set(data, { byCode, known });
  }
  return indexes.get(data);
}

/** Чем сверять список: U-pin и X-pin — разные номера, берётся тот, с которым совпало больше пинов списка. */
export function matchPins(pins, data) {
  const { known } = indexOf(data);
  const matched = known.map((set) => pins.filter((pin) => set.has(pin)).length);
  const kind = matched[1] > matched[0] ? 1 : 0;
  return { kind, matched: matched[kind], total: pins.length };
}

/** Оценки среза по группам; у каждой — число клиентов по тому же пину. */
export function splitByPins(rows, pins, data, kind) {
  const { byCode } = indexOf(data);
  const listed = new Set(pins);
  const groups = { inside: { rows: [], keys: [] }, outside: { rows: [], keys: [] } };
  let unknown = 0;
  for (const row of rows) {
    const key = byCode.get(row.voc_ccode)?.[kind] ?? null;
    if (key === null) {
      unknown += 1;
      continue;
    }
    const group = listed.has(key) ? groups.inside : groups.outside;
    group.rows.push(row);
    group.keys.push(key);
  }
  return { ...groups, unknown };
}

/*
  Разброс оценок — общий для обеих групп, как если бы они не отличались: в маленькой группе одни пятёрки, свой разброс у неё
  ноль, и любая разница выглядела бы неслучайной. `repeat` — насколько похожи оценки одного клиента: повторы не новые клиенты
*/
function pooledSpread(groups) {
  const marks = groups.flatMap(({ rows }) => rows.map(({ mark }) => mark));
  const mean = marks.reduce((sum, mark) => sum + mark, 0) / marks.length;
  const clients = groups.map(({ rows, keys }) => {
    const sums = new Map();
    rows.forEach(({ mark }, index) => {
      const client = sums.get(keys[index]) ?? { size: 0, sum: 0 };
      client.size += 1;
      client.sum += mark - mean;
      sums.set(keys[index], client);
    });
    return [...sums.values()];
  });
  const squares = marks.reduce((sum, mark) => sum + (mark - mean) ** 2, 0);
  const variance = squares / (marks.length - 1);
  const pairs = clients.flat().reduce((sum, { size }) => sum + size * (size - 1), 0);
  const together = clients.flat().reduce((sum, client) => sum + client.sum ** 2, 0) - squares;
  const repeat = pairs && variance ? Math.min(1, Math.max(0, together / (variance * pairs))) : 0;
  return clients.reduce((sum, list) => {
    const size = list.reduce((total, client) => total + client.size, 0);
    const sizeSquares = list.reduce((total, client) => total + client.size ** 2, 0);
    return sum + (variance / size) * (1 + repeat * (sizeSquares / size - 1));
  }, 0);
}

/* p-value разницы средних; `null` — в одной из групп мало клиентов */
function differenceP(inside, outside) {
  if ([inside, outside].some(({ keys }) => new Set(keys).size < MINIMUM_CLIENTS)) return null;
  const error = Math.sqrt(pooledSpread([inside, outside]));
  return error === 0 ? 1 : 2 * normalTail(Math.abs(voc(inside.rows) - voc(outside.rows)) / error);
}

/** `few` — мало клиентов, `same` — разницу не отличить от случайной, `differs` — вряд ли случайна. */
export function vocVerdict(inside, outside) {
  const p = differenceP(inside, outside);
  if (p === null) return 'few';
  return p < ALPHA ? 'differs' : 'same';
}

/* Строк много, и каждая двадцатая отличалась бы случайно: порог — с поправкой на число проверенных */
function withVerdicts(items) {
  const threshold = benjaminiHochberg(items.map(({ p }) => p).filter((p) => p !== null), ALPHA);
  return items.map(({ p, ...item }) => ({ ...item, differs: p !== null && p <= threshold }));
}

const statsOf = ({ rows, keys }) => ({ ...summarize(rows), clients: new Set(keys).size });

/** Итог сравнения: показатели групп, разница «в раскатке − вне» и её надёжность. */
export function compareGroups(split) {
  const inside = statsOf(split.inside);
  const outside = statsOf(split.outside);
  return {
    inside,
    outside,
    unknown: split.unknown,
    delta: { voc: vocGap(inside.voc, outside.voc), shareLow: shareGap(inside.shareLow, outside.shareLow) },
    verdict: vocVerdict(split.inside, split.outside),
  };
}

/** Шаг таблицы динамики: до двух недель — дни, до четырёх месяцев — недели, дальше — месяцы. */
export function rolloutScale(period) {
  const days = dayCount(period);
  if (days <= 14) return 'day';
  return days <= 124 ? 'week' : 'month';
}

export function rolloutSeries(split, period) {
  const scale = rolloutScale(period);
  const outside = buildTimeSeries(split.outside.rows, period, scale);
  return {
    scale,
    points: buildTimeSeries(split.inside.rows, period, scale).map((inside, index) => ({
      from: inside.from, to: inside.to, inside, outside: outside[index], delta: vocGap(inside.voc, outside[index].voc),
    })),
  };
}

/* Оценки группы по значениям разреза вместе с клиентами: клиенты нужны проверке разницы */
function groupValues({ rows, keys }, valuesOf) {
  const found = new Map();
  rows.forEach((row, index) => {
    for (const value of new Set(valuesOf(row))) {
      if (!found.has(value)) found.set(value, { rows: [], keys: [] });
      found.get(value).rows.push(row);
      found.get(value).keys.push(keys[index]);
    }
  });
  return found;
}

const byCount = (left, right) => right.inside.count - left.inside.count || right.outside.count - left.outside.count || left.name.localeCompare(right.name, 'ru');
const EMPTY_GROUP = { rows: [], keys: [] };

/* Проверять разницу по единичным жалобам нечего */
const MINIMUM_COMPLAINTS = 10;

/** Проблемы: жалобы группы и их доля от всех оценок группы — группы разного размера, числа жалоб не сравнить. */
export function compareProblems(split, reference) {
  const groups = [split.inside, split.outside];
  const problems = groups.map(({ rows }) => rows.map((row) => complaintProblemsOf(row, reference)));
  const counts = problems.map((list) => {
    const found = new Map();
    for (const names of list) for (const name of names) found.set(name, (found.get(name) ?? 0) + 1);
    return found;
  });
  const names = [...new Set(counts.flatMap((map) => [...map.keys()]))];
  return withVerdicts(names.map((name) => {
    const [inside, outside] = groups.map(({ rows }, index) => {
      const count = counts[index].get(name) ?? 0;
      return { count, value: rows.length ? (count * 100) / rows.length : null };
    });
    /* Та же проверка средних: жалоба — единица, нет жалобы — ноль */
    const p = inside.count + outside.count < MINIMUM_COMPLAINTS ? null
      : differenceP(...groups.map(({ keys }, index) => ({ keys, rows: problems[index].map((list) => ({ mark: list.has(name) ? 1 : 0 })) })));
    return { name, inside, outside, delta: shareGap(inside.value, outside.value), p };
  })).sort(byCount);
}

/** VOC по продуктам или триггерам (`product`, `trigger`) — только те, по которым оценивали клиенты раскатки. */
export function compareVoc(split, reference, key) {
  const dimension = DIMENSIONS.find((item) => item.key === key);
  const [inside, outside] = [split.inside, split.outside].map((group) => groupValues(group, (row) => dimension.values(row, reference)));
  return withVerdicts([...inside].map(([name, group]) => {
    const others = outside.get(name) ?? EMPTY_GROUP;
    const values = [voc(group.rows), voc(others.rows)];
    return {
      name,
      inside: { count: group.rows.length, value: values[0] },
      outside: { count: others.rows.length, value: values[1] },
      delta: vocGap(...values),
      p: differenceP(group, others),
    };
  })).sort(byCount);
}

/* Поле по краям шкалы: крайняя точка не садится на край дорожки */
const SCALE_PAD = 0.08;

/** Общая шкала «гантелей»: `{ min, max, at(value) }`, `at` — место точки в процентах ширины. */
export function gapScale(rows, limits) {
  const values = rows.flatMap(({ inside, outside }) => [inside.value, outside.value]).filter((value) => value !== null);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = (high - low || 1) * SCALE_PAD;
  const min = Math.max(limits.min, low - pad);
  const max = Math.min(limits.max, high + pad);
  return { min, max, at: (value) => ((value - min) * 100) / (max - min || 1) };
}

/** Доли оценок 5…1 обеих групп. */
export function compareMarks(split) {
  const [inside, outside] = [split.inside, split.outside].map(({ rows }) => distributionForDisplay(rows));
  return inside.map((item, index) => ({ score: item.mark, inside: item, outside: outside[index] })).reverse();
}
