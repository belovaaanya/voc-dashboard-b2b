/**
 * «Сдвиг за квартал»: где элемент разреза относительно остального канала и куда его сдвинуло за квартал.
 * Почему квартал, медиана, две недели подтверждения и база версий — `docs/blocks-trigger-drift.md`.
 */

import { VERSION_CHANNEL, VERSION_CUT, numberedVersionKey, offersVersions, splitVersionKey } from './antidrivers.js';
import { compareVersions, versionParts } from './calendar.js';
import { earliestDate, shiftDay } from './dates.js';
import { ROLE_ORDER, roleRule } from './digest.js';
import { DIMENSIONS } from './dimensions.js';
import { wholeWeeks } from './long-decline.js';

export const TRIGGER_CUT = 'trigger';
export const PRODUCT_CUT = 'product';
export const ROLE_CUT = 'role';
export const VERSION_DRIFT_CUT = VERSION_CUT.key;
/** Разрезы портрета в порядке переключателя: версии — последним, как у антидрайверов. */
export const DRIFT_CUTS = [TRIGGER_CUT, PRODUCT_CUT, ROLE_CUT, VERSION_DRIFT_CUT];

/** Версии — только у своего канала и в сборке с номером версии: условие то же, что у разреза антидрайверов. */
export function driftCuts(rows, channel) {
  return DRIFT_CUTS.filter((cut) => cut !== VERSION_DRIFT_CUT || offersVersions(rows, channel));
}

const productOf = DIMENSIONS.find(({ key }) => key === PRODUCT_CUT).values;

/* Элементы оценки в разрезе: продукт — по справочнику операций, роль — по правилам «VOC ролей», версия — с номером и ОС */
function keysOf(cut, { reference, channel }) {
  if (cut === PRODUCT_CUT) return (row) => productOf(row, reference);
  if (cut === ROLE_CUT) {
    const rules = ROLE_ORDER.map((role) => [role, roleRule(channel, role)]);
    return (row) => rules.filter(([, { match }]) => match(row)).map(([role]) => role);
  }
  if (cut === VERSION_DRIFT_CUT) {
    if (channel !== VERSION_CHANNEL) return () => [];
    return (row) => {
      const key = numberedVersionKey(row);
      return key && versionParts(splitVersionKey(key).version) ? [key] : [];
    };
  }
  return (row) => row.operations ?? [];
}

/* Младшие версии той же ОС — от ближайшей: база сдвига версии, у которой своего прошлого квартала обычно нет */
function olderVersions(codes) {
  const parsed = codes.map((code) => {
    const { os, version } = splitVersionKey(code);
    return { code, os, parts: versionParts(version) };
  });
  return new Map(parsed.map(({ code, os, parts }) => [code, parsed
    .filter((other) => other.os === os && compareVersions(other.parts, parts) < 0)
    .sort((left, right) => compareVersions(right.parts, left.parts))
    .map((other) => other.code)]));
}

/** Квартал в неделях: окно «сейчас» и такое же перед ним. */
export const DRIFT_WEEKS = 13;
/** Порог как у недели затяжного снижения: у элемента, его базы и у остального канала — от стольких оценок на неделю окна в среднем, в обоих кварталах. */
export const DRIFT_MIN_WEEK_RATINGS = 30;
/** Сдвиг меньше стольких стандартных ошибок — обычный разброс. */
export const DRIFT_Z = 2;
/** След точки — где элемент был последние столько недель. */
export const DRIFT_TAIL_WEEKS = DRIFT_WEEKS;

export const DOWN = 'down';
export const UP = 'up';
export const FLAT = 'flat';
export const FEW = 'few';

export const LOW_DOWN = 'low-down';
export const HIGH_DOWN = 'high-down';
export const LOW_UP = 'low-up';
export const HIGH_UP = 'high-up';
/** Порядок групп в списке: сначала то, что требует внимания. */
export const GROUPS = [LOW_DOWN, HIGH_DOWN, LOW_UP, HIGH_UP];

/** Группа подтверждённого сдвига: ниже или выше остального канала и куда сдвинулся. */
export const groupOf = (point) => `${point.x < 0 ? 'low' : 'high'}-${point.verdict}`;

/** Сколько недель истории нужно для первой подтверждённой точки: два окна и неделя подтверждения. */
export const DRIFT_HISTORY_WEEKS = 2 * DRIFT_WEEKS + 1;

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Накопленные суммы по неделям: n, сумма и сумма квадратов оценок — окно любой длины за O(1). */
function prefixed(weeks) {
  const out = [[0, 0, 0]];
  for (const [n, s, q] of weeks) {
    const last = out.at(-1);
    out.push([last[0] + n, last[1] + s, last[2] + q]);
  }
  return out;
}
const windowOf = (prefix, from, to) => prefix[to + 1].map((value, index) => value - prefix[from][index]);

function stats([n, s, q]) {
  if (n <= 0) return null;
  const voc = s / n;
  return { n, voc, variance: n > 1 ? Math.max(0, (q - n * voc * voc) / (n - 1)) : 0 };
}

/** Недельные суммы канала и каждого элемента; оценка с несколькими элементами входит в каждый один раз. */
function weeklySums(rows, weeks, keys) {
  const index = new Map();
  weeks.forEach(({ from, to }, position) => {
    for (let day = from; day <= to; day = shiftDay(day, 1)) index.set(day, position);
  });
  const empty = () => weeks.map(() => [0, 0, 0]);
  const total = empty();
  const elements = new Map();
  for (const row of rows) {
    const position = index.get(row.appeal_date);
    if (position === undefined) continue;
    const mark = row.mark;
    const add = (series) => { series[position][0] += 1; series[position][1] += mark; series[position][2] += mark * mark; };
    add(total);
    for (const code of new Set(keys(row))) {
      if (!elements.has(code)) elements.set(code, empty());
      add(elements.get(code));
    }
  }
  return { total, elements };
}


const MINIMUM = DRIFT_MIN_WEEK_RATINGS * DRIFT_WEEKS;

/*
  База сдвига на неделе `end`: у триггера, продукта и роли — свой прошлый квартал. У версии — ближайшая младшая версия
  той же ОС, у которой хватает оценок за оба квартала: версия живёт недели, своего прошлого квартала у неё обычно нет
*/
function baseline(code, own, end, series, older) {
  const start = end - 2 * DRIFT_WEEKS + 1;
  if (!older) return { before: stats(windowOf(own, start, end - DRIFT_WEEKS)), against: null };
  for (const other of older.get(code) ?? []) {
    const before = stats(windowOf(series.get(other), start, end));
    if (before && before.n >= MINIMUM) return { before, against: other };
  }
  return { before: null, against: null };
}

/** Точка элемента на неделе `end`: отрыв от остального канала за квартал и изменение VOC к базе. */
function rawPoint(total, code, end, series, older) {
  const start = end - 2 * DRIFT_WEEKS + 1;
  if (start < 0) return null;
  const own = series.get(code);
  const nowSum = windowOf(own, end - DRIFT_WEEKS + 1, end);
  const now = stats(nowSum);
  if (!now) return null;
  /* Элемент без базы или без остального канала — на портрете как «мало оценок», а не пропадает */
  const { before, against } = baseline(code, own, end, series, older);
  const rest = stats(windowOf(total, end - DRIFT_WEEKS + 1, end).map((value, index) => value - nowSum[index]));
  return {
    against,
    week: end,
    x: rest ? now.voc - rest.voc : 0,
    change: before ? now.voc - before.voc : 0,
    se: before ? Math.sqrt(now.variance / now.n + before.variance / before.n) : 0,
    count: now.n,
    voc: now.voc,
    /* Оценок у триггера хватает, а сравнить не с чем: остального канала почти нет */
    alone: now.n >= MINIMUM && (rest?.n ?? 0) < MINIMUM,
    enough: now.n >= MINIMUM && (before?.n ?? 0) >= MINIMUM && (rest?.n ?? 0) >= MINIMUM,
  };
}

/** Медиана — от стольких элементов: медиана двух — их середина, и один из двух всегда выглядел бы растущим. */
export const DRIFT_MEDIAN_MIN = 3;
export const COMMON_MEDIAN = 'median';
export const COMMON_CHANNEL = 'channel';
export const COMMON_NONE = 'none';

/*
  Общий сдвиг недели: медиана изменений, если элементов с оценками хватает; иначе — изменение VOC всего канала
  к прошлому кварталу. У версий база — соседняя версия, а не прошлый квартал: при меньше трёх версиях не вычитается
*/
function commonShift(usable, total, end, older) {
  if (usable.length >= DRIFT_MEDIAN_MIN) return { common: median(usable), basis: COMMON_MEDIAN };
  if (!usable.length) return { common: null, basis: null };
  if (older) return { common: 0, basis: COMMON_NONE };
  const now = stats(windowOf(total, end - DRIFT_WEEKS + 1, end));
  const before = stats(windowOf(total, end - 2 * DRIFT_WEEKS + 1, end - DRIFT_WEEKS));
  return { common: now && before ? now.voc - before.voc : 0, basis: COMMON_CHANNEL };
}

/** Все элементы на неделе: изменение каждого минус общий сдвиг — провал у всех сразу ничего не отмечает. */
function weekPoints(total, series, older, end) {
  const raw = [...series.keys()].map((code) => [code, rawPoint(total, code, end, series, older)]).filter(([, point]) => point);
  const usable = raw.filter(([, point]) => point.enough).map(([, point]) => point.change);
  const { common, basis } = commonShift(usable, total, end, older);
  const points = new Map();
  for (const [code, point] of raw) {
    const y = point.change - (common ?? 0);
    const verdict = !point.enough ? FEW : Math.abs(y) <= DRIFT_Z * point.se ? FLAT : y < 0 ? DOWN : UP;
    points.set(code, { ...point, y, verdict });
  }
  return { common, basis, points };
}

/**
 * Портрет разреза `cut` на последнюю целую неделю до `to` по оценкам `rows` (вся история канала до `to` с фильтрами
 * шапки). `status`: `short` — истории меньше `DRIFT_HISTORY_WEEKS`; `alone` — остального канала нет (фильтр по одному
 * элементу); `few` — ни у одного элемента нет оценок на квартал и базу; `ready`. Кэш — по массиву, разрезу и `to`:
 * массив оценок одного канала, а справочник у выгрузки один.
 */
const cache = new WeakMap();

export function triggerDrift(rows, { to, cut = TRIGGER_CUT, reference = null, channel = null }) {
  if (!cache.has(rows)) cache.set(rows, new Map());
  const byKey = cache.get(rows);
  const key = `${cut}|${channel}|${to}`;
  if (!byKey.has(key)) byKey.set(key, computeDrift(rows, to, cut, keysOf(cut, { reference, channel })));
  return byKey.get(key);
}

function computeDrift(rows, to, cut, keys) {
  const first = earliestDate(rows);
  const from = first && first < to ? first : to;
  const weeks = wholeWeeks(from, to);
  if (weeks.length < DRIFT_HISTORY_WEEKS) return { status: 'short', weeks: weeks.length, needed: DRIFT_HISTORY_WEEKS };
  const sums = weeklySums(rows, weeks, keys);
  const total = prefixed(sums.total);
  const series = new Map([...sums.elements].map(([code, list]) => [code, prefixed(list)]));
  const older = cut === VERSION_DRIFT_CUT ? olderVersions([...series.keys()]) : null;
  const last = weeks.length - 1;
  const byWeek = new Map();
  const at = (end) => {
    if (!byWeek.has(end)) byWeek.set(end, end >= 2 * DRIFT_WEEKS - 1 ? weekPoints(total, series, older, end) : { common: null, basis: null, points: new Map() });
    return byWeek.get(end);
  };
  const current = at(last);
  const previous = at(last - 1);
  const items = [...current.points].map(([code, now]) => {
    const tail = [];
    for (let end = last - DRIFT_TAIL_WEEKS; end < last; end++) {
      const point = at(end).points.get(code);
      if (point) tail.push(point);
    }
    const before = previous.points.get(code);
    const confirmed = (now.verdict === UP || now.verdict === DOWN) && before?.verdict === now.verdict;
    return { code, ...now, confirmed, group: confirmed ? groupOf(now) : null, tail };
  });
  if (!items.some(({ verdict }) => verdict !== FEW)) {
    const status = items.length && items.every(({ alone }) => alone) ? 'alone' : 'few';
    return { status, weeks: weeks.length, needed: DRIFT_HISTORY_WEEKS };
  }
  /** Вся история точки — для выбранного элемента. */
  const historyOf = (code) => {
    const out = [];
    for (let end = 2 * DRIFT_WEEKS - 1; end <= last; end++) {
      const point = at(end).points.get(code);
      if (point) out.push(point);
    }
    return out;
  };
  return {
    status: 'ready',
    cut,
    weeks: weeks.length,
    needed: DRIFT_HISTORY_WEEKS,
    now: { from: weeks[last - DRIFT_WEEKS + 1].from, to: weeks[last].to },
    before: { from: weeks[last - 2 * DRIFT_WEEKS + 1].from, to: weeks[last - DRIFT_WEEKS].to },
    weekOf: (index) => weeks[index],
    common: current.common,
    commonBasis: current.basis,
    items,
    historyOf,
  };
}

/** Подтверждённые сдвиги по группам, внутри группы — от сильного к слабому. */
export function driftGroups(items) {
  return GROUPS.map((group) => ({
    group,
    items: items.filter((item) => item.group === group).sort((left, right) => Math.abs(right.y) - Math.abs(left.y)),
  })).filter(({ items: list }) => list.length);
}

/** Шкалы на всю историю элементов: смена недели и выбор не двигают оси. «Мало оценок» в шкалу не входят — их прижимает к краю `clampToExtent`. */
export function driftExtent(drift) {
  let x = 0.05;
  let y = 0.05;
  for (const { code } of drift.items) {
    for (const point of drift.historyOf(code)) {
      if (point.verdict === FEW) continue;
      x = Math.max(x, Math.abs(point.x));
      y = Math.max(y, Math.abs(point.y));
    }
  }
  return { x: x * 1.1, y: y * 1.1 };
}

/** Точка «мало оценок» с крупным отрывом остаётся в поле — у его края. */
export const clampToExtent = (value, span) => Math.max(-span, Math.min(span, value));
