import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildConclusion } from '../site/js/conclusions.js';
import { rating } from './helpers/ratings.js';
import { buildHeatmap } from '../site/js/antidrivers.js';
import { describeAnomaly } from '../site/js/insights.js';

const byOperations = (row) => row.operations;
const on = (date, mark, operation) => rating({ appeal_date: date, mark, operations: [operation] });

const rowsFor = (n, mark, key) => Array.from({ length: n }, () => on('2026-05-01', mark, key));
test('summary selects minimum and maximum damage over the whole slice, accounting for volume', () => {
  const rows = [...rowsFor(100, 4, 'Массовая'), ...rowsFor(1, 1, 'Редкая'), ...rowsFor(5, 5, 'Лучшая')];
  const result = buildConclusion(rows, byOperations);
  assert.deepEqual(result.positive.map(x => x.key), ['Лучшая']);
  assert.deepEqual(result.negative.map(x => x.key), ['Массовая']);
  assert.equal(result.negative[0].damage, -100 / 106);
  assert.equal(buildConclusion(rows.slice(100), byOperations).negative[0].key, 'Редкая');
});

test('summary shares heatmap damage for multi-operation ratings and unlabelled rows', () => {
  const rows = [rating({ mark: 1, operations: ['А', 'А', 'Б'] }), rating({ mark: 3, operations: [] })];
  const result = buildConclusion(rows, byOperations);
  const map = buildHeatmap(rows, { from: '2026-05-01', to: '2026-05-01' }, 'day', byOperations, ['А', 'Б', 'Без разметки']);
  for (const item of [...result.positive, ...result.negative]) {
    assert.equal(item.damage, map.rows.find(row => row.key === item.key).cells[0].damage);
  }
  assert.deepEqual(result.negative.map(x => x.key), ['А', 'Б']);
  assert.equal(result.positive[0].key, 'Без разметки');
});

test('summary handles equal damage, perfect ratings, limits and empty data without invented contrasts', () => {
  const equal = buildConclusion([...rowsFor(1, 3, 'А'), ...rowsFor(1, 3, 'Б')], byOperations);
  assert.equal(equal.equalDamage, true);
  assert.deepEqual(equal.positive, []);
  const perfect = buildConclusion([...rowsFor(1, 5, 'А'), ...rowsFor(1, 5, 'Б')], byOperations, [], 1);
  assert.equal(perfect.positive.length, 1);
  assert.deepEqual(perfect.negative, []);
  const empty = buildConclusion([], byOperations);
  assert.deepEqual(empty.positive, []);
  assert.deepEqual(empty.negative, []);
});

test('summary selects the calendar priority anomaly and preserves matched agent comments', () => {
  const make = (overrides) => describeAnomaly({ date: '2026-05-04', channel: 'АБМ', metric: 'voc', dimension: 'channel', key: 'АБМ', value: 4, direction: 'above', deviation: 3, planStatus: 'in', ...overrides });
  const neutral = make({ metric: 'frequency', value: 100 });
  const critical = make({ direction: 'below', planStatus: 'below', importance: 'high', comment: 'Тестовый комментарий' });
  const events = [neutral, critical];
  const result = buildConclusion(rowsFor(1, 5, 'А'), byOperations, events);
  assert.equal(result.events[0], critical);
  assert.equal(result.events[0].comment, 'Тестовый комментарий');
  assert.deepEqual(events, [neutral, critical]);
});
