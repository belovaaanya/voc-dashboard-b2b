/** J-100: тренд VOC на карточках — три периода одного вида; произвольный диапазон тренда не имеет. */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FakeElement, installFakeDocument } from './fake-dom.js';
import { customPeriod, resolvePreset, trendPeriods } from '../site/js/period.js';
import { createSelector } from '../site/js/selection.js';

installFakeDocument();
const { trendNode, trendSeries } = await import('../site/js/blocks/voc-trend.js');

const windowOf = (period) => trendPeriods(period)?.periods.map(({ from, to }) => `${from} ${to}`);

test('J-100 месяц: август, сентябрь, октябрь; неполный текущий — как есть, предыдущие целиком', () => {
  assert.deepEqual(windowOf(resolvePreset('previous-month', '2026-11-05')), ['2026-08-01 2026-08-31', '2026-09-01 2026-09-30', '2026-10-01 2026-10-31']);
  assert.deepEqual(windowOf(resolvePreset('month', '2026-10-08')), ['2026-08-01 2026-08-31', '2026-09-01 2026-09-30', '2026-10-01 2026-10-08']);
  assert.equal(trendPeriods(customPeriod('2026-10-01', '2026-10-31')).scale, 'month', 'полный месяц из календаря — тоже месяц');
  assert.deepEqual(windowOf(customPeriod('2026-01-01', '2026-01-31')), ['2025-11-01 2025-11-30', '2025-12-01 2025-12-31', '2026-01-01 2026-01-31'], 'через год');
});

test('J-100 квартал: II, III, IV; день: этот и два предыдущих; неделя с понедельника', () => {
  assert.deepEqual(windowOf(resolvePreset('previous-quarter', '2026-10-05').from ? customPeriod('2026-10-01', '2026-12-31') : null), ['2026-04-01 2026-06-30', '2026-07-01 2026-09-30', '2026-10-01 2026-12-31']);
  assert.equal(trendPeriods(resolvePreset('quarter', '2026-11-05')).scale, 'quarter', 'неполный квартал');
  assert.deepEqual(windowOf(customPeriod('2026-03-01', '2026-03-01')), ['2026-02-27 2026-02-27', '2026-02-28 2026-02-28', '2026-03-01 2026-03-01']);
  assert.deepEqual(windowOf(customPeriod('2026-10-12', '2026-10-18')), ['2026-09-28 2026-10-04', '2026-10-05 2026-10-11', '2026-10-12 2026-10-18']);
});

test('J-100 произвольный диапазон — без тренда; positive control: границы важны', () => {
  for (const [from, to] of [['2026-10-02', '2026-10-31'], ['2026-10-01', '2026-10-30'], ['2026-10-13', '2026-10-19'], ['2026-11-01', '2027-01-31'], ['2026-10-01', '2026-11-30']]) {
    assert.equal(trendPeriods(customPeriod(from, to)), null, `${from} ${to}`);
  }
});

const rating = (date, mark, segment = 'ММБ') => ({ appeal_date: date, mark, channel: 'АБМ', segment, operations: [] });
const SEGMENT = { key: 'segment', values: (row) => [row.segment] };
const context = (rows, period = customPeriod('2026-10-01', '2026-10-31')) => ({
  period, select: createSelector({ rows, state: { channel: 'АБМ', filters: {} }, period, dimensions: [SEGMENT], reference: {} }),
});

test('J-100 ряд считается по оценкам своего периода и среза', () => {
  const rows = [rating('2026-08-10', 5), rating('2026-08-11', 3), rating('2026-09-05', 4), rating('2026-10-01', 2), rating('2026-10-02', 5, 'СБ'), rating('2026-07-31', 1)];
  const all = trendSeries(context(rows), {});
  assert.equal(all.title, 'VOC за три месяца');
  assert.deepEqual(all.points.map(({ label, value, count }) => [label, value, count]), [['авг 26', 4, 2], ['сен 26', 4, 1], ['окт 26', 3.5, 2]]);
  assert.deepEqual(trendSeries(context(rows), {}, (row) => row.segment === 'ММБ').points.at(-1).value, 2, 'сегмент отбирается из среза окна');
  assert.equal(trendSeries(context(rows, customPeriod('2026-10-02', '2026-10-20')), {}), null, 'произвольный диапазон');
});

test('J-102 тренд только при оценках во всех трёх периодах; positive control: третий период возвращает его', () => {
  const two = [rating('2026-08-10', 5), rating('2026-10-01', 2)];
  assert.equal(trendSeries(context(two), {}), null, 'пропущен средний период');
  assert.equal(trendSeries(context([rating('2026-09-10', 5), rating('2026-10-01', 2)]), {}), null, 'пропущен первый период');
  assert.equal(trendSeries(context([rating('2026-08-10', 5), rating('2026-09-01', 2)]), {}), null, 'пропущен выбранный период');
  assert.equal(trendSeries(context([...two, rating('2026-09-15', 4)]), {}).points.length, 3);
});

test('J-100 цвет — последний шаг, как у дельты; значения — в подсказке и доступном имени, на карточке чисел нет', () => {
  const node = (values) => trendNode({ title: 'VOC за три месяца', points: values.map((value, index) => ({ label: `п${index}`, value, count: 5 })) });
  const tone = (values) => node(values).children[0].getAttribute('class');
  assert.match(tone([4.5, 4.9, 4.7]), /tone--negative/, 'итог выше начала, но последний шаг вниз');
  assert.match(tone([4.7, 4.1, 4.5]), /tone--positive/, 'итог ниже начала, но последний шаг вверх');
  assert.match(tone([4.1, 4.701, 4.699]), /tone--neutral/, 'на экране 4,70 и 4,70 — без изменения');
  const sample = node([4.5, 4.6, 4.7]);
  assert.ok(sample instanceof FakeElement);
  assert.match(sample.getAttribute('aria-label'), /VOC за три месяца: п0: 4,50, 5\sоценок; п1: 4,60, 5\sоценок; п2: 4,70, 5\sоценок/);
  assert.equal(sample.textContent.trim(), '', 'чисел на карточке нет');
});
