/*
  Страница «Фичи АБМ» — docs/blocks-feature-rollouts.md. Фича из `reference.features` (data-model §3.7) → ступени охвата
  на шкале времени, группы по версиям АБМ, границы шкалы. Даты — ISO-дни; «сегодня» передаёт вызывающий
*/

import { daysBetween, isIsoDate } from './dates.js';

/* Порядок ступеней — порядок вех раскатки; `label` — подпись на полоске, `reach` — охват словами */
export const STAGES = [
  { key: 'rollout_10k', id: '10k', label: '10 тыс.', reach: '10 тыс. клиентов' },
  { key: 'rollout_100k', id: '100k', label: '100 тыс.', reach: '100 тыс. клиентов' },
  { key: 'rollout_all', id: 'all', label: 'все', reach: 'Все клиенты' },
];
export const ALL_STAGE = 'all';
export const NO_VERSION = null;

const dateOf = (value) => (isIsoDate(value) ? value : null);

/**
 * Полоска фичи: `segments` — от вехи до следующей (последняя неполная тянется до `today`, `open`), `done` — дата
 * «на всех», если она есть, `planned` — пунктир от конца полоски до плановой даты «на всех», `reached` — последняя ступень.
 */
export function featureTimeline(feature, today) {
  const marks = STAGES.map((stage) => ({ stage, date: dateOf(feature[stage.key]) })).filter(({ date }) => date)
    /* Порядок вех источник не проверяет: полоска идёт по датам, ступень сохраняет свою подпись */
    .sort((a, b) => a.date.localeCompare(b.date));
  if (marks.length === 0) return null;
  const last = marks.at(-1);
  const done = last.stage.id === ALL_STAGE ? last.date : null;
  const steps = done ? marks.slice(0, -1) : marks;
  const segments = steps.map(({ stage, date }, index) => {
    const next = marks[index + 1]?.date ?? null;
    const to = next ?? (date > today ? date : today);
    return { stage, from: date, to, open: next === null };
  });
  const end = done ?? segments.at(-1).to;
  const plannedDate = done || feature.not_planned_all ? null : dateOf(feature.planned_all);
  return {
    start: marks[0].date,
    end,
    segments,
    done,
    planned: plannedDate && plannedDate > end ? { from: end, to: plannedDate } : null,
    plannedDate,
    reached: last.stage,
  };
}

/** Версии сравниваются числами по частям: 12.10 новее 12.9, 12.3.1 новее 12.3. */
export function compareVersions(left, right) {
  if (left === right) return 0;
  if (left === NO_VERSION) return 1;
  if (right === NO_VERSION) return -1;
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const diff = (b[index] ?? -1) - (a[index] ?? -1);
    if (diff) return diff;
  }
  return 0;
}

/** Фичи с полосками по версиям, новые сверху, «без версии» — последней; внутри версии — по первой вехе. */
export function groupByVersion(features, today) {
  const groups = new Map();
  for (const feature of features) {
    const timeline = featureTimeline(feature, today);
    if (!timeline) continue;
    const version = feature.version ?? NO_VERSION;
    if (!groups.has(version)) groups.set(version, []);
    groups.get(version).push({ feature, timeline });
  }
  return [...groups.entries()]
    .sort(([left], [right]) => compareVersions(left, right))
    .map(([version, items]) => {
      items.sort((a, b) => a.timeline.start.localeCompare(b.timeline.start) || a.feature.name.localeCompare(b.feature.name, 'ru'));
      return {
        version,
        items,
        start: items.reduce((min, { timeline }) => (timeline.start < min ? timeline.start : min), items[0].timeline.start),
        end: items.reduce((max, { timeline }) => (timeline.end > max ? timeline.end : max), items[0].timeline.end),
        done: items.filter(({ timeline }) => timeline.done).length,
      };
    });
}

/** Поиск по названию, описанию и команде; пустой запрос — все фичи. */
export function matchFeatures(features, query) {
  const needle = query.trim().toLocaleLowerCase('ru');
  if (!needle) return features;
  return features.filter((feature) => [feature.name, feature.description, feature.team, feature.area]
    .some((text) => typeof text === 'string' && text.toLocaleLowerCase('ru').includes(needle)));
}

const monthStart = (iso) => `${iso.slice(0, 7)}-01`;
function nextMonth(iso) {
  const [year, month] = iso.split('-').map(Number);
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`;
}

/** Шкала — целыми месяцами от первой вехи до последней даты полосок, плана или сегодняшнего дня. */
export function timeDomain(groups, today) {
  if (groups.length === 0) return null;
  let first = today;
  let last = today;
  for (const { items } of groups) {
    for (const { timeline } of items) {
      if (timeline.start < first) first = timeline.start;
      const end = timeline.planned?.to ?? timeline.end;
      if (end > last) last = end;
    }
  }
  const from = monthStart(first);
  const to = nextMonth(last);
  const months = [];
  for (let month = from; month < to; month = nextMonth(month)) months.push(month);
  return { from, to, months };
}

/** Доля шкалы от её начала до даты, 0…1. */
export function position(domain, iso) {
  return Math.min(1, Math.max(0, daysBetween(domain.from, iso) / daysBetween(domain.from, domain.to)));
}
