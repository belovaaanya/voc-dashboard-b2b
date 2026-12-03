/**
 * «Подбор инцидентов»: правила с настраиваемыми порогами на всей выгрузке канала — сколько инцидентов и в каком
 * периоде дало бы каждое. Контракт и значения по умолчанию — `docs/blocks-incident-rules.md`.
 */

import { VERSION_CHANNEL, numberedVersionKey, offersVersions, versionOs, versionOsChoices } from './antidrivers.js';
import { ignoredCauseKey } from './analytical-causes.js';
import { BELOW, MIN_EVENT_RATINGS, isWorkdayNotHoliday, markSample, workingDays } from './anomalies.js';
import { INCIDENT_MIN_DAYS, INCIDENT_MIN_DAY_RATINGS, INCIDENT_MIN_RATINGS, INCIDENT_PLAN_GAP, PLAN_DROP_GAP, PLAN_DROP_MIN_RATINGS, topTriggers } from './calendar-analysis.js';
import { UNLABELLED, breakdown } from './breakdown.js';
import { CRITICAL_DROP_EVENT_DAYS, dropVerdictsAcross, hasDropWindow } from './critical-drop.js';
import { daysBetween, earliestDate, latestDate, shiftDay, weekdayOf } from './dates.js';
import { NOT_SEGMENTS, metricSegments, osName } from './dimensions.js';
import { createLabels } from './labels.js';
import { declineRuns, declineVerdictsAcross, hasDeclineWindow, trendEnds } from './long-decline.js';
import { planFor } from './plan.js';
import { recentSources } from './recent.js';
import { roundDelta } from './round.js';
import { buildTimeSeries } from './timeseries.js';

export const PLAN_RULE = 'plan';
export const SERIES_RULE = 'series';
export const DROP_RULE = 'drop';
export const DECLINE_RULE = 'decline';
export const RULE_IDS = [PLAN_RULE, SERIES_RULE, DROP_RULE, DECLINE_RULE];

export const CHANNEL_CUT = 'channel';
export const SEGMENT_CUT = 'segment';
export const TRIGGER_CUT = 'trigger';
export const OS_CUT = 'os';
export const VERSION_CUT = 'version';
export const CUTS = [CHANNEL_CUT, SEGMENT_CUT, TRIGGER_CUT, OS_CUT, VERSION_CUT];
const CUT_SEPARATOR = '.';
/** Разрезы правил: `cut` — один или несколько через точку, `segment.version`. */
export const cutsOf = (cut) => String(cut ?? '').split(CUT_SEPARATOR);
/** Разрезы одной строкой в порядке `CUTS`: состав один — строка одна; ни одного известного — канал. */
export const cutText = (cuts) => CUTS.filter((cut) => cuts.includes(cut)).join(CUT_SEPARATOR) || CHANNEL_CUT;
export const STEPS = ['week', 'month', 'quarter'];

/*
  Значения по умолчанию — пороги действующих правил календаря. `max` — предел смысла (VOC — от 1 до 5), а не ползунка:
  ползунок кончается там, где в данных остаётся последний инцидент (`paramRange`)
*/
export const RULE_PARAMS = {
  planGap: { rule: PLAN_RULE, min: 0.01, max: 4, step: 0.01, initial: PLAN_DROP_GAP },
  planRatings: { rule: PLAN_RULE, min: 5, max: 5000, step: 5, initial: PLAN_DROP_MIN_RATINGS },
  seriesGap: { rule: SERIES_RULE, min: 0.01, max: 4, step: 0.01, initial: INCIDENT_PLAN_GAP },
  seriesDays: { rule: SERIES_RULE, min: 2, max: 60, step: 1, initial: INCIDENT_MIN_DAYS },
  seriesRatings: { rule: SERIES_RULE, min: 5, max: 5000, step: 5, initial: INCIDENT_MIN_DAY_RATINGS },
  dropShare: { rule: DROP_RULE, min: 0.5, max: 80, step: 0.1, initial: 2 },
  dropDays: { rule: DROP_RULE, min: 1, max: 60, step: 1, initial: 1 },
  declineGap: { rule: DECLINE_RULE, min: 0.01, max: 4, step: 0.01, initial: 0.05 },
  declineWeeks: { rule: DECLINE_RULE, min: 13, max: 52, step: 13, initial: 26 },
};

const PARAM_KEYS = Object.keys(RULE_PARAMS);
const EPSILON = 1e-9;

export function snapParam(key, value) {
  const { min, max, step, initial } = RULE_PARAMS[key];
  const number = typeof value === 'string' && value.trim() === '' ? NaN : Number(value);
  if (!Number.isFinite(number)) return initial;
  const clamped = Math.min(max, Math.max(min, number));
  return roundDelta(min + Math.round((clamped - min) / step) * step);
}

/** Полный набор настроек из любого входа: неизвестное — по умолчанию, числа — в границах и на шаге ползунка. */
export function normalizeRules(raw = {}) {
  const source = raw ?? {};
  return {
    cut: cutText(cutsOf(source.cut)),
    step: STEPS.includes(source.step) ? source.step : 'month',
    ...Object.fromEntries(PARAM_KEYS.map((key) => [key, snapParam(key, source[key] ?? NaN)])),
  };
}

/** Настройки для URL: только отличия от значений по умолчанию, `cut:trigger,planGap:0.1`; без отличий — пустая строка. */
export function rulesToText(raw) {
  const rules = normalizeRules(raw);
  const initial = normalizeRules();
  return Object.keys(initial).filter((key) => rules[key] !== initial[key]).map((key) => `${key}:${rules[key]}`).join(',');
}

export function rulesFromText(text) {
  if (!text) return null;
  const rules = normalizeRules(Object.fromEntries(text.split(',').map((pair) => pair.split(':'))));
  return rulesToText(rules) ? rules : null;
}

const projections = {
  [CHANNEL_CUT]: (row) => [row.channel],
  [SEGMENT_CUT]: (row) => [NOT_SEGMENTS.has(row.segment) ? null : row.segment],
  [TRIGGER_CUT]: (row) => row.operations ?? [],
  [OS_CUT]: (row) => [osName(versionOs(row))],
  /* Версия приложения внутри ОС: «Android 5.12» — версии самой операционной системы в выгрузке нет */
  [VERSION_CUT]: (row) => [numberedVersionKey(row)],
};

/** Разрезы, которые есть у канала: ОС и версии приложения — только у мобильного (`J-112`, `J-118`). */
export function cutsFor(channelRows, channel) {
  const mobile = channel === VERSION_CHANNEL;
  return CUTS.filter((cut) => (cut === OS_CUT ? mobile && versionOsChoices(channelRows).length > 0
    : cut !== VERSION_CUT || offersVersions(channelRows, channel)));
}

/* Версий десятки, и многие живут неделю: берутся все с достаточным объёмом, а не топ — новая плохая версия в топ не попадает */
function versionKeys(rows) {
  return breakdown(rows, projections[VERSION_CUT])
    .filter(({ key, mentions }) => key !== UNLABELLED && mentions >= MIN_EVENT_RATINGS)
    .sort((left, right) => right.mentions - left.mentions || String(left.key).localeCompare(String(right.key), 'ru'))
    .map(({ key }) => key);
}

function keysOf(rows, reference, channel, cut) {
  if (cut === CHANNEL_CUT) return [channel];
  if (cut === SEGMENT_CUT) return metricSegments();
  if (cut === OS_CUT) return versionOsChoices(rows).map(osName);
  if (cut === VERSION_CUT) return versionKeys(rows);
  return topTriggers(rows, channel, reference).map(({ key }) => key);
}

function mergeSamples(samples) {
  const filled = samples.filter(Boolean);
  if (!filled.length) return null;
  const n = filled.reduce((total, sample) => total + sample.n, 0);
  return { n, mean: filled.reduce((total, sample) => total + sample.mean * sample.n, 0) / n };
}

const mondayOf = (date) => shiftDay(date, -((weekdayOf(date) + 6) % 7));

/* Недели с полными буднями: оборванная крайняя неделя исказила бы конец тренда, а воскресенье без оценок — нет */
function wholeWeeks(from, to) {
  const weeks = [];
  let start = mondayOf(from) === from ? from : shiftDay(mondayOf(from), 7);
  for (; shiftDay(start, 4) <= to; start = shiftDay(start, 7)) {
    const sunday = shiftDay(start, 6);
    weeks.push({ from: start, to: sunday < to ? sunday : to });
  }
  return weeks;
}

const CHANNELS_KEPT = 2;
const histories = recentSources(CHANNELS_KEPT);
const combined = recentSources(CHANNELS_KEPT);

/**
 * Оценки разрезов по дням и неделям: считаются один раз на канал и разрез, ползунки меняют только правила. `parts` —
 * истории выбранных разрезов: каждая проверяется сама по себе, и включённый разрез не меняет инциденты остальных.
 */
export function ruleHistory({ channelRows, reference, channel, cut }) {
  if (!channelRows.length) return null;
  const sameReference = (cached) => cached.reference === reference;
  return combined(channelRows, `${channel}|${cut}`, () => {
    const parts = cutsOf(cut).map((single) => cutHistory({ channelRows, reference, channel, cut: single }));
    return { ...parts[0], cut, series: parts.flatMap(({ series }) => series), parts };
  }, sameReference);
}

function rowsByDate(rows) {
  const byDay = new Map();
  for (const row of rows) {
    if (!byDay.has(row.appeal_date)) byDay.set(row.appeal_date, []);
    byDay.get(row.appeal_date).push(row);
  }
  return byDay;
}

function cutHistory({ channelRows, reference, channel, cut }) {
  return histories(channelRows, `${channel}|${cut}`, () => {
    const from = earliestDate(channelRows);
    const to = latestDate(channelRows);
    const project = projections[cut];
    const keys = keysOf(channelRows, reference, channel, cut);
    const marks = new Map(keys.map((key) => [key, new Map()]));
    const rowsByDay = histories(channelRows, 'days', () => rowsByDate(channelRows));
    for (const row of channelRows) {
      for (const key of new Set(project(row))) {
        const byDay = marks.get(key);
        if (!byDay) continue;
        if (!byDay.has(row.appeal_date)) byDay.set(row.appeal_date, new Map());
        const codes = byDay.get(row.appeal_date);
        if (!codes.has(row.voc_ccode)) codes.set(row.voc_ccode, row.mark);
      }
    }
    const days = workingDays(from, to).filter(isWorkdayNotHoliday);
    const weeks = wholeWeeks(from, to);
    const series = keys.map((key) => {
      const samples = new Map([...marks.get(key)].map(([date, codes]) => [date, markSample(codes.values())]));
      return {
        key,
        days: days.map((date) => samples.get(date) ?? null),
        weeks: weeks.map((week) => mergeSamples(Array.from({ length: 7 }, (_, index) => samples.get(shiftDay(week.from, index))))),
      };
    });
    const plans = days.map((date) => planFor(reference?.plan, { channel, from: date, to: date }));
    return { reference, channel, cuts: cutsFor(channelRows, channel), from, to, cut, days, weeks, plans, series, rowsByDay };
  }, (cached) => cached.reference === reference);
}

function eventOf(key, run, firedAt) {
  const ratings = run.reduce((total, { sample }) => total + sample.n, 0);
  return {
    key, from: run[0].date, to: run.at(-1).date, firedAt, length: run.length, ratings, days: run.map(({ date }) => date),
    voc: run.reduce((total, { sample }) => total + sample.mean * sample.n, 0) / ratings,
    gap: run.reduce((total, { gap, sample }) => total + gap * sample.n, 0) / ratings,
  };
}

/* Правило срабатывает в день, когда серия набрала и длину, и объём */
function firingDay(run, minDays, minRatings) {
  let ratings = 0;
  const index = run.findIndex(({ sample }, at) => {
    ratings += sample.n;
    return at + 1 >= minDays && ratings >= minRatings - EPSILON;
  });
  return index === -1 ? null : run[index].date;
}

function planEvents({ series, days, plans }, { gap, minDays, minDayRatings }) {
  const events = [];
  for (const { key, days: samples } of series) {
    let run = [];
    const flush = () => {
      const firedAt = firingDay(run, minDays, INCIDENT_MIN_RATINGS);
      if (firedAt) events.push(eventOf(key, run, firedAt));
      run = [];
    };
    days.forEach((date, index) => {
      const sample = samples[index];
      const plan = plans[index];
      const below = sample && plan && sample.n >= minDayRatings ? plan.min - sample.mean : null;
      if (below !== null && below >= gap - EPSILON) run.push({ date, sample, gap: below });
      else flush();
    });
    flush();
  }
  return events;
}

/* Серии снижений от числа дней не зависят: помнятся по порогу, ползунок дней только отбирает длинные */
const dropRunsByShare = new WeakMap();
function dropRuns(history, share) {
  if (!dropRunsByShare.has(history)) dropRunsByShare.set(history, new Map());
  const saved = dropRunsByShare.get(history);
  if (!saved.has(share)) saved.set(share, findDropRuns(history, share));
  return saved.get(share);
}

function findDropRuns({ series, days }, share) {
  const verdicts = dropVerdictsAcross(series.map((item) => item.days), { minDropOf: (mean) => (mean * share) / 100 });
  return series.flatMap(({ key, days: samples }, at) => {
    const runs = [];
    let run = [];
    const flush = () => {
      if (run.length) runs.push({ key, run });
      run = [];
    };
    days.forEach((date, index) => {
      /* День без оценок серию не рвёт — как у «Крит. снижения» */
      if (!samples[index]) return;
      const verdict = verdicts[at][index];
      if (verdict?.direction === BELOW) run.push({ date, sample: samples[index], gap: -verdict.delta });
      else flush();
    });
    flush();
    return runs;
  });
}

const dropEvents = (history, { share, minDays }) => dropRuns(history, share)
  .filter(({ run }) => run.length >= minDays)
  .map(({ key, run }) => eventOf(key, run, firingDay(run, minDays, 0)));

/* Состав затяжного снижения — по его концу: за всё окно разрезы ещё не просели */
const DECLINE_TAIL_WEEKS = 4;

function declineEvents({ series, weeks }, { gap, span }) {
  const verdicts = declineVerdictsAcross(series.map((item) => item.weeks), { weeks: span, minDecline: gap });
  return series.flatMap(({ key, weeks: samples }, at) => declineRuns(verdicts[at]).map(({ first, last }) => {
    /* Отрыв — за весь показанный спуск: последнее окно начинается, когда VOC уже просел, и занизило бы его */
    const covered = samples.slice(first + 1 - span, last + 1);
    const { start, end } = trendEnds(covered);
    return {
      key, from: weeks[first + 1 - span].from, to: weeks[last].to, firedAt: weeks[first].to, length: last - first + span,
      ratings: covered.reduce((total, week) => total + (week?.n ?? 0), 0), voc: end, gap: start - end,
      days: Array.from({ length: 7 * DECLINE_TAIL_WEEKS }, (_, index) => shiftDay(weeks[last].from, index - 7 * (DECLINE_TAIL_WEEKS - 1))),
    };
  }));
}

const DAYS_IN_MONTH = 365.25 / 12;

/* Почему правило не считается: «0 инцидентов» и «посчитать нельзя» — разные ответы */
export const NO_PLAN = 'no-plan';
export const SHORT_HISTORY = 'short-history';
/* Истории хватает, но объёма для правила нет ни у одного разреза: версии живут меньше полугода */
export const SPARSE_SLICES = 'sparse-slices';

/* Дни, в которые правило могло сработать хотя бы у одного разреза: в остальных «0 инцидентов» было бы неправдой */
const planDates = ({ days, plans, series }, ratings) => days.filter((_, index) => plans[index] && series.some((item) => item.days[index]?.n >= ratings));
const declineDates = ({ weeks, series }, span) => weeks.filter((_, index) => series.some((item) => hasDeclineWindow(item.weeks, index, span))).map(({ to }) => to);
/* Окно «Снижения» от ползунков не зависит */
const dropDatesOf = new WeakMap();
function dropDates(history) {
  if (!dropDatesOf.has(history)) {
    dropDatesOf.set(history, history.days.filter((_, index) => history.series.some((item) => hasDropWindow(item.days, index))));
  }
  return dropDatesOf.get(history);
}

const testedByRule = {
  [PLAN_RULE]: (history, rules) => planDates(history, rules.planRatings),
  [SERIES_RULE]: (history, rules) => planDates(history, rules.seriesRatings),
  [DROP_RULE]: dropDates,
  [DECLINE_RULE]: (history, rules) => declineDates(history, rules.declineWeeks),
};

function testedDates(rule, rules, { parts }) {
  if (parts.length === 1) return testedByRule[rule](parts[0], rules);
  return [...new Set(parts.flatMap((part) => testedByRule[rule](part, rules)))].sort();
}

function unavailableReason(rule, rules, history, tested) {
  if (tested.length) return null;
  if ((rule === PLAN_RULE || rule === SERIES_RULE) && !history.plans.some(Boolean)) return NO_PLAN;
  return rule === DECLINE_RULE && history.weeks.length < rules.declineWeeks ? SHORT_HISTORY : SPARSE_SLICES;
}

const detectors = {
  [PLAN_RULE]: (history, rules) => planEvents(history, { gap: rules.planGap, minDays: 1, minDayRatings: rules.planRatings }),
  [SERIES_RULE]: (history, rules) => planEvents(history, { gap: rules.seriesGap, minDays: rules.seriesDays, minDayRatings: rules.seriesRatings }),
  [DROP_RULE]: (history, rules) => dropEvents(history, { share: rules.dropShare, minDays: rules.dropDays }),
  [DECLINE_RULE]: (history, rules) => declineEvents(history, { gap: rules.declineGap, span: rules.declineWeeks }),
};

/**
 * Инциденты правила и их число по периодам. Инцидент попадает в один период — тот, в котором правило сработало.
 * `byCut` — сколько дал каждый разрез; `null` — правило не могло сработать ни у одного его значения.
 * `unavailable` — причина, по которой правило на этих данных не считается; тогда инцидентов нет и столбцов тоже.
 */
export function evaluateRule(rule, rawRules, history) {
  const rules = normalizeRules(rawRules);
  const tested = testedDates(rule, rules, history);
  const unavailable = unavailableReason(rule, rules, history, tested);
  if (unavailable) return { unavailable, events: [], buckets: [], slices: 0, byCut: [], perMonth: null };
  const found = history.parts.map((part) => ({ cut: part.cut, events: detectors[rule](part, rules).map((event) => ({ ...event, cut: part.cut })) }));
  const events = found.flatMap((part) => part.events)
    .sort((left, right) => right.firedAt.localeCompare(left.firedAt) || right.gap - left.gap || String(left.key).localeCompare(String(right.key), 'ru'));
  const buckets = buildTimeSeries([], { from: history.from, to: history.to }, rules.step).map(({ from, to }) => ({
    from, to, checked: tested.some((date) => date >= from && date <= to), count: events.filter(({ firedAt }) => firedAt >= from && firedAt <= to).length,
  }));
  const months = (daysBetween(tested[0], tested.at(-1)) + 1) / DAYS_IN_MONTH;
  return { unavailable: null, events, buckets, slices: new Set(events.map(({ cut, key }) => `${cut}|${key}`)).size, byCut: found.map((part, index) => ({ cut: part.cut, count: testedByRule[rule](history.parts[index], rules).length ? part.events.length : null })), perMonth: months >= 1 ? events.length / months : null };
}

const countsOf = new WeakMap();
const COUNTS_LIMIT = 5000;

/** Сколько инцидентов даст правило: тот же расчёт, что у `evaluateRule`, без столбцов; помнится по порогам правила. */
export const countIncidents = (rule, rules, { parts }) => parts.reduce((total, part) => total + countInCut(rule, rules, part), 0);

function countInCut(rule, rules, history) {
  if (!countsOf.has(history)) countsOf.set(history, new Map());
  const counts = countsOf.get(history);
  const key = PARAM_KEYS.filter((name) => RULE_PARAMS[name].rule === rule).map((name) => `${name}:${rules[name]}`).join();
  if (!counts.has(key)) {
    if (counts.size >= COUNTS_LIMIT) counts.clear();
    counts.set(key, detectors[rule](history, rules).length);
  }
  return counts.get(key);
}

const gridValue = (key, index) => roundDelta(RULE_PARAMS[key].min + index * RULE_PARAMS[key].step);
const gridIndex = (key, value) => Math.round((value - RULE_PARAMS[key].min) / RULE_PARAMS[key].step);

/* Последняя точка сетки от `low` (она срабатывает) до `high`, где правило ещё срабатывает: чем строже порог, тем меньше инцидентов */
function lastFiringIndex(fires, low, high) {
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fires(middle)) low = middle;
    else high = middle - 1;
  }
  return low;
}

const EDGE_POINTS = 40;

function lastFiring(key, rules, history) {
  const { rule, max } = RULE_PARAMS[key];
  const firesWith = (change) => (index) => countIncidents(rule, { ...rules, ...change, [key]: gridValue(key, index) }, history) > 0;
  const last = gridIndex(key, max);
  const fires = firesWith({});
  if (key !== 'dropShare' || rules.dropDays <= CRITICAL_DROP_EVENT_DAYS) return fires(0) ? gridValue(key, lastFiringIndex(fires, 0, last)) : null;
  /*
    Длинная серия «Снижения» может появиться и при более строгом пороге: прежняя серия перестаёт быть событием и
    возвращается в обычный разброс. Край одиночных дней верен всегда, под ним длинные серии ищутся по точкам
  */
  const single = firesWith({ dropDays: 1 });
  if (!single(0)) return null;
  const points = profileValues(key, { min: gridValue(key, 0), max: gridValue(key, lastFiringIndex(single, 0, last)) }, EDGE_POINTS).map((value) => gridIndex(key, value));
  const at = points.findLastIndex(fires);
  return at === -1 ? null : gridValue(key, lastFiringIndex(fires, points[at], at + 1 < points.length ? points[at + 1] - 1 : points[at]));
}

/**
 * Границы ползунка по данным: от наименьшего порога до последнего, при котором остаётся хоть один инцидент, если
 * остальные пороги правила не трогать. `dataMax: null` — с ними инцидентов нет при любом значении. Выбранное значение
 * всегда внутри границ: ползунок не меняет порог сам. Окно затяжного снижения ограничено длиной истории.
 */
export function paramRange(key, rawRules, history) {
  const rules = normalizeRules(rawRules);
  const { min, max, step, initial } = RULE_PARAMS[key];
  if (key === 'declineWeeks') {
    const dataMax = Math.min(max, Math.floor(history.weeks.length / step) * step);
    return { min, max: Math.max(min, dataMax, rules[key]), dataMax: dataMax >= min ? dataMax : null };
  }
  const dataMax = lastFiring(key, rules, history);
  return { min, max: Math.max(dataMax ?? initial, rules[key]), dataMax };
}

/** Пороги профиля: не больше `limit` точек сетки от края до края диапазона. */
export function profileValues(key, { min, max }, limit) {
  const last = gridIndex(key, max) - gridIndex(key, min);
  const points = Math.min(limit, last + 1);
  if (points < 2) return [min];
  return Array.from({ length: points }, (_, index) => gridValue(key, gridIndex(key, min) + Math.round((index * last) / (points - 1))));
}

/* Меньше оценок внутри инцидента — VOC разреза там случаен */
export const MEMBER_MIN_RATINGS = 5;

/**
 * Что просело внутри инцидента по остальным разрезам: `{ cut, key, voc, ratings, drag }`, сильнее тянущие — первыми.
 * `drag` — сколько баллов отрыва инцидента дал разрез: его оценки ниже уровня, с которым сравнивало правило.
 */
export function incidentMembers(event, history) {
  const { reference, rowsByDay, cuts } = history;
  const { cut } = event;
  const own = projections[cut];
  const rows = event.days.flatMap((date) => rowsByDay.get(date) ?? []).filter((row) => own(row).includes(event.key));
  const level = event.voc + event.gap;
  const label = createLabels(reference);
  return cuts.filter((other) => other !== CHANNEL_CUT && other !== cut && !(cut === VERSION_CUT && other === OS_CUT)).map((other) => ({
    cut: other,
    members: breakdown(rows, projections[other])
      .filter(({ key, mentions, voc }) => key !== UNLABELLED && !ignoredCauseKey(other, key, label) && mentions >= MEMBER_MIN_RATINGS && voc < level - EPSILON)
      .map(({ key, mentions, voc }) => ({ key, voc, ratings: mentions, drag: (mentions * (level - voc)) / rows.length }))
      .sort((left, right) => right.drag - left.drag || String(left.key).localeCompare(String(right.key), 'ru')),
  }));
}
