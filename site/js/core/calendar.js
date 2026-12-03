/** События «Календаря событий» (R-43 – R-45); методика — `docs/calc-core.md`, «События календаря». */

import { ABOVE, BELOW, VOC_METRIC, compareAnomalies, isWorkingDay, workingDays } from './anomalies.js';
import { numberedVersionKey, splitVersionKey, versionKey } from './antidrivers.js';
import { earliestDate, daysBetween, shiftDay } from './dates.js';
import { UNLABELLED } from './breakdown.js';
import { DIMENSIONS, osName } from './dimensions.js';
import { formatCompactDuration, plural } from './format.js';
import { accidentId, incidentSpan, isRetailIncident } from './incident-events.js';
import { COMPLAINT_SUBJECT, CRITICAL, NEGATIVE, NEUTRAL, POSITIVE, anomalySubject } from './insights.js';

export const ANOMALY_EVENT = 'anomaly';
export const ROLLOUT_EVENT = 'rollout';
export const INCIDENT_EVENT = 'incident';
/* Аварии из incidents и расчётные инциденты — разные виды. */
export const SUSTAINED_EVENT = 'sustained-incident';
/* Спуск недельного VOC разреза за полгода: по дням и неделям его не видно */
export const LONG_DECLINE_EVENT = 'long-decline';
/* J-138: новый срез — впервые пришли оценки по триггеру, роли, сегменту или продукту; версии с J-191 — у релизов */
export const NEW_SLICE_EVENT = 'new-slice';
/* J-191: релиз версии АБМ — дата релиза из листа раскаток против даты первых оценок по версии */
export const RELEASE_EVENT = 'release';
/* J-191: пропажа данных — разрез с регулярным потоком оценок перестал их получать или получает в разы меньше */
export const DATA_LOSS_EVENT = 'data-loss';
/* Через сколько дней после релиза отсутствие оценок по версии — уже не «ещё не дошли», а сигнал */
export const RELEASE_LAG_DAYS = 3;

/* Цвет события — тон точки и тега; красный и зелёный — тоны негатива и позитива каркаса */
export const RED = 'negative';
export const ORANGE = 'orange';
export const YELLOW = 'yellow';
export const PURPLE = 'purple';
export const GREEN = 'positive';
/* J-191: проблема со сбором оценок — пропажа данных и релиз без оценок или с задержкой */
export const DATA_TONE = 'data-loss';
export const DECLINE_TONE = 'long-decline';

const WORKING_DAY_FORMS = ['рабочий день', 'рабочих дня', 'рабочих дней'];

export function workingDaysCaption(count) {
  return `${count}\u00a0${plural(count, WORKING_DAY_FORMS)}`;
}


/** Тип события по правилу заказчика (R-43, R-51): подпись тега и цвет; у роста числа оценок типа нет — `null`. */
export function eventType(event) {
  if (event.kind === SUSTAINED_EVENT) return { label: `Инцидент ${event.streak}\u00a0дн`, color: RED };
  if (event.kind === LONG_DECLINE_EVENT) return { label: `Затяжное снижение ${event.weeks}\u00a0нед`, color: DECLINE_TONE };
  if (event.kind === INCIDENT_EVENT) {
    const duration = formatCompactDuration(event.duration_seconds);
    return { label: duration ? `Авария ${duration}` : 'Авария', color: 'accident' };
  }
  if (event.kind === ROLLOUT_EVENT) {
    const channel = event.channel ?? event.shownChannel;
    return { label: channel ? `Раскатка ${channel}` : 'Раскатка', color: 'neutral' };
  }
  if (event.kind === NEW_SLICE_EVENT) return { label: 'Новый срез', color: PURPLE };
  if (event.kind === DATA_LOSS_EVENT) return { label: event.streak > 1 ? `Провал оценок ${event.streak}\u00a0дн` : 'Провал оценок', color: DATA_TONE };
  if (event.kind === RELEASE_EVENT) {
    if (event.status === 'missing') return { label: 'Релиз без оценок', color: DATA_TONE };
    if (event.status === 'late') return { label: `Релиз: оценки через ${event.lag}\u00a0дн`, color: DATA_TONE };
    return { label: 'Релиз АБМ', color: 'neutral' };
  }
  if (event.calendar) {
    const color = { above: 'mint', in: 'yellow', below: RED }[event.planStatus] ?? ORANGE;
    /* Правка к 1.4.20: серия дней канала ниже плана — одна строка с числом дней */
    if (event.rule === 'plan' && event.streak > 1) return { label: `Снижение VOC ниже плана · ${event.streak}\u00a0дн`, color };
    return { label: event.planStatus === 'below' ? 'Снижение VOC ниже плана' : 'Снижение VOC', color };
  }
  if (event.metric === VOC_METRIC) {
    if (event.direction === ABOVE) return { label: 'Рост VOC', color: GREEN };
    if (event.severity !== CRITICAL) return { label: 'Снижение VOC', color: ORANGE };
    const days = event.belowPlanDays ?? 1;
    return { label: days > 1 ? `Снижение ниже плана ${workingDaysCaption(days)}` : 'Снижение VOC ниже плана', color: RED };
  }
  if (anomalySubject(event) === COMPLAINT_SUBJECT) {
    return event.direction === ABOVE ? { label: 'Рост жалоб', color: ORANGE } : { label: 'Снижение жалоб', color: GREEN };
  }
  return event.direction === BELOW ? { label: 'Снижение кол-ва оценок', color: YELLOW } : null;
}

/* Номер рабочего дня от общей точки отсчёта: по нему дни одной серии получают одно начало */
function workingIndexer(dates, isWorkday) {
  const sorted = [...dates].sort();
  if (!sorted.length) return () => 0;
  const days = workingDays(sorted[0], sorted.at(-1)).filter(isWorkday);
  const index = new Map(days.map((day, position) => [day, position]));
  return (date) => index.get(date);
}

function workingDaysBack(date, count, isWorkday) {
  const days = [];
  for (let day = date; days.length < count; day = shiftDay(day, -1)) {
    if (isWorkday(day)) days.unshift(day);
  }
  return days;
}

/**
 * Серия снижений одной строкой (R-44): узнаётся по началу «дата − (streak − 1)», поэтому скрытый день-копия её не рвёт.
 * `isWorkday` — те же рабочие дни, по которым считалась серия: у календаря праздник не рабочий и серию не рвёт.
 */
export function collapseSeries(anomalies, period, isWorkday = isWorkingDay) {
  const indexOf = workingIndexer(anomalies.map(({ date }) => date), isWorkday);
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
    const days = workingDaysBack(last.date, last.streak, isWorkday);
    /* Серия целиком — для карточки над графиком: оценки отмеченных дней, их VOC и падение к средней окна */
    const seriesRatings = members.reduce((sum, { ratings }) => sum + (ratings ?? 0), 0);
    const weighted = (value) => (seriesRatings ? members.reduce((sum, member) => sum + value(member) * (member.ratings ?? 0), 0) / seriesRatings : null);
    return [{
      ...last,
      seriesRatings,
      seriesDays: members.map(({ date }) => date),
      seriesVoc: weighted(({ value }) => value ?? 0),
      seriesDelta: weighted(({ delta }) => delta ?? 0),
      /* По дням — для вклада в VOC канала за дни, видимые на графике (серия может начаться до периода) */
      seriesByDay: members.map(({ date, ratings, value, delta }) => ({ date, ratings: ratings ?? 0, voc: value ?? null, gap: -(delta ?? 0) })),
      kind: ANOMALY_EVENT,
      from: days[0],
      days,
      belowPlanDays: belowPlanRun(members),
      startsBeforePeriod: days[0] < period.from,
    }];
  });
}

/* Дни ниже плана подряд до последнего дня; скрытая копия между днями ниже плана счёт не рвёт */
function belowPlanRun(members) {
  const last = members.at(-1);
  let earliest = null;
  for (let index = members.length - 1; index >= 0 && members[index].severity === CRITICAL; index -= 1) earliest = members[index];
  return earliest ? last.streak - earliest.streak + 1 : 0;
}

/** Номер версии покомпонентно: «16.2» новее «13.15.3», суффикс сборки («16.2.0 (1234)») не мешает; без числа в начале — `null`. */
export function versionParts(version) {
  const match = String(version ?? '').trim().match(/^\d+(\.\d+)*/);
  return match ? match[0].split('.').map(Number) : null;
}

/* Версия, с которой сравнивают: хотя бы столько оценок за всю историю или строка релиза — случайная оценка бета-сборки «99.0» не прячет релизы ОС */
export const RELEASE_BASELINE_RATINGS = 5;

export function compareVersions(left, right) {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

/*
  J-191: версия без строки релиза — релиз, только если она новее всех версий своей ОС, у которых оценки были раньше.
  Старая версия, впервые давшая оценку (у кого-то ещё стоит сборка 2023 года), — не релиз; нечисловой номер — тоже
*/
function newerThanSeen(key, first, versions, baseline) {
  const { os, version } = splitVersionKey(key);
  const parts = versionParts(version);
  if (!parts) return false;
  for (const [other, { first: otherFirst }] of versions) {
    if (other === key || otherFirst >= first || !baseline.has(other)) continue;
    const seen = splitVersionKey(other);
    const seenParts = seen.os === os ? versionParts(seen.version) : null;
    if (seenParts && compareVersions(parts, seenParts) <= 0) return false;
  }
  return true;
}

/* ОС ключа версии «iOS 15.1.1»: подписи ОС — одно слово (iOS, Android) */
const versionOs = (key) => splitVersionKey(key).os;

const isRelease = (item) => Boolean(String(item.app_version ?? '').trim());

/** J-22: раскатки текущего/всех каналов; аварии любых каналов, пересекающие период. Раскатка с версией — релиз (J-191). */
export function channelEvents(reference, { channel, period }) {
  const inScope = (item) => (item.channel === null || item.channel === channel) && item.date >= period.from && item.date <= period.to;
  const rollouts = (reference?.rollouts ?? []).filter((item) => inScope(item) && !isRelease(item)).map((item) => ({
    /* `shownChannel` — канал ленты: раскатка «на все каналы» подписана им, как чип («Раскатка НИБ») */
    kind: ROLLOUT_EVENT, date: item.date, from: item.date, days: [item.date], channel: item.channel, shownChannel: channel ?? null,
    users: item.users, feature: item.feature ?? null, tone: NEUTRAL, severity: null,
    app_version: item.app_version ?? null, os: item.os ?? null,
  }));
  const incidents = (reference?.incidents ?? []).flatMap((item) => {
    if (isRetailIncident(item)) return [];
    const span = incidentSpan(item);
    if (!span || span.to < period.from || span.from > period.to) return [];
    return [{
      ...span, kind: INCIDENT_EVENT, id: accidentId(item),
      /* Focus остаётся внутри периода; детализация получает все фактические дни. */
      date: span.to > period.to ? period.to : span.to, channel: item.channel,
      effect: item.effect, description: item.description ?? null, tone: NEGATIVE, severity: CRITICAL,
      product: item.product ?? null,
    }];
  });
  return [...incidents, ...rollouts];
}

/*
  Первый день и оценки с ним до конца периода: по ним «Релиз АБМ» видит, когда версия появилась.
  Первый день ищется по всей переданной истории, в том числе после периода: релиз, оценки по которому пришли после
  конца периода, — не «без оценок»
*/
function firstSeen(rows, values, period) {
  const seen = new Map();
  for (const row of rows) {
    const date = row.appeal_date;
    if (typeof date !== 'string') continue;
    for (const key of new Set(values(row))) {
      if (!key) continue;
      const found = seen.get(key) ?? { first: date, ids: new Set(), sum: 0 };
      if (date < found.first) found.first = date;
      if (date >= period.from && date <= period.to && !found.ids.has(row.voc_ccode)) {
        found.ids.add(row.voc_ccode);
        found.sum += row.mark;
      }
      seen.set(key, found);
    }
  }
  return seen;
}

/* J-138: новый срез — триггер, роль, сегмент или продукт; версии приложения с J-191 — в «Релизах АБМ» */
const NEW_SLICE_CUTS = ['trigger', 'role', 'segment', 'product'].map((key) => DIMENSIONS.find((dimension) => dimension.key === key));

/* Новый срез — когда по новому значению пошёл поток: в один день от стольких уникальных оценок (порог предложила заказчик) */
export const NEW_SLICE_MIN_DAILY = 5;

/* Служебные значения-заглушки разреза — не новые срезы: так подписаны оценки без сопоставления, сегмента, разметки */
const PLACEHOLDERS = new Set([UNLABELLED, 'Без сопоставления', 'Без сегмента']);

/*
  Значение, которого раньше не было, считается новым срезом, когда по нему пошёл поток: первый день с
  `NEW_SLICE_MIN_DAILY` уникальными оценками и больше, а до него — меньше этого числа оценок в сумме. Единичные
  оценки нового значения событием не считаются. Значение из первого дня всей истории среза — не новое: раньше
  данных просто нет. Оценки и VOC в строке — с дня потока до конца периода
*/
export function detectNewSlices({ rows, reference, period }) {
  const start = earliestDate(rows);
  if (!start) return [];
  const events = [];
  for (const { key: dimension, values } of NEW_SLICE_CUTS) {
    const byKey = new Map();
    for (const row of rows) {
      const date = row.appeal_date;
      if (typeof date !== 'string' || date > period.to) continue;
      for (const key of new Set(values(row, reference))) {
        if (!key || PLACEHOLDERS.has(key)) continue;
        if (!byKey.has(key)) byKey.set(key, new Map());
        const days = byKey.get(key);
        if (!days.has(date)) days.set(date, new Map());
        if (!days.get(date).has(row.voc_ccode)) days.get(date).set(row.voc_ccode, row.mark);
      }
    }
    for (const [key, days] of byKey) {
      const dates = [...days.keys()].sort();
      if (dates[0] <= start) continue;
      let before = 0;
      const flow = dates.find((date) => {
        if (days.get(date).size >= NEW_SLICE_MIN_DAILY) return true;
        before += days.get(date).size;
        return false;
      });
      if (!flow || flow < period.from || before >= NEW_SLICE_MIN_DAILY) continue;
      const marks = new Map();
      for (const date of dates) if (date >= flow) for (const [code, mark] of days.get(date)) marks.set(code, mark);
      const total = [...marks.values()].reduce((sum, mark) => sum + mark, 0);
      events.push({
        kind: NEW_SLICE_EVENT, dimension, key, date: flow, from: flow, days: [flow], first: dates[0],
        ratings: marks.size, dayRatings: days.get(flow).size, value: total / marks.size, tone: NEUTRAL, severity: null,
      });
    }
  }
  return events;
}

/* Ключ версии из листа раскаток — как у строки тепловой карты (J-128): «iOS 15.1.1»; без ОС — только номер */
function releaseVersion(item) {
  const os = osName(item.os);
  const version = versionKey(item.app_version);
  return { os, version, key: os ? `${os} ${version}` : version };
}

/*
  J-191: «Релизы АБМ». Релиз — строка листа раскаток с версией приложения (и ОС). Рядом — первый день оценок по
  этой версии в канале: по нему видно релиз, по которому оценки не пришли или пришли с задержкой. Версия, по
  которой оценки появились в периоде, а строки релиза нет, — тоже релиз, без даты релиза.
  Оценки — все оценки канала без фильтров шапки: сбор оценок по версии от сегмента или триггера не зависит.
  Фильтр ОС шапки оставляет релизы своей ОС
*/
export function detectReleases({ allRows = [], reference, period, channel, filters = {}, dataEnd }) {
  const rows = allRows.filter((row) => !channel || row.channel === channel);
  const start = earliestDate(rows);
  const versions = firstSeen(rows, (row) => [numberedVersionKey(row)], period);
  const osFilter = filters.os?.length ? new Set(filters.os) : null;
  const shown = (os) => !osFilter || !os || osFilter.has(os);
  const inPeriod = (date) => Boolean(date) && date >= period.from && date <= period.to;
  const matched = new Set();
  const events = [];
  /* Повтор строки одной версии (поэтапная раскатка, строка на каждый канал) — один релиз с самой ранней датой */
  const releases = new Map();
  for (const item of reference?.rollouts ?? []) {
    if (!isRelease(item) || (item.channel !== null && item.channel !== channel)) continue;
    const version = releaseVersion(item);
    const known = releases.get(version.key);
    if (!known) releases.set(version.key, { ...version, item, features: new Set(item.feature ? [item.feature] : []) });
    else {
      if (item.feature) known.features.add(item.feature);
      if (item.date < known.item.date) known.item = { ...item, users: item.users ?? known.item.users };
    }
  }
  for (const { os, version, key, item, features } of releases.values()) {
    /* Без ОС в строке — версия обеих платформ; фильтр ОС шапки оставляет свою */
    const keys = os ? [key] : [...versions.keys()].filter((candidate) => candidate.endsWith(` ${version}`) && shown(versionOs(candidate)));
    keys.forEach((candidate) => matched.add(candidate));
    const found = keys.map((candidate) => versions.get(candidate)).filter(Boolean);
    const first = found.length ? found.reduce((min, { first: date }) => (date < min ? date : min), found[0].first) : null;
    if (!shown(os) || !(inPeriod(item.date) || inPeriod(first))) continue;
    const ids = new Set(found.flatMap(({ ids: codes }) => [...codes]));
    const sum = found.reduce((total, { sum: marks }) => total + marks, 0);
    events.push(releaseEvent({
      key, os, app_version: item.app_version, feature: features.size ? [...features].join(', ') : null, users: item.users ?? null, channel: item.channel,
      releaseDate: item.date, first, fromHistoryStart: Boolean(first) && first <= start, ratings: ids.size, sum, dataEnd,
    }));
  }
  /* С чем сравнивать новую версию: версии с релизом в листе и версии с заметным числом оценок за всю историю */
  const totals = new Map();
  for (const row of rows) {
    const key = numberedVersionKey(row);
    if (key) (totals.get(key) ?? totals.set(key, new Set()).get(key)).add(row.voc_ccode);
  }
  const baseline = new Set([...matched, ...[...totals].filter(([, codes]) => codes.size >= RELEASE_BASELINE_RATINGS).map(([key]) => key)]);
  for (const [key, { first, ids, sum }] of versions) {
    const os = versionOs(key);
    if (matched.has(key) || first <= start || !inPeriod(first) || !ids.size || !shown(os) || !newerThanSeen(key, first, versions, baseline)) continue;
    events.push(releaseEvent({ key, os, app_version: splitVersionKey(key).version, channel, releaseDate: null, first, ratings: ids.size, sum, dataEnd }));
  }
  return events;
}

function releaseEvent({ releaseDate, first, ratings, sum, dataEnd, fromHistoryStart = false, ...item }) {
  const lag = releaseDate && first && !fromHistoryStart ? daysBetween(releaseDate, first) : null;
  const waited = releaseDate && dataEnd ? daysBetween(releaseDate, dataEnd) : 0;
  const status = !releaseDate ? 'no-date'
    : !first ? (waited >= RELEASE_LAG_DAYS ? 'missing' : 'pending')
      : fromHistoryStart ? 'ok'
        : lag > RELEASE_LAG_DAYS ? 'late' : lag < 0 ? 'early' : 'ok';
  const date = releaseDate ?? first;
  const days = [...new Set([releaseDate, first].filter(Boolean))].sort();
  return {
    ...item, kind: RELEASE_EVENT, dimension: 'app_version', date, from: date, days, releaseDate, firstDate: first,
    fromHistoryStart, lag, waited, status, ratings, value: ratings ? sum / ratings : null,
    tone: status === 'missing' || status === 'late' ? NEGATIVE : NEUTRAL, severity: null,
  };
}

/*
  Порядок и цвет типов событий — один на ленту календаря и полосу событий под графиком (J-269, неделя 16–22.11):
  сначала то, что считается из оценок, потом внешние события. Цвет — тон иконки типа
*/
/*
  Порядок строк полосы (неделя 16–22.11): сверху то, что бьёт по VOC, — снижение, авария, инцидент; затем внешние
  изменения — релиз и раскатка рядом; новый срез; провал оценок — про сбор, а не про VOC, — внизу.
  `sizeBy`: у снижения и аварии точка — сила события, у остальных — число событий интервала. `hint` — что это и зачем,
  простой фразой (неделя 16–22.11: руководителям было непонятно, что такое «Провал оценок» и точки под графиком)
*/
export const EVENT_LANES = [
  { kind: ANOMALY_EVENT, label: 'Крит. снижение VOC', tone: 'negative', sizeBy: 'strength',
    hint: 'VOC канала за день ниже плана или VOC разреза резко ниже его обычного уровня — стоит проверить, что случилось в этот день' },
  { kind: INCIDENT_EVENT, label: 'Авария', tone: 'orange', sizeBy: 'strength',
    hint: 'Сбой сервиса из листа аварий — в эти дни он мог тянуть VOC вниз' },
  { kind: SUSTAINED_EVENT, label: 'Инцидент', tone: 'incident', sizeBy: 'count',
    hint: 'Частый триггер несколько рабочих дней ниже плана — затяжная проблема, а не разовый провал' },
  { kind: LONG_DECLINE_EVENT, label: 'Затяжное снижение', tone: DECLINE_TONE, sizeBy: 'count',
    hint: 'VOC разреза за полгода опустился — по отдельным дням и неделям это легко пропустить' },
  { kind: RELEASE_EVENT, label: 'Релизы АБМ', tone: 'positive', sizeBy: 'count',
    hint: 'Вышла версия приложения — видно, когда по ней пришли оценки; VOC до и после можно сравнить' },
  { kind: ROLLOUT_EVENT, label: 'Раскатка', tone: 'neutral', sizeBy: 'count',
    hint: 'Фича включена части пользователей — сравните VOC до и после' },
  { kind: NEW_SLICE_EVENT, label: 'Новый срез', tone: 'purple', sizeBy: 'count',
    hint: 'Появился триггер, роль, сегмент или продукт, которого раньше не было, — истории для сравнения у него нет' },
  { kind: DATA_LOSS_EVENT, label: 'Провал оценок', tone: 'data-loss', sizeBy: 'count',
    hint: 'Оценок пришло в разы меньше обычного — сбор мог оборваться, VOC в эти дни ненадёжен' },
];

/** Что значит тип и зачем он на дашборде — одна фраза для подсказок чипа, группы ленты, полосы и окна «Типы событий». */
export const eventHint = (kind) => EVENT_LANES.find((lane) => lane.kind === kind)?.hint ?? '';

/* Событие одного дня — релиз, раскатка, новый срез: точка в день события; у серий и аварий — каждый их день */
const POINT_KINDS = new Set([RELEASE_EVENT, ROLLOUT_EVENT, NEW_SLICE_EVENT]);
const laneDays = (event) => (POINT_KINDS.has(event.kind) ? [event.date] : event.days ?? [event.date]);

/**
 * Полоса событий под графиком: для каждого типа — интервалы графика (`buckets`: `{ from, to }` подряд) с числом
 * событий, которые захватывают хотя бы один день интервала. Событие считается в интервале один раз, даже если
 * занимает в нём несколько дней. Типы без событий в интервалах графика не попадают; порядок — `EVENT_LANES`.
 */
/** Номер интервала графика (`{ from, to }` подряд, по возрастанию), в который попадает день; `-1` — вне графика. */
export function bucketIndex(buckets, day) {
  let low = 0;
  let high = buckets.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (day < buckets[middle].from) high = middle - 1;
    else if (day > buckets[middle].to) low = middle + 1;
    else return middle;
  }
  return -1;
}

/**
 * `rows` — оценки среза графика: по ним сила снижения (вклад в VOC канала, `eventImpact`). У строк `sizeBy: 'strength'`
 * в клетке — `strength` (самое сильное событие интервала) и `level` 1–3; у остальных `level` — по числу событий.
 */
export function eventLanes(events, buckets, rows = []) {
  if (!buckets.length) return [];
  const indexOf = (day) => bucketIndex(buckets, day);
  return EVENT_LANES.flatMap((lane) => {
    const cells = new Map();
    for (const event of events) {
      if (event.kind !== lane.kind) continue;
      for (const index of new Set(laneDays(event).map(indexOf).filter((index) => index >= 0))) {
        const cell = cells.get(index) ?? { index, count: 0, events: [] };
        cell.count += 1;
        cell.events.push(event);
        cells.set(index, cell);
      }
    }
    for (const cell of cells.values()) {
      if (lane.sizeBy === 'strength') {
        cell.strength = Math.max(0, ...cell.events.map((event) => eventStrength(event, rows)));
        cell.level = strengthLevel(lane.kind, cell.strength);
      } else cell.level = countLevel(cell.count);
    }
    return cells.size ? [{ ...lane, cells: [...cells.values()].sort((left, right) => left.index - right.index) }] : [];
  });
}

/*
  Сила точки полосы (неделя 16–22.11). Снижение — вклад в VOC канала (`eventImpact`: падение × доля оценок разреза),
  меньше 30 оценок — ноль, самая мелкая точка. Авария — доля затронутых × длительность в часах; в источнике доля шагом
  10 %: 0 (на экране «<10 %») считается как 5 %, пустая — так же; доля вне 0–100 % — ошибка источника, сила ноль.
  Без длительности — час. Пороги делят реальные события примерно на половину мелких и десятую часть крупных
*/
const UNSTATED_SHARE = 0.05;
const STRENGTH_STEPS = { [ANOMALY_EVENT]: [0.02, 0.08], [INCIDENT_EVENT]: [0.1, 0.5] };

export function eventStrength(event, rows = []) {
  if (event.kind === ANOMALY_EVENT) return eventImpact(event, rows)?.impact ?? 0;
  if (event.kind !== INCIDENT_EVENT) return 0;
  const { effect } = event;
  if (Number.isFinite(effect) && (effect < 0 || effect > 1)) return 0;
  const share = effect ? effect : UNSTATED_SHARE;
  const hours = Number.isFinite(event.duration_seconds) && event.duration_seconds > 0 ? event.duration_seconds / 3600 : 1;
  return share * hours;
}

const strengthLevel = (kind, strength) => 1 + STRENGTH_STEPS[kind].filter((step) => strength >= step).length;
const countLevel = (count) => (count >= 4 ? 3 : count >= 2 ? 2 : 1);

export function coversDay(event, focus) {
  return event.days.includes(focus);
}

/* «Влияние» (R-45): аварии, ниже плана, негатив, позитив, раскатки, нейтральное */
function influenceRank(event) {
  if (event.kind === INCIDENT_EVENT) return 0;
  if (event.kind === ROLLOUT_EVENT) return 4;
  if (event.kind === NEW_SLICE_EVENT) return 5;
  if (event.kind === RELEASE_EVENT) return 4;
  if (event.kind === DATA_LOSS_EVENT) return 1;
  if (event.severity === CRITICAL) return 1;
  return { [NEGATIVE]: 2, [POSITIVE]: 3, [NEUTRAL]: 5 }[event.tone];
}

function withinRank(left, right) {
  /* В одном ранге бывают разные виды (релиз и раскатка, пропажа и снижение): правило вида сравнивает только свой вид */
  if (left.kind !== right.kind && [RELEASE_EVENT, ROLLOUT_EVENT, DATA_LOSS_EVENT].some((kind) => kind === left.kind || kind === right.kind)) {
    return KIND_ORDER[left.kind] - KIND_ORDER[right.kind];
  }
  if (left.kind === INCIDENT_EVENT) return right.effect - left.effect;
  if (left.kind === ROLLOUT_EVENT) return right.users - left.users;
  if (left.kind === RELEASE_EVENT) return String(left.key).localeCompare(String(right.key), 'ru');
  if (left.kind === DATA_LOSS_EVENT) return right.before - left.before || String(left.key).localeCompare(String(right.key), 'ru');
  if (left.kind === NEW_SLICE_EVENT) return right.ratings - left.ratings || String(left.key).localeCompare(String(right.key), 'ru');
  return Math.abs(right.deviation ?? 0) - Math.abs(left.deviation ?? 0) || compareAnomalies(left, right);
}

const KIND_ORDER = { [INCIDENT_EVENT]: 0, [RELEASE_EVENT]: 1, [ROLLOUT_EVENT]: 2, [DATA_LOSS_EVENT]: 3, [ANOMALY_EVENT]: 4, [SUSTAINED_EVENT]: 5, [LONG_DECLINE_EVENT]: 6, [NEW_SLICE_EVENT]: 7 };

export function sortEvents(events, mode = 'chronology') {
  const copy = [...events];
  if (mode === 'duration') return copy.sort((left, right) =>
    right.streak - left.streak || right.date.localeCompare(left.date) || String(left.key).localeCompare(String(right.key), 'ru'));
  if (mode === 'influence') {
    return copy.sort((left, right) =>
      influenceRank(left) - influenceRank(right) || withinRank(left, right) || right.date.localeCompare(left.date));
  }
  if (mode === 'chronology') {
    return copy.sort((left, right) =>
      right.date.localeCompare(left.date) || KIND_ORDER[left.kind] - KIND_ORDER[right.kind] ||
      (left.kind === INCIDENT_EVENT ? String(right.ended_at ?? '').localeCompare(String(left.ended_at ?? '')) : 0) ||
      (left.kind === ANOMALY_EVENT ? compareAnomalies(left, right) : withinRank(left, right)));
  }
  throw new Error(`Режим сортировки не поддерживается: ${mode}`);
}

/*
  Карточки крупных событий на графике (неделя 16–22.11, «Для аналитика»): авария, крит. снижение VOC и инцидент.
  Порядок — вклад события в VOC канала (J-286): насколько VOC канала за дни события был бы выше, не будь этого
  отклонения. У снижения и инцидента — отклонение серии (от средней окна, от нижней границы плана) × доля её оценок в
  канале за те же дни: это слагаемое «изменение оценок» разложения `D-10` при неизменной структуре. Малый разрез с
  большим отклонением VOC канала не двигает. Всё — только по дням серии, видимым на графике: серия могла начаться
  до периода, а доля канала считается по его оценкам на графике. У аварии разреза нет — вклад это просадка VOC канала
  в её дни к VOC канала за остальные дни периода: верхняя оценка, просадку того же дня авария делит с другими
  причинами. Событие на меньше чем 30 оценках — не карточка, а точка полосы: на таком объёме отклонение — разброс. Вклад меньше
  0,01 балла VOC канала — тоже: в подписи двух знаков он ноль, и крупным событие не назвать
*/
const CARD_KINDS = new Set([INCIDENT_EVENT, ANOMALY_EVENT, SUSTAINED_EVENT]);
export const MAJOR_EVENT_MIN_RATINGS = 30;
export const MAJOR_EVENT_MIN_IMPACT = 0.01;

/* Оценки и сумма баллов канала по дням — один проход по оценкам среза; повтор `voc_ccode` за день — одна оценка */
const channelDaysCache = new WeakMap();
function channelDays(rows) {
  if (channelDaysCache.has(rows)) return channelDaysCache.get(rows);
  const byDay = new Map();
  for (const row of rows) {
    if (!byDay.has(row.appeal_date)) byDay.set(row.appeal_date, new Map());
    const codes = byDay.get(row.appeal_date);
    if (!codes.has(row.voc_ccode)) codes.set(row.voc_ccode, Number(row.mark));
  }
  const days = new Map([...byDay].map(([day, codes]) => {
    const marks = [...codes.values()].filter(Number.isFinite);
    return [day, { ratings: marks.length, sum: marks.reduce((total, mark) => total + mark, 0) }];
  }));
  const all = [...days.values()].reduce((total, day) => ({ ratings: total.ratings + day.ratings, sum: total.sum + day.sum }), { ratings: 0, sum: 0 });
  const result = { days, voc: all.ratings ? all.sum / all.ratings : null };
  channelDaysCache.set(rows, result);
  return result;
}

const sumOver = (days, dates, field) => dates.reduce((total, date) => total + (days.get(date)?.[field] ?? 0), 0);

/**
 * Размер события для карточки: `{ impact, ratings, gap }` — вклад в VOC канала (баллы VOC канала), оценки события
 * и отклонение, которое покажет карточка (у аварии — доля затронутых). `null` — не крупное событие.
 */
export function eventImpact(event, rows) {
  const { days, voc } = channelDays(rows);
  if (event.kind === INCIDENT_EVENT) {
    /* Доля вне 0–100 % — ошибка источника: такая авария во вклад не идёт. 0 (в источнике шаг 10 %) и пусто — идут */
    if (Number.isFinite(event.effect) && (event.effect < 0 || event.effect > 1)) return null;
    const dates = (event.days ?? [event.date]).filter((date) => days.has(date));
    const ratings = sumOver(days, dates, 'ratings');
    const all = [...days.values()].reduce((total, day) => ({ ratings: total.ratings + day.ratings, sum: total.sum + day.sum }), { ratings: 0, sum: 0 });
    const restRatings = all.ratings - ratings;
    if (ratings < MAJOR_EVENT_MIN_RATINGS || voc === null || !restRatings) return null;
    const baseline = (all.sum - sumOver(days, dates, 'sum')) / restRatings;
    return { impact: Math.max(0, baseline - sumOver(days, dates, 'sum') / ratings), ratings, gap: event.effect ?? null };
  }
  if (event.kind !== ANOMALY_EVENT && event.kind !== SUSTAINED_EVENT) return null;
  /* Отклонение вниз — положительное: падение к средней окна у снижения, отрыв от нижней границы плана у инцидента */
  const byDay = event.seriesByDay ?? [{
    date: event.date, ratings: event.ratings ?? 0, voc: event.value ?? null,
    gap: event.kind === ANOMALY_EVENT ? -(event.delta ?? 0) : event.planGap ?? 0,
  }];
  const shown = byDay.filter(({ date }) => days.has(date));
  const ratings = shown.reduce((total, day) => total + day.ratings, 0);
  const channelRatings = sumOver(days, shown.map(({ date }) => date), 'ratings');
  if (ratings < MAJOR_EVENT_MIN_RATINGS || !channelRatings) return null;
  const weighted = (field) => shown.reduce((total, day) => total + (day[field] ?? 0) * day.ratings, 0) / ratings;
  const gap = weighted('gap');
  return { impact: Math.max(0, gap) * Math.min(1, ratings / channelRatings), ratings, gap, voc: weighted('voc') };
}

/**
 * Кандидаты в карточки: крупные события, чей последний день лежит в интервалах графика, от большего вклада в VOC
 * канала; при равном — свежее. На интервал — один кандидат, с большим вкладом: карточки одной даты встали бы друг на
 * друга, а разрезы одного снижения (канал, сегмент, триггер) заняли бы весь топ. `rows` — оценки среза графика.
 * Сколько из них встанет на график, решает раскладка.
 */
export function majorEvents(events, buckets, rows = []) {
  const ranked = events.filter((event) => CARD_KINDS.has(event.kind))
    .map((event) => ({ event, index: bucketIndex(buckets, event.date), size: eventImpact(event, rows) }))
    .filter(({ index, size }) => index >= 0 && size && size.impact >= MAJOR_EVENT_MIN_IMPACT - 1e-9)
    .map(({ size, ...candidate }) => ({ ...candidate, ...size, weight: size.impact }))
    .sort((left, right) => right.weight - left.weight || right.event.date.localeCompare(left.event.date));
  const taken = new Set();
  return ranked.filter(({ index }) => !taken.has(index) && taken.add(index));
}
