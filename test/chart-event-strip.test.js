/* Полоса событий под графиком VOC (неделя 16–22.11, «Для аналитика»): группировка по интервалам графика и типам */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVENT_LANES, eventLanes } from '../site/js/core/calendar.js';

const days = (from, count) => Array.from({ length: count }, (_, i) => {
  const d = new Date(Date.parse(`${from}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10);
  return { from: d, to: d };
});

test('eventLanes: one lane per type in EVENT_LANES order, empty types dropped, dots by bucket with counts', () => {
  const buckets = days('2026-05-01', 10);
  const events = [
    { kind: 'incident', date: '2026-05-03', days: ['2026-05-03'] },
    { kind: 'incident', date: '2026-05-03', days: ['2026-05-02', '2026-05-03'] },
    { kind: 'anomaly', date: '2026-05-06', days: ['2026-05-04', '2026-05-05', '2026-05-06'] },
    { kind: 'release', date: '2026-05-05', days: ['2026-05-05', '2026-05-09'] },
    { kind: 'rollout', date: '2026-04-20', days: ['2026-04-20'] },
  ];
  const lanes = eventLanes(events, buckets);
  assert.deepEqual(lanes.map(({ kind }) => kind), ['anomaly', 'incident', 'release'], 'порядок EVENT_LANES; раскатка вне графика — строки нет');
  const cells = Object.fromEntries(lanes.map(({ kind, cells: list }) => [kind, list.map(({ index, count }) => [index, count])]));
  assert.deepEqual(cells.incident, [[1, 1], [2, 2]], 'две аварии 03.05: одна однодневная, другая со 02.05');
  assert.deepEqual(cells.anomaly, [[3, 1], [4, 1], [5, 1]], 'серия снижения — точка в каждый её день');
  assert.deepEqual(cells.release, [[4, 1]], 'релиз — точка в день релиза, а не в день первых оценок');
  assert.equal(EVENT_LANES.find(({ kind }) => kind === 'data-loss').label, 'Провал оценок', 'тип пропусков данных — существующий «Провал оценок»');
});

test('eventLanes: a week bucket counts a multi-day event once; days outside the buckets are ignored', () => {
  const weeks = [{ from: '2026-05-04', to: '2026-05-10' }, { from: '2026-05-11', to: '2026-05-17' }];
  const series = { kind: 'data-loss', date: '2026-05-12', days: ['2026-05-07', '2026-05-08', '2026-05-11', '2026-05-12'] };
  const early = { kind: 'data-loss', date: '2026-05-01', days: ['2026-04-30', '2026-05-01'] };
  const [lane] = eventLanes([series, early], weeks);
  assert.deepEqual(lane.cells.map(({ index, count }) => [index, count]), [[0, 1], [1, 1]], 'серия через две недели — по точке в каждой, не по дню');
  assert.deepEqual(eventLanes([], weeks), []);
  assert.deepEqual(eventLanes([series], []), []);
});
