/*
  Страница «Фичи АБМ» — docs/blocks-feature-rollouts.md. Фича из `reference.features` (data-model §3.7) → ступени охвата
  на шкале времени, группы по версиям АБМ, границы шкалы. Даты — ISO-дни; «сегодня» передаёт вызывающий
*/

import { daysBetween, isIsoDate, shiftDay } from './dates.js';

/* Порядок ступеней — порядок вех раскатки; `id` — форма точки вехи, `reach` — охват словами */
export const STAGES = [
  { key: 'rollout_10k', id: '10k', reach: '10 тыс. клиентов' },
  { key: 'rollout_100k', id: '100k', reach: '100 тыс. клиентов' },
  { key: 'rollout_all', id: 'all', reach: 'Все клиенты' },
];
export const ALL_STAGE = 'all';
export const NO_VERSION = null;

/* Подпись в одну строку помещается в `max-width` названия дорожки — feature-rollouts.css */
export const NAME_CHARS = 40;

const CYRILLIC = /[а-яё]/i;
const codeName = (feature) => feature.title ?? feature.name;

/** Полное название для людей: русское имя фичи, иначе русское описание, иначе имя из выгрузки. */
export function fullName(feature) {
  if (CYRILLIC.test(codeName(feature))) return codeName(feature);
  return CYRILLIC.test(feature.description ?? '') ? feature.description.trim().replace(/\s+/g, ' ') : codeName(feature);
}

/** До `limit` символов вместе с многоточием; рвёт слово, только если до границы слова осталось бы меньше половины; предлог и знак в конце снимает. */
export function shortenName(text, limit = NAME_CHARS) {
  const chars = [...text];
  if (chars.length <= limit) return text;
  const head = chars.slice(0, limit - 1).join('');
  const space = chars[limit - 1] === ' ' ? head.length : head.lastIndexOf(' ');
  const cut = space >= limit / 2 ? head.slice(0, space) : head;
  return `${cut.replace(/(?:\s[а-яё]{1,2}|[\s.,;:(«–—-])+$/, '')}…`;
}

/** Подписи фич одной версии в порядке `items`. Одинаковые после обрезки заменяет имя из выгрузки — иначе строки не различить. */
export function rowNames(items) {
  const full = items.map(({ lanes }) => fullName(lanes[0].feature));
  const short = full.map((name) => (CYRILLIC.test(name) ? shortenName(name) : name));
  return short.map((name, index) => (short.indexOf(name) === short.lastIndexOf(name) ? name : items[index].title));
}

const dateOf = (value) => (isIsoDate(value) ? value : null);

/**
 * Пунктир плана от конца полоски до плановой даты. Первая прежняя дата (`planned_was`) делит его на две части: до неё —
 * исходный план, дальше — сдвиг (`moved`). Прежний план уже позади — весь пунктир сдвиг; план перенесли раньше — обычный.
 */
function planParts(end, plannedDate, was) {
  if (!plannedDate || plannedDate <= end) return [];
  if (!was || was >= plannedDate) return [{ from: end, to: plannedDate, moved: false }];
  if (was <= end) return [{ from: end, to: plannedDate, moved: true }];
  return [{ from: end, to: was, moved: false }, { from: was, to: plannedDate, moved: true }];
}

/**
 * Полоска фичи: `segments` — от вехи до следующей (последняя неполная тянется до `today`, `open`), `done` — дата
 * «на всех», если она есть, `planned` — пунктир плана «на всех» частями (`planParts`), `plannedWas` — прежние плановые
 * даты, `reached` — последняя ступень.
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
  const plannedWas = (feature.planned_was ?? []).filter(isIsoDate);
  const parts = planParts(end, plannedDate, plannedWas[0]);
  return {
    start: marks[0].date,
    end,
    segments,
    done,
    planned: parts.length ? { from: end, to: plannedDate, parts } : null,
    plannedDate,
    plannedWas,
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

export const OS_ORDER = ['iOS', 'Android'];
const osRank = (os) => (OS_ORDER.includes(os) ? OS_ORDER.indexOf(os) : OS_ORDER.length);
const earliest = (dates) => dates.reduce((min, date) => (date < min ? date : min));
const latest = (dates) => dates.reduce((max, date) => (date > max ? date : max));

/**
 * Версии → фичи → дорожки платформ. Фича — строки одной версии с общим `title` (iOS и Android — разные строки выгрузки).
 * Версии новые сверху, «без версии» — последней; фичи — по первой вехе, дорожки — iOS, затем Android.
 */
export function groupByVersion(features, today) {
  const groups = new Map();
  for (const feature of features) {
    const timeline = featureTimeline(feature, today);
    if (!timeline) continue;
    const version = feature.version ?? NO_VERSION;
    const title = feature.title ?? feature.name;
    if (!groups.has(version)) groups.set(version, new Map());
    const byTitle = groups.get(version);
    if (!byTitle.has(title)) byTitle.set(title, []);
    byTitle.get(title).push({ feature, timeline });
  }
  return [...groups.entries()]
    .sort(([left], [right]) => compareVersions(left, right))
    .map(([version, byTitle]) => {
      const items = [...byTitle.entries()].map(([title, lanes]) => {
        lanes.sort((a, b) => osRank(a.feature.os) - osRank(b.feature.os) || a.timeline.start.localeCompare(b.timeline.start));
        return {
          title,
          lanes,
          start: earliest(lanes.map(({ timeline }) => timeline.start)),
          end: latest(lanes.map(({ timeline }) => timeline.planned?.to ?? timeline.end)),
          done: lanes.every(({ timeline }) => timeline.done),
        };
      });
      items.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title, 'ru'));
      return {
        version,
        items,
        start: earliest(items.map(({ start }) => start)),
        end: latest(items.map(({ end }) => end)),
        done: items.filter(({ done }) => done).length,
      };
    });
}

/** Строки одной платформы и строки без платформы; `null` — все строки. */
export const ofPlatform = (features, os) => (os ? features.filter((feature) => feature.os === os || !feature.os) : features);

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
  for (const group of groups) {
    if (group.start < first) first = group.start;
    if (group.end > last) last = group.end;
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

/** Шкала периода `{ from, to }` включительно: подписи месяцев — с месяца начала периода. */
export function rangeDomain(range) {
  const to = shiftDay(range.to, 1);
  const months = [];
  for (let month = monthStart(range.from); month < to; month = nextMonth(month)) months.push(month);
  return { from: range.from, to, months };
}

/** Фичи, чья полоска или план пересекают период; версия без таких фич пропадает. */
export function withinRange(groups, range) {
  return groups.map((group) => {
    const items = group.items.filter((item) => item.start <= range.to && item.end >= range.from);
    if (items.length === 0) return null;
    return {
      ...group,
      items,
      start: earliest(items.map(({ start }) => start)),
      end: latest(items.map(({ end }) => end)),
      done: items.filter(({ done }) => done).length,
    };
  }).filter(Boolean);
}

/** Полоса обзора: сколько фич в раскатке или в плане по неделям шкалы. */
export function rolloutLoad(groups, domain) {
  const items = groups.flatMap((group) => group.items);
  const values = [];
  for (let from = domain.from; from < domain.to; from = shiftDay(from, 7)) {
    const to = shiftDay(from, 6);
    values.push(items.filter((item) => item.start <= to && item.end >= from).length);
  }
  return values;
}
