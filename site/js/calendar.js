/**
 * События «Календаря событий»: аномалии `D-47` со сворачиванием серий (R-44), раскатки и аварии
 * канала (R-45) и тип события по правилу с цветом (R-43). Методика — `docs/calc-core.md`.
 */

import { ABOVE, BELOW, COMPLAINT_DIMENSIONS, VOC_METRIC, compareAnomalies, isWorkingDay, workingDays } from './anomalies.js';
import { plural } from './format.js';
import { CRITICAL, NEGATIVE, NEUTRAL, POSITIVE } from './insights.js';

export const ANOMALY_EVENT = 'anomaly';
export const ROLLOUT_EVENT = 'rollout';
export const INCIDENT_EVENT = 'incident';

/* Цвет события — тон точки и тега; красный и зелёный — тоны негатива и позитива каркаса */
export const RED = 'negative';
export const ORANGE = 'orange';
export const YELLOW = 'yellow';
export const PURPLE = 'purple';
export const GREEN = 'positive';
export const GREY = 'neutral';

const WORKING_DAY_FORMS = ['рабочий день', 'рабочих дня', 'рабочих дней'];

export function workingDaysCaption(count) {
  return `${count}\u00a0${plural(count, WORKING_DAY_FORMS)}`;
}

/** Число пользователей раскатки в теге (R-43): 950, 2.5k, 10k, 1.2M. */
export function compactCount(value) {
  const short = (number, suffix) => `${Number((Math.round(number * 10) / 10).toFixed(1))}${suffix}`;
  if (value >= 999_950) return short(value / 1_000_000, 'M');
  if (value >= 1000) return short(value / 1000, 'k');
  return String(value);
}

/** Тип события по правилу заказчика (R-43): подпись тега и цвет. */
export function eventType(event) {
  if (event.kind === INCIDENT_EVENT) return { label: 'Авария', color: RED };
  if (event.kind === ROLLOUT_EVENT) return { label: `Раскатка фичи ${compactCount(event.users)}`, color: PURPLE };
  if (event.metric === VOC_METRIC) {
    if (event.direction === ABOVE) return { label: 'Рост VOC', color: GREEN };
    if (event.severity !== CRITICAL) return { label: 'Снижение VOC', color: ORANGE };
    const days = event.belowPlanDays ?? 1;
    return { label: days > 1 ? `Снижение ниже плана ${workingDaysCaption(days)}` : 'Снижение VOC ниже плана', color: RED };
  }
  if (event.direction === BELOW) return { label: 'Снижение кол-ва оценок', color: YELLOW };
  return COMPLAINT_DIMENSIONS.has(event.dimension)
    ? { label: 'Рост негатива', color: ORANGE }
    : { label: 'Рост кол-ва оценок', color: GREY };
}

/* Номер рабочего дня от общей точки отсчёта: по нему дни одной серии получают одно начало */
function workingIndexer(dates) {
  const sorted = [...dates].sort();
  if (!sorted.length) return () => 0;
  const days = workingDays(sorted[0], sorted.at(-1));
  const index = new Map(days.map((day, position) => [day, position]));
  return (date) => index.get(date);
}

function workingDaysBack(date, count) {
  const days = [];
  for (let day = date; days.length < count; day = shiftDay(day, -1)) {
    if (isWorkingDay(day)) days.unshift(day);
  }
  return days;
}

function shiftDay(isoDate, step) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + step);
  return date.toISOString().slice(0, 10);
}

/**
 * Дни одной серии `D-47` — разрез, метрика и направление, подряд вне коридора — одна строка (R-44).
 * Серия узнаётся по началу: дата минус `streak − 1` рабочих дней, поэтому скрытый день-копия её не рвёт.
 * Значения — последнего дня; `days` — рабочие дни от начала серии, в том числе до периода; строка — если серия дошла до периода.
 */
export function collapseSeries(anomalies, period) {
  const indexOf = workingIndexer(anomalies.map(({ date }) => date));
  const runs = new Map();
  for (const anomaly of anomalies) {
    const start = indexOf(anomaly.date) - anomaly.streak + 1;
    const id = JSON.stringify([anomaly.channel, anomaly.metric, anomaly.dimension, anomaly.key, anomaly.direction, start]);
    if (!runs.has(id)) runs.set(id, []);
    runs.get(id).push(anomaly);
  }

  return [...runs.values()].flatMap((members) => {
    members.sort((left, right) => left.date.localeCompare(right.date));
    const last = members.at(-1);
    if (last.date < period.from) return [];
    const days = workingDaysBack(last.date, last.streak);
    return [{
      ...last,
      kind: ANOMALY_EVENT,
      from: days[0],
      days,
      belowPlanDays: belowPlanRun(members),
      startsBeforePeriod: days[0] < period.from,
    }];
  });
}

/* Дни ниже плана подряд до последнего дня серии: тег «Снижение ниже плана N рабочих дней» не считает дни только вне коридора */
function belowPlanRun(members) {
  let count = 0;
  for (let index = members.length - 1; index >= 0; index -= 1) {
    const member = members[index];
    const next = members[index + 1];
    if (member.severity !== CRITICAL || (next && next.streak !== member.streak + 1)) break;
    count += 1;
  }
  return count;
}

/** Раскатки и аварии канала или всех каналов в периоде (R-45): события канала, фильтры среза их не сужают. */
export function channelEvents(reference, { channel, period }) {
  const inScope = (item) => (item.channel === null || item.channel === channel) && item.date >= period.from && item.date <= period.to;
  const rollouts = (reference?.rollouts ?? []).filter(inScope).map((item) => ({
    kind: ROLLOUT_EVENT, date: item.date, from: item.date, days: [item.date], channel: item.channel,
    users: item.users, feature: item.feature ?? null, tone: NEUTRAL, severity: null,
  }));
  const incidents = (reference?.incidents ?? []).filter(inScope).map((item) => ({
    kind: INCIDENT_EVENT, date: item.date, from: item.date, days: [item.date], channel: item.channel,
    effect: item.effect, description: item.description ?? null, tone: NEGATIVE, severity: CRITICAL,
  }));
  return [...incidents, ...rollouts];
}

/** Событие покрывает выбранный день, если день — один из дней его серии (R-44). */
export function coversDay(event, focus) {
  return event.days.includes(focus);
}

/*
  «Влияние» (R-45): аварии, затем падения ниже плана, негатив, позитив; раскатки — информационные, перед нейтральными аномалиями.
  Ровное окно — в конце своего тона: у измеримой аномалии |σ| больше ширины коридора
*/
function influenceRank(event) {
  if (event.kind === INCIDENT_EVENT) return 0;
  if (event.kind === ROLLOUT_EVENT) return 4;
  if (event.severity === CRITICAL) return 1;
  return { [NEGATIVE]: 2, [POSITIVE]: 3, [NEUTRAL]: 5 }[event.tone];
}

function withinRank(left, right) {
  if (left.kind === INCIDENT_EVENT) return right.effect - left.effect;
  if (left.kind === ROLLOUT_EVENT) return right.users - left.users;
  return Math.abs(right.deviation ?? 0) - Math.abs(left.deviation ?? 0) || compareAnomalies(left, right);
}

const KIND_ORDER = { [INCIDENT_EVENT]: 0, [ROLLOUT_EVENT]: 1, [ANOMALY_EVENT]: 2 };

export function sortEvents(events, mode = 'influence') {
  const copy = [...events];
  if (mode === 'influence') {
    return copy.sort((left, right) =>
      influenceRank(left) - influenceRank(right) || withinRank(left, right) || right.date.localeCompare(left.date));
  }
  if (mode === 'chronology') {
    return copy.sort((left, right) =>
      right.date.localeCompare(left.date) || KIND_ORDER[left.kind] - KIND_ORDER[right.kind] ||
      (left.kind === ANOMALY_EVENT ? compareAnomalies(left, right) : withinRank(left, right)));
  }
  throw new Error(`Режим сортировки не поддерживается: ${mode}`);
}
