/**
 * «Затяжное снижение»: наклон недельного VOC за окно в кварталах — спуск, которого не видно ни по дням, ни по
 * неделям. Почему такое правило и как оно проверено — `docs/blocks-incident-rules.md`.
 */

import { shiftDay, weekdayOf } from './dates.js';
import { benjaminiHochberg, studentTail } from './significance.js';

/** Действующие пороги календаря событий; на странице «Подбор инцидентов» — значения ползунков по умолчанию. */
export const DECLINE_WEEKS = 26;
export const DECLINE_GAP = 0.05;

export const DECLINE_ALPHA = 0.01;
/** Неделя с меньшим числом оценок не участвует: её VOC — разброс. */
export const DECLINE_MIN_WEEK_RATINGS = 30;
/** Доля недель окна с достаточным объёмом, без которой тренд не оценивается. */
export const DECLINE_MIN_COVERAGE = 0.8;
/** Тревоги с перерывом меньше стольких недель — одно затяжное снижение. */
export const DECLINE_MERGE_WEEKS = 4;
/** Последние столько недель окна должны быть ниже первых стольких же. */
export const DECLINE_EDGE_WEEKS = 4;
const CLIP = 2.5;
const MAX_AUTOCORRELATION = 0.8;
const EPSILON = 1e-9;

const sum = (values) => values.reduce((total, value) => total + value, 0);
const average = (values) => sum(values) / values.length;

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function fitLine(points) {
  const centerX = average(points.map(({ x }) => x));
  const centerY = average(points.map(({ y }) => y));
  const spreadX = sum(points.map(({ x }) => (x - centerX) ** 2));
  const slope = sum(points.map(({ x, y }) => (x - centerX) * (y - centerY))) / spreadX;
  const residuals = points.map(({ x, y }) => y - centerY - slope * (x - centerX));
  return { slope, spreadX, residuals, at: (x) => centerY + slope * (x - centerX) };
}

/* Одна провальная неделя не делает тренд: остаток дальше 2,5 обычных отклонений прижимается к этой границе */
function withoutSpikes(points) {
  const { residuals, at } = fitLine(points);
  const limit = CLIP * 1.4826 * median(residuals.map(Math.abs));
  return points.map(({ x }, index) => ({ x, y: at(x) + Math.max(-limit, Math.min(limit, residuals[index])) }));
}

/*
  Соседние недели похожи: без поправки на это ошибка наклона занижена. На остатках линии короткого ряда сама оценка
  похожести занижена примерно на (2 + 4r) / n — прибавляем
*/
function autocorrelation(residuals) {
  const total = sum(residuals.map((value) => value ** 2));
  if (total < EPSILON) return 0;
  const measured = sum(residuals.slice(1).map((value, index) => value * residuals[index])) / total;
  return Math.min(MAX_AUTOCORRELATION, Math.max(0, measured + (2 + 4 * measured) / residuals.length));
}

const mondayOf = (date) => shiftDay(date, -((weekdayOf(date) + 6) % 7));

/** Недели с полными буднями: оборванная крайняя неделя исказила бы конец тренда, а воскресенье без оценок — нет. */
export function wholeWeeks(from, to) {
  const weeks = [];
  let start = mondayOf(from) === from ? from : shiftDay(mondayOf(from), 7);
  for (; shiftDay(start, 4) <= to; start = shiftDay(start, 7)) {
    const sunday = shiftDay(start, 6);
    weeks.push({ from: start, to: sunday < to ? sunday : to });
  }
  return weeks;
}

const weekPoint = (week, x) => (week && week.n >= DECLINE_MIN_WEEK_RATINGS ? [{ x, y: week.mean }] : []);
const enoughWeeks = (points, length) => points.length >= Math.max(2 * DECLINE_EDGE_WEEKS, length * DECLINE_MIN_COVERAGE);

/** Есть ли у ряда окно с достаточным объёмом, которое кончается неделей `index`: без него «0 снижений» означало бы «не проверяли». */
export function hasDeclineWindow(series, index, weeks) {
  return index + 1 >= weeks && enoughWeeks(series.slice(index + 1 - weeks, index + 1).flatMap(weekPoint), weeks);
}

/** Тренд окна: `decline` — на сколько баллов линия опустилась от первой недели к последней, `p` — случайность спуска. */
export function declineOf(span) {
  const raw = span.flatMap(weekPoint);
  if (!enoughWeeks(raw, span.length)) return null;
  const points = withoutSpikes(raw);
  const line = fitLine(points);
  const decline = -line.slope * (span.length - 1);
  const variance = sum(line.residuals.map((value) => value ** 2)) / (points.length - 2);
  const correlation = autocorrelation(line.residuals);
  const error = Math.sqrt((variance / line.spreadX) * ((1 + correlation) / (1 - correlation)));
  const p = error < EPSILON ? (decline > EPSILON ? 0 : 1) : studentTail(-line.slope / error, points.length - 2);
  const lower = median(raw.slice(-DECLINE_EDGE_WEEKS).map(({ y }) => y)) < median(raw.slice(0, DECLINE_EDGE_WEEKS).map(({ y }) => y));
  return { decline, p, lower };
}

const onScale = (voc) => Math.min(5, Math.max(1, voc));

/** Линия тренда всего спуска: значения в первую и последнюю неделю. У края шкалы прямая выходит за неё, VOC — нет. */
export function trendEnds(span) {
  const line = fitLine(withoutSpikes(span.flatMap(weekPoint)));
  return { start: onScale(line.at(0)), end: onScale(line.at(span.length - 1)) };
}

/**
 * Вердикты рядов по неделям: для каждой недели — тренд окна, которое ею кончается, или `null`, если окна ещё нет.
 * Поправка Бенджамини — Хохберга — на все ряды, проверенные в ту же неделю, как у «Крит. снижения».
 */
export function declineVerdictsAcross(seriesList, { weeks, minDecline }) {
  const length = Math.max(0, ...seriesList.map((series) => series.length));
  const verdicts = seriesList.map(() => []);
  for (let index = 0; index < length; index += 1) {
    const tests = seriesList.map((series) => (index + 1 < weeks ? null : declineOf(series.slice(index + 1 - weeks, index + 1))));
    const threshold = benjaminiHochberg(tests.filter(Boolean).map(({ p }) => p), DECLINE_ALPHA);
    tests.forEach((test, at) => {
      /* Без оценок в саму неделю спуск не продолжается: иначе событие тянулось бы за последние оценки разреза */
      verdicts[at].push(test && { ...test, declining: weekPoint(seriesList[at][index]).length > 0 && test.lower && test.decline >= minDecline - EPSILON && test.p <= threshold });
    });
  }
  return verdicts;
}

/** Тревоги подряд — одно событие: `first` и `last` — номера недель первой и последней тревоги. */
export function declineRuns(verdicts) {
  const runs = [];
  verdicts.forEach((verdict, index) => {
    if (!verdict?.declining) return;
    const run = runs.at(-1);
    if (run && index - run.last <= DECLINE_MERGE_WEEKS) run.last = index;
    else runs.push({ first: index, last: index });
  });
  return runs;
}
