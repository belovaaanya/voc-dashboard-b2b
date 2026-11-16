/* Неделя 16–22.11: крайние точки графика на шаге недели и месяца — целые интервалы; неполная — только идущий за последней датой данных */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeSeries, markPartial, wholeBucketRange } from '../site/js/core/timeseries.js';

const day = (iso, offset) => new Date(Date.parse(`${iso}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
/* Синтетика: каждый день марта–мая по 10 оценок (выбор со сдвигом захватывает конец марта) */
const rows = Array.from({ length: 92 }, (_, index) => day('2026-03-01', index))
  .flatMap((date) => Array.from({ length: 10 }, (_, n) => ({ appeal_date: date, voc_ccode: `${date}-${n}`, mark: 5 })));

test('выбор со сдвигом на ±1 день на шаге недели — крайние точки целые недели', () => {
  /* 06.04 — понедельник, 03.05 — воскресенье: ровный выбор и сдвиги на день в обе стороны */
  for (const [from, to] of [['2026-04-06', '2026-05-03'], ['2026-04-05', '2026-05-04'], ['2026-04-07', '2026-05-02']]) {
    const range = wholeBucketRange({ from, to }, 'week');
    const series = buildTimeSeries(rows.filter(({ appeal_date: d }) => d >= range.from && d <= range.to), range, 'week');
    assert.ok(series.every(({ from: start, to: end, count }) => (Date.parse(end) - Date.parse(start)) / 86400000 === 6 && count === 70),
      `${from}…${to}: ${JSON.stringify(series.map(({ from: a, to: b, count }) => [a, b, count]))}`);
  }
  assert.deepEqual(wholeBucketRange({ from: '2026-04-07', to: '2026-05-02' }, 'week'), { from: '2026-04-06', to: '2026-05-03' });
  assert.deepEqual(wholeBucketRange({ from: '2026-04-05', to: '2026-05-04' }, 'week'), { from: '2026-03-30', to: '2026-05-10' });
});

test('выбор со сдвигом на ±1 день на шаге месяца — крайние точки целые месяцы; на шаге дня — сам выбор', () => {
  assert.deepEqual(wholeBucketRange({ from: '2026-04-02', to: '2026-05-30' }, 'month'), { from: '2026-04-01', to: '2026-05-31' });
  assert.deepEqual(wholeBucketRange({ from: '2026-03-31', to: '2026-06-01' }, 'month'), { from: '2026-03-01', to: '2026-06-30' });
  const range = wholeBucketRange({ from: '2026-04-02', to: '2026-05-30' }, 'month');
  const series = buildTimeSeries(rows.filter(({ appeal_date: d }) => d >= range.from && d <= range.to), range, 'month');
  assert.deepEqual(series.map(({ count }) => count), [300, 310], 'апрель и май целиком, а не со 2-го по 30-е');
  assert.deepEqual(wholeBucketRange({ from: '2026-04-02', to: '2026-05-30' }, 'day'), { from: '2026-04-02', to: '2026-05-30' });
});

test('неполная — только точка, интервал которой ещё идёт за последней датой данных', () => {
  const range = wholeBucketRange({ from: '2026-04-06', to: '2026-05-27' }, 'week');
  const series = markPartial(buildTimeSeries(rows, range, 'week'), '2026-05-27');
  assert.deepEqual(series.filter(({ partial }) => partial).map(({ from }) => from), ['2026-05-25'], 'неделя 25.05–31.05 идёт за 27.05');
  assert.equal(series.at(-1).dataEnd, '2026-05-27');
  assert.ok(markPartial(buildTimeSeries(rows, range, 'week'), '2026-05-31').every(({ partial }) => !partial), 'positive control: данные до конца недели — неполных нет');
  assert.ok(markPartial(buildTimeSeries(rows, { from: '2026-04-01', to: '2026-04-30' }, 'month'), '2026-05-31').every(({ partial }) => !partial));
});
