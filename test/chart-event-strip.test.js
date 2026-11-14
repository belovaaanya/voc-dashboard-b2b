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

test('majorEvents: only accidents, critical drops and incidents in the chart, the biggest first', async () => {
  const { majorEvents, eventWeight } = await import('../site/js/core/calendar.js');
  const buckets = days('2026-05-01', 10);
  const events = [
    { kind: 'incident', date: '2026-05-03', effect: 0.12 },
    { kind: 'anomaly', date: '2026-05-05', delta: -0.3 },
    { kind: 'sustained-incident', date: '2026-05-08', planGap: 0.25 },
    { kind: 'release', date: '2026-05-04' },
    { kind: 'anomaly', date: '2026-04-20', delta: -0.5 },
  ];
  const picked = majorEvents(events, buckets);
  assert.deepEqual(picked.map(({ event, index }) => [event.kind, index]), [['sustained-incident', 7], ['anomaly', 4], ['incident', 2]],
    'инцидент 0,25 к плану — максимум, снижение 0,3 из 0,5, авария 12 %; релиз и событие вне графика не берутся');
  assert.equal(eventWeight({ kind: 'anomaly', delta: -0.9 }), 1, 'размер ограничен единицей');
});

test('placeCards: cards do not overlap each other or the line; no room — no card; at most the limit', async () => {
  const { placeCards } = await import('../site/js/core/chart-geometry.js');
  const card = { width: 100, height: 40 };
  const xs = [50, 80, 300, 600];
  const candidates = xs.map((_, index) => ({ index }));
  const row = placeCards(candidates, { xs, width: 700, card, rows: [-50] });
  assert.deepEqual(row.map(({ index }) => index), [0, 2, 3], 'вторая карточка легла бы на первую — её нет, событие остаётся точкой');
  assert.equal(row[0].rect.x, 0, 'карточка у края прижата внутрь');
  assert.equal(placeCards(candidates, { xs, width: 700, card, rows: [-50], limit: 2 }).length, 2);
  /* Ширина — по тексту карточки: узкие соседи встают, широкая карточка у правого края прижата внутрь */
  const sized = placeCards([{ index: 0, width: 60 }, { index: 2, width: 40 }, { index: 3, width: 200 }], { xs, width: 700, card, rows: [-50] });
  assert.deepEqual(sized.map(({ index }) => index), [0, 2, 3]);
  assert.deepEqual(sized.map(({ rect }) => rect.width), [60, 40, 200]);
  assert.equal(sized[2].rect.x, 500);
  /* Внутри области: горизонтальная линия на высоте 100 закрывает средний ряд */
  const line = [{ x: 0, y: 100 }, { x: 700, y: 100 }];
  const inside = placeCards([{ index: 2 }], { xs, line, width: 700, height: 200, card });
  assert.ok(inside.length === 1 && (inside[0].rect.y + card.height < 96 || inside[0].rect.y > 104), JSON.stringify(inside[0]?.rect));
  const blocked = placeCards([{ index: 2 }], { xs, line: [{ x: 0, y: 0 }, { x: 700, y: 50 }, { x: 0, y: 100 }, { x: 700, y: 150 }, { x: 0, y: 200 }], width: 700, height: 200, card });
  assert.deepEqual(blocked, [], 'линия проходит по всей высоте — места нет');
});
