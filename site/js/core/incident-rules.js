/**
 * «Подбор инцидентов»: правила с настраиваемыми порогами на всей выгрузке канала — сколько инцидентов и в каком
 * периоде дало бы каждое. Контракт и значения по умолчанию — `docs/blocks-incident-rules.md`.
 */

import { BELOW, isWorkdayNotHoliday, markSample, workingDays } from './anomalies.js';
import { INCIDENT_MIN_DAYS, INCIDENT_MIN_DAY_RATINGS, INCIDENT_MIN_RATINGS, INCIDENT_PLAN_GAP, PLAN_DROP_GAP, PLAN_DROP_MIN_RATINGS, topTriggers } from './calendar-analysis.js';
import { dropVerdictsAcross } from './critical-drop.js';
import { earliestDate, latestDate, shiftDay, weekdayOf } from './dates.js';
import { metricSegments } from './dimensions.js';
import { declineRuns, declineVerdictsAcross } from './long-decline.js';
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
export const CUTS = [CHANNEL_CUT, SEGMENT_CUT, TRIGGER_CUT];
export const STEPS = ['week', 'month', 'quarter'];

/* Значения по умолчанию — пороги действующих правил календаря */
export const RULE_PARAMS = {
  planGap: { rule: PLAN_RULE, min: 0.01, max: 0.5, step: 0.01, initial: PLAN_DROP_GAP },
  planRatings: { rule: PLAN_RULE, min: 5, max: 300, step: 5, initial: PLAN_DROP_MIN_RATINGS },
  seriesGap: { rule: SERIES_RULE, min: 0.01, max: 0.5, step: 0.01, initial: INCIDENT_PLAN_GAP },
  seriesDays: { rule: SERIES_RULE, min: 2, max: 15, step: 1, initial: INCIDENT_MIN_DAYS },
  seriesRatings: { rule: SERIES_RULE, min: 5, max: 300, step: 5, initial: INCIDENT_MIN_DAY_RATINGS },
  dropShare: { rule: DROP_RULE, min: 0.5, max: 20, step: 0.5, initial: 2 },
  dropDays: { rule: DROP_RULE, min: 1, max: 10, step: 1, initial: 1 },
  declineGap: { rule: DECLINE_RULE, min: 0.01, max: 0.3, step: 0.01, initial: 0.05 },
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
    cut: CUTS.includes(source.cut) ? source.cut : CHANNEL_CUT,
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
  [SEGMENT_CUT]: (row) => [row.segment],
  [TRIGGER_CUT]: (row) => row.operations ?? [],
};

function keysOf(rows, reference, channel, cut) {
  if (cut === CHANNEL_CUT) return [channel];
  if (cut === SEGMENT_CUT) return metricSegments();
  return topTriggers(rows, channel, reference).map(({ key }) => key);
}

function mergeSamples(samples) {
  const filled = samples.filter(Boolean);
  if (!filled.length) return null;
  const n = filled.reduce((total, sample) => total + sample.n, 0);
  return { n, mean: filled.reduce((total, sample) => total + sample.mean * sample.n, 0) / n };
}

const mondayOf = (date) => shiftDay(date, -((weekdayOf(date) + 6) % 7));

/* Недели пн–вс целиком внутри выгрузки: неполная крайняя неделя исказила бы конец тренда */
function wholeWeeks(from, to) {
  const weeks = [];
  let start = mondayOf(from) === from ? from : shiftDay(mondayOf(from), 7);
  for (; shiftDay(start, 6) <= to; start = shiftDay(start, 7)) weeks.push({ from: start, to: shiftDay(start, 6) });
  return weeks;
}

const histories = recentSources(CUTS.length * 2);

/** Оценки разрезов по дням и неделям: считаются один раз на канал и разрез, ползунки меняют только правила. */
export function ruleHistory({ channelRows, reference, channel, cut }) {
  if (!channelRows.length) return null;
  return histories(channelRows, `${channel}|${cut}`, () => {
    const from = earliestDate(channelRows);
    const to = latestDate(channelRows);
    const project = projections[cut];
    const keys = keysOf(channelRows, reference, channel, cut);
    const marks = new Map(keys.map((key) => [key, new Map()]));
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
    return { reference, from, to, cut, days, weeks, plans, series };
  }, (cached) => cached.reference === reference);
}

function eventOf(key, run, firedAt) {
  const ratings = run.reduce((total, { sample }) => total + sample.n, 0);
  return {
    key, from: run[0].date, to: run.at(-1).date, firedAt, length: run.length, ratings,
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

function dropEvents({ series, days }, { share, minDays }) {
  const verdicts = dropVerdictsAcross(series.map((item) => item.days), { minDropOf: (mean) => (mean * share) / 100 });
  const events = [];
  series.forEach(({ key, days: samples }, at) => {
    let run = [];
    const flush = () => {
      const firedAt = firingDay(run, minDays, 0);
      if (firedAt) events.push(eventOf(key, run, firedAt));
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
  });
  return events;
}

function declineEvents({ series, weeks }, { gap, span }) {
  const verdicts = declineVerdictsAcross(series.map((item) => item.weeks), { weeks: span, minDecline: gap });
  return series.flatMap(({ key, weeks: samples }, at) => declineRuns(verdicts[at]).map(({ first, last }) => {
    const covered = samples.slice(first + 1 - span, last + 1).filter(Boolean);
    const { decline, start, end } = verdicts[at][last];
    return {
      key, from: weeks[first + 1 - span].from, to: weeks[last].to, firedAt: weeks[first].to, length: last - first + span,
      ratings: covered.reduce((total, { n }) => total + n, 0), voc: end, startVoc: start, gap: decline,
    };
  }));
}

/* Почему правило не считается: «0 инцидентов» и «посчитать нельзя» — разные ответы */
export const NO_PLAN = 'no-plan';
export const SEGMENTS_WITHOUT_PLAN = 'segments-without-plan';
export const SHORT_HISTORY = 'short-history';

function unavailableReason(rule, rules, history) {
  if (rule === PLAN_RULE || rule === SERIES_RULE) {
    if (history.cut === SEGMENT_CUT) return SEGMENTS_WITHOUT_PLAN;
    if (!history.plans.some(Boolean)) return NO_PLAN;
  }
  return rule === DECLINE_RULE && history.weeks.length < rules.declineWeeks ? SHORT_HISTORY : null;
}

const detectors = {
  [PLAN_RULE]: (history, rules) => planEvents(history, { gap: rules.planGap, minDays: 1, minDayRatings: rules.planRatings }),
  [SERIES_RULE]: (history, rules) => planEvents(history, { gap: rules.seriesGap, minDays: rules.seriesDays, minDayRatings: rules.seriesRatings }),
  [DROP_RULE]: (history, rules) => dropEvents(history, { share: rules.dropShare, minDays: rules.dropDays }),
  [DECLINE_RULE]: (history, rules) => declineEvents(history, { gap: rules.declineGap, span: rules.declineWeeks }),
};

/* Первый период, в котором правило вообще могло сработать: пустой столбец до него — «нет истории», а не «спокойно» */
function checkedFrom(rule, rules, { from, weeks }) {
  return rule === DECLINE_RULE ? weeks[rules.declineWeeks - 1].to : from;
}

/**
 * Инциденты правила и их число по периодам. Инцидент попадает в один период — тот, в котором правило сработало.
 * `unavailable` — причина, по которой правило на этих данных не считается; тогда инцидентов нет и столбцов тоже.
 */
export function evaluateRule(rule, rawRules, history) {
  const rules = normalizeRules(rawRules);
  const unavailable = unavailableReason(rule, rules, history);
  if (unavailable) return { unavailable, events: [], buckets: [], slices: 0 };
  const events = detectors[rule](history, rules)
    .sort((left, right) => right.firedAt.localeCompare(left.firedAt) || right.gap - left.gap || String(left.key).localeCompare(String(right.key), 'ru'));
  const start = checkedFrom(rule, rules, history);
  const buckets = buildTimeSeries([], { from: history.from, to: history.to }, rules.step).map(({ from, to }) => ({
    from, to, checked: to >= start, count: events.filter(({ firedAt }) => firedAt >= from && firedAt <= to).length,
  }));
  return { unavailable: null, events, buckets, slices: new Set(events.map(({ key }) => key)).size };
}
