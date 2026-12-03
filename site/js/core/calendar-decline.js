/** «Затяжное снижение» календаря событий: то же правило, что на странице «Подбор инцидентов», по разрезам среза. */

import { BELOW, VOC_METRIC } from './anomalies.js';
import { topTriggers } from './calendar-analysis.js';
import { LONG_DECLINE_EVENT } from './calendar.js';
import { daysBetween, earliestDate, shiftDay } from './dates.js';
import { CHANNEL_DIMENSION, DIMENSIONS, MOBILE_CHANNEL, OS_ANDROID, OS_IOS, metricSegments, osName } from './dimensions.js';
import { CRITICAL, NEGATIVE } from './insights.js';
import { DECLINE_EDGE_WEEKS, DECLINE_GAP, DECLINE_WEEKS, declineRuns, declineVerdictsAcross, trendEnds, wholeWeeks } from './long-decline.js';

const valuesOf = (key) => DIMENSIONS.find((dimension) => dimension.key === key).values;

function cutsOf(allRows, channel, reference) {
  return [
    { dimension: CHANNEL_DIMENSION, keys: [channel], values: (row) => [row.channel] },
    ...(channel === MOBILE_CHANNEL ? [{ dimension: 'os', keys: [OS_IOS, OS_ANDROID].map(osName), values: valuesOf('os') }] : []),
    { dimension: 'segment', keys: metricSegments(), values: valuesOf('segment') },
    { dimension: 'trigger', keys: topTriggers(allRows, channel, reference).map(({ key }) => key), values: valuesOf('trigger') },
  ];
}

/* Почти все коды в выгрузке одиночные: повторы внутри разреза проверяются только у остальных */
function repeatedCodes(rows) {
  const seen = new Set();
  const repeated = new Set();
  for (const { voc_ccode: code } of rows) {
    if (seen.has(code)) repeated.add(code);
    else seen.add(code);
  }
  return repeated;
}

/* Повтор `voc_ccode` за день — одна оценка, как во всех правилах календаря */
function weeklySeries(rows, weeks, cuts) {
  const series = cuts.flatMap(({ dimension, keys }) => keys.map((key) => ({ dimension, key, seen: new Set(), weeks: weeks.map(() => ({ n: 0, sum: 0 })) })));
  const byCut = cuts.map(({ dimension, values }) => ({ values, byKey: new Map(series.filter((item) => item.dimension === dimension).map((item) => [item.key, item])) }));
  const weekOf = new Map(weeks.flatMap(({ from }, index) => Array.from({ length: 7 }, (_, day) => [shiftDay(from, day), index])));
  const last = weeks.at(-1).to;
  const repeated = repeatedCodes(rows);
  for (const row of rows) {
    const index = weekOf.get(row.appeal_date);
    if (index === undefined || row.appeal_date > last) continue;
    const code = repeated.has(row.voc_ccode) ? `${row.appeal_date}|${row.voc_ccode}` : null;
    for (const { values, byKey } of byCut) {
      for (const key of new Set(values(row))) {
        const item = byKey.get(key);
        if (!item || (code && item.seen.has(code))) continue;
        if (code) item.seen.add(code);
        item.weeks[index].n += 1;
        item.weeks[index].sum += Number(row.mark);
      }
    }
  }
  return series.map(({ dimension, key, weeks: totals }) => ({ dimension, key, weeks: totals.map(({ n, sum }) => (n ? { n, mean: sum / n } : null)) }));
}

/* Под фильтром «Сегмент: ММБ» весь срез и сегмент — одни и те же оценки: остаётся первый по порядку разрезов */
function withoutCopies(series) {
  const prints = new Set();
  return series.filter(({ weeks }) => {
    const print = JSON.stringify(weeks);
    return !prints.has(print) && prints.add(print);
  });
}

/**
 * Событие стоит на последней неделе, в которую правило ещё срабатывало, и видно, если она задевает период или она — последняя целая. `from` —
 * начало спуска, `days` — недели, которые правило сравнивает с началом окна, и все недели срабатывания после них.
 */
export function detectLongDeclines({ rows, allRows = rows, reference, period, channel, dataEnd }) {
  const start = earliestDate(rows);
  if (!start || !channel) return [];
  const end = dataEnd && dataEnd < period.to ? dataEnd : period.to;
  const weeks = wholeWeeks(start, end);
  if (weeks.length < DECLINE_WEEKS) return [];
  const series = withoutCopies(weeklySeries(rows, weeks, cutsOf(allRows, channel, reference)));
  const verdicts = declineVerdictsAcross(series.map((item) => item.weeks), { weeks: DECLINE_WEEKS, minDecline: DECLINE_GAP });
  return series.flatMap(({ dimension, key, weeks: samples }, at) => declineRuns(verdicts[at]).flatMap(({ first, last }) => {
    const date = weeks[last].to;
    /* В начале месяца целой недели в периоде ещё нет: спуск, который шёл в последнюю целую неделю, не пропадает */
    if (date < period.from && last < weeks.length - 1) return [];
    const begin = first + 1 - DECLINE_WEEKS;
    const covered = samples.slice(begin, last + 1);
    const trend = trendEnds(covered);
    const daysFrom = weeks[first + 1 - DECLINE_EDGE_WEEKS].from;
    return [{
      kind: LONG_DECLINE_EVENT, channel, dimension, key, metric: VOC_METRIC, direction: BELOW,
      from: weeks[begin].from, date, days: Array.from({ length: daysBetween(daysFrom, date) + 1 }, (_, index) => shiftDay(daysFrom, index)),
      weeks: covered.length, firedAt: weeks[first].to, startVoc: trend.start, value: trend.end, delta: trend.end - trend.start,
      ratings: covered.reduce((total, week) => total + (week?.n ?? 0), 0), tone: NEGATIVE, severity: CRITICAL,
    }];
  }));
}
