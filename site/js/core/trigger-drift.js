/**
 * «Сдвиг триггеров за квартал»: где триггер относительно остального канала и куда его сдвинуло за квартал.
 * Почему квартал, медиана и две недели подтверждения — `docs/blocks-trigger-drift.md`.
 */

import { earliestDate, shiftDay } from './dates.js';
import { wholeWeeks } from './long-decline.js';

/** Квартал в неделях: окно «сейчас» и такое же перед ним. */
export const DRIFT_WEEKS = 13;
/** Порог как у недели затяжного снижения: у триггера и у остального канала — от стольких оценок на неделю окна в среднем, в обоих кварталах. */
export const DRIFT_MIN_WEEK_RATINGS = 30;
/** Сдвиг меньше стольких стандартных ошибок — обычный разброс. */
export const DRIFT_Z = 2;
/** След точки — где триггер был последние столько недель. */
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

/** Недельные суммы канала и каждого триггера; оценка с несколькими триггерами входит в каждый один раз. */
function weeklySums(rows, weeks) {
  const index = new Map();
  weeks.forEach(({ from, to }, position) => {
    for (let day = from; day <= to; day = shiftDay(day, 1)) index.set(day, position);
  });
  const empty = () => weeks.map(() => [0, 0, 0]);
  const total = empty();
  const triggers = new Map();
  for (const row of rows) {
    const position = index.get(row.appeal_date);
    if (position === undefined) continue;
    const mark = row.mark;
    const add = (series) => { series[position][0] += 1; series[position][1] += mark; series[position][2] += mark * mark; };
    add(total);
    for (const code of new Set(row.operations ?? [])) {
      if (!triggers.has(code)) triggers.set(code, empty());
      add(triggers.get(code));
    }
  }
  return { total, triggers };
}


/** Точка триггера на неделе `end`: отрыв от остального канала за квартал и изменение VOC к прошлому кварталу. */
function rawPoint(total, own, end) {
  const start = end - 2 * DRIFT_WEEKS + 1;
  if (start < 0) return null;
  const nowSum = windowOf(own, end - DRIFT_WEEKS + 1, end);
  const now = stats(nowSum);
  if (!now) return null;
  /* Триггер без прошлого квартала или без остального канала — на портрете как «мало оценок», а не пропадает */
  const before = stats(windowOf(own, start, end - DRIFT_WEEKS));
  const rest = stats(windowOf(total, end - DRIFT_WEEKS + 1, end).map((value, index) => value - nowSum[index]));
  const minimum = DRIFT_MIN_WEEK_RATINGS * DRIFT_WEEKS;
  return {
    week: end,
    x: rest ? now.voc - rest.voc : 0,
    change: before ? now.voc - before.voc : 0,
    se: before ? Math.sqrt(now.variance / now.n + before.variance / before.n) : 0,
    count: now.n,
    voc: now.voc,
    /* Оценок у триггера хватает, а сравнить не с чем: остального канала почти нет */
    alone: now.n >= minimum && (rest?.n ?? 0) < minimum,
    enough: now.n >= minimum && (before?.n ?? 0) >= minimum && (rest?.n ?? 0) >= minimum,
  };
}

/** Все триггеры на неделе: изменение каждого минус медиана изменений — общий сдвиг канала вычтен. */
function weekPoints(total, triggers, end) {
  const raw = [...triggers].map(([code, own]) => [code, rawPoint(total, own, end)]).filter(([, point]) => point);
  const usable = raw.filter(([, point]) => point.enough).map(([, point]) => point.change);
  const common = usable.length ? median(usable) : null;
  const points = new Map();
  for (const [code, point] of raw) {
    const y = point.change - (common ?? 0);
    const verdict = !point.enough ? FEW : Math.abs(y) <= DRIFT_Z * point.se ? FLAT : y < 0 ? DOWN : UP;
    points.set(code, { ...point, y, verdict });
  }
  return { common, points };
}

/**
 * Портрет на последнюю целую неделю до `to` по оценкам `rows` (вся история до `to` с фильтрами шапки).
 * `status`: `short` — истории меньше `DRIFT_HISTORY_WEEKS`; `alone` — остального канала нет (фильтр по одному триггеру);
 * `few` — ни у одного триггера нет оценок на оба квартала; `ready`. Результат кэширован по массиву и `to`.
 */
const cache = new WeakMap();

export function triggerDrift(rows, { to }) {
  if (!cache.has(rows)) cache.set(rows, new Map());
  const byEnd = cache.get(rows);
  if (!byEnd.has(to)) byEnd.set(to, computeDrift(rows, to));
  return byEnd.get(to);
}

function computeDrift(rows, to) {
  const first = earliestDate(rows);
  const from = first && first < to ? first : to;
  const weeks = wholeWeeks(from, to);
  if (weeks.length < DRIFT_HISTORY_WEEKS) return { status: 'short', weeks: weeks.length, needed: DRIFT_HISTORY_WEEKS };
  const sums = weeklySums(rows, weeks);
  const total = prefixed(sums.total);
  const triggers = new Map([...sums.triggers].map(([code, series]) => [code, prefixed(series)]));
  const last = weeks.length - 1;
  const byWeek = new Map();
  const at = (end) => {
    if (!byWeek.has(end)) byWeek.set(end, end >= 2 * DRIFT_WEEKS - 1 ? weekPoints(total, triggers, end) : { common: null, points: new Map() });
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
  /** Вся история точки — для выбранного триггера. */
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
    weeks: weeks.length,
    needed: DRIFT_HISTORY_WEEKS,
    now: { from: weeks[last - DRIFT_WEEKS + 1].from, to: weeks[last].to },
    before: { from: weeks[last - 2 * DRIFT_WEEKS + 1].from, to: weeks[last - DRIFT_WEEKS].to },
    weekOf: (index) => weeks[index],
    common: current.common,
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

/** Шкалы на всю историю триггеров: смена недели и выбор не двигают оси. «Мало оценок» в шкалу не входят — их прижимает к краю `clampToExtent`. */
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
