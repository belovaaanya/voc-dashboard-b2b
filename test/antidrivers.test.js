import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildHeatmap,
  HIGHLIGHT_DAMAGE,
  HIGHLIGHT_NONE,
  HIGHLIGHT_PLAN,
  highlightHeatmap,
  planDeviation,
  rankAntidrivers,
} from '../site/js/antidrivers.js';
import { UNLABELLED } from '../site/js/breakdown.js';
import { formatImpact } from '../site/js/format.js';
import { rating } from './helpers/ratings.js';

const byOperations = (row) => row.operations;
const on = (appealDate, mark, operations) => rating({ appeal_date: appealDate, mark, operations });

test('ANTI-1 ranking SHOULD contain only negative contributions when antidrivers exist', () => {
  const previous = [on('2026-04-01', 5, ['Выписка']), on('2026-04-01', 5, ['Платежи'])];
  const current = [on('2026-05-01', 1, ['Выписка']), on('2026-05-01', 5, ['Платежи'])];

  const ranking = rankAntidrivers(previous, current, byOperations);

  assert.equal(ranking.hasAntidrivers, true);
  assert.deepEqual(ranking.items.map(({ key }) => key), ['Выписка']);
  assert.ok(ranking.items.every(({ impact }) => impact < 0));
});

test('ANTI-1 ranking SHOULD name the no-antidriver case without relabelling positive impact', () => {
  const previous = [on('2026-04-01', 4, ['Выписка']), on('2026-04-01', 4, ['Платежи'])];
  const current = [on('2026-05-01', 5, ['Выписка']), on('2026-05-01', 5, ['Платежи'])];

  const ranking = rankAntidrivers(previous, current, byOperations);

  assert.equal(ranking.hasAntidrivers, false);
  assert.equal(ranking.items.length, 2);
  assert.ok(ranking.items.every(({ impact }) => impact > 0));
});

test('ANTI-1 ranking SHOULD keep zero contributions out of the positive fallback', () => {
  const previous = [on('2026-04-01', 4, ['Выписка']), on('2026-04-01', 4, ['Платежи'])];
  const current = [on('2026-05-01', 4, ['Выписка']), on('2026-05-01', 4, ['Платежи'])];

  const ranking = rankAntidrivers(previous, current, byOperations);

  assert.equal(ranking.delta, 0);
  assert.equal(ranking.hasAntidrivers, false);
  assert.deepEqual(ranking.items, []);
});

test('ANTI-2 ranking SHOULD stay empty when either comparison period has no data', () => {
  const ranking = rankAntidrivers([], [on('2026-05-01', 2, ['Выписка'])], byOperations);

  assert.equal(ranking.delta, null);
  assert.deepEqual(ranking.items, []);
});

test('ANTI-3 heatmap SHOULD use unique ratings per key and keep empty intervals', () => {
  const rows = [
    on('2026-05-01', 5, ['Выписка', 'Платежи']),
    on('2026-05-01', 1, ['Выписка']),
    on('2026-05-03', 3, ['Платежи']),
  ];

  const heatmap = buildHeatmap(
    rows,
    { from: '2026-05-01', to: '2026-05-03' },
    'day',
    byOperations,
    ['Выписка', 'Платежи'],
  );

  assert.deepEqual(heatmap.columns.map(({ from, to }) => ({ from, to })), [
    { from: '2026-05-01', to: '2026-05-01' },
    { from: '2026-05-02', to: '2026-05-02' },
    { from: '2026-05-03', to: '2026-05-03' },
  ]);
  assert.deepEqual(heatmap.rows[0].cells.map(({ voc, mentions }) => ({ voc, mentions })), [
    { voc: 3, mentions: 2 },
    { voc: null, mentions: 0 },
    { voc: null, mentions: 0 },
  ]);
  assert.deepEqual(heatmap.rows[1].cells.map(({ voc, mentions }) => ({ voc, mentions })), [
    { voc: 5, mentions: 1 },
    { voc: null, mentions: 0 },
    { voc: 3, mentions: 1 },
  ]);
});

const plan = (min, max) => ({ channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min, max });
const heatmapOf = (vocs, damages = vocs.map(() => 0)) => ({
  rows: [{ key: 'X', cells: vocs.map((voc, index) => ({ voc, mentions: voc === null ? 0 : 1, damage: damages[index] })) }],
});

const damages = (rows, keys) =>
  buildHeatmap(rows, { from: '2026-05-01', to: '2026-05-02' }, 'day', byOperations, keys).rows.map(({ cells }) =>
    cells.map(({ damage }) => damage),
  );

test('ANTI-4 damage SHOULD be actual VOC minus VOC with the element lifted to the top mark', () => {
  const rows = [on('2026-05-01', 5, ['Выписка']), on('2026-05-01', 1, ['Выписка']), on('2026-05-01', 3, ['Платежи'])];

  const [statement, payments, registries] = damages(rows, ['Выписка', 'Платежи', 'Реестры']);

  assert.ok(Math.abs(statement[0] - (3 - 13 / 3)) < 1e-12);
  assert.ok(Math.abs(payments[0] - (3 - 11 / 3)) < 1e-12);
  assert.equal(registries[0], 0);
  assert.equal(statement[1], null);
});

test('ANTI-4 damage SHOULD lift a multi-valued rating whole and count unlabelled ratings', () => {
  const rows = [on('2026-05-01', 1, ['Выписка', 'Платежи']), on('2026-05-01', 3, [])];

  const [payments, unlabelled] = damages(rows, ['Платежи', UNLABELLED]);

  assert.equal(payments[0], 2 - 4);
  assert.equal(unlabelled[0], 2 - 3);
});

test('ANTI-4 damage SHOULD count a rating once when two operations project to one key', () => {
  const rows = [on('2026-05-01', 1, ['Выписка', 'Выписка']), on('2026-05-01', 5, ['Платежи'])];

  assert.equal(damages(rows, ['Выписка'])[0][0], 3 - 5);
});

test('ANTI-4 plan deviation SHOULD measure from the nearest bound on shown values', () => {
  const corridor = plan(4.6, 4.8);

  assert.ok(Math.abs(planDeviation(4.5, corridor) + 0.1) < 1e-9);
  assert.equal(planDeviation(4.7, corridor), 0);
  assert.equal(planDeviation(4.8049, corridor), 0);
  assert.ok(Math.abs(planDeviation(4.553, corridor) + 0.05) < 1e-9);
  assert.ok(Math.abs(planDeviation(4.9, corridor) - 0.1) < 1e-9);
  assert.equal(planDeviation(4.7, null), null);
});

test('ANTI-4 plan highlight SHOULD scale red below, green above and stay neutral inside the corridor (R-16)', () => {
  const corridor = plan(4.6, 4.8);
  const [cells] = highlightHeatmap(heatmapOf([4.2, 4.4, 4.7, 4.9, null]), HIGHLIGHT_PLAN, Array(5).fill(corridor));

  assert.deepEqual(cells.map(({ tone }) => tone), ['bad', 'bad', 'neutral', 'good', null]);
  assert.equal(cells[0].strength, 1);
  assert.ok(Math.abs(cells[1].strength - 0.5) < 1e-9);
  assert.equal(cells[3].strength, 1);
});

test('ANTI-4 plan highlight SHOULD leave a column without corridor unlit', () => {
  const [cells] = highlightHeatmap(heatmapOf([4.2, 4.2]), HIGHLIGHT_PLAN, [plan(4.6, 4.8), null]);

  assert.deepEqual(cells.map(({ tone, value }) => ({ tone, isMeasured: value !== null })), [
    { tone: 'bad', isMeasured: true },
    { tone: null, isMeasured: false },
  ]);
});

test('ANTI-4 damage highlight SHOULD grow redder with damage and leave zero unlit', () => {
  const [cells] = highlightHeatmap(heatmapOf([4, 4.5, 5, null], [-0.4, -0.1, 0, null]), HIGHLIGHT_DAMAGE);

  assert.deepEqual(cells.map(({ tone }) => tone), ['bad', 'bad', null, null]);
  assert.equal(cells[0].strength, 1);
  assert.ok(cells[1].strength < cells[0].strength);
});

test('ANTI-4 no-highlight mode SHOULD light nothing', () => {
  const [cells] = highlightHeatmap(heatmapOf([3, 5], [-1, 0]), HIGHLIGHT_NONE, [plan(4.6, 4.8), plan(4.6, 4.8)]);

  assert.ok(cells.every(({ tone }) => tone === null));
});

test('ANTI-5 impact SHOULD keep an explicit sign outside color', () => {
  assert.equal(formatImpact(0.002), '+0,002');
  assert.equal(formatImpact(-0.002), '-0,002');
  assert.equal(formatImpact(0), '0,000');
});
