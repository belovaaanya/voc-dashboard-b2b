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
  const result = buildConclusion(rows, byOperations, [], 3);
  assert.deepEqual(result.positive.map(x => x.key), ['Лучшая']);
  assert.deepEqual(result.negative.map(x => x.key), ['Массовая']);
  assert.equal(result.negative[0].damage, -100 / 106);
  assert.equal(buildConclusion(rows.slice(100), byOperations).negative[0].key, 'Редкая');
});

test('summary shares heatmap damage for multi-operation ratings and unlabelled rows', () => {
  const rows = [rating({ mark: 1, operations: ['А', 'А', 'Б'] }), rating({ mark: 3, operations: [] })];
  const result = buildConclusion(rows, byOperations, [], 3);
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
  assert.ok(result.events.includes(critical));
  assert.equal(result.events.find(event => event === critical).comment, 'Тестовый комментарий');
  assert.deepEqual(events, [neutral, critical]);
});

test('summary caps each signal type at three insights and prioritizes events within its type', () => {
  const rows = [...rowsFor(1, 5, 'Лучший'), ...rowsFor(1, 1, 'Худший')];
  const make = (key, direction, importance) => describeAnomaly({ date: '2026-05-04', channel: 'АБМ', metric: 'voc',
    dimension: 'segment', key, value: 4, direction, deviation: 3, planStatus: 'in', importance });
  const events = [make('Рост 1', 'above'), make('Спад 1', 'below'), make('Рост 2', 'above', 'high'),
    make('Спад 2', 'below', 'high'), make('Рост 3', 'above'), make('Спад 3', 'below')];
  const result = buildConclusion(rows, byOperations, events, 100);
  assert.deepEqual(result.groups.map(group => group.direction), ['above', 'below']);
  assert.deepEqual(result.groups.map(group => group.items.length), [3, 3]);
  assert.equal(result.groups[0].items[0].event.key, 'Рост 2');
  assert.equal(result.groups[1].items[0].factor.key, 'Худший');
  assert.equal(result.groups[1].items[1].event.key, 'Спад 2');
});

test('summary fills groups from tied damage without duplication and drops a volume rise like the calendar (R-51)', () => {
  const rows = ['А', 'Б', 'В', 'Г'].flatMap(key => rowsFor(1, 3, key));
  const volumeRise = describeAnomaly({ date: '2026-05-04', metric: 'frequency', dimension: 'channel',
    key: 'АБМ', direction: 'above', value: 100, deviation: 3 });
  const result = buildConclusion(rows, byOperations, [volumeRise], 3);
  assert.deepEqual(result.groups.map(group => group.direction), ['below'], 'рост числа оценок не создаёт «Рост»');
  assert.deepEqual(result.groups[0].items.map(item => item.factor.key), ['А', 'Б', 'В']);
  assert.deepEqual(result.events, []);
  const volumeFall = { ...volumeRise, direction: 'below', tone: 'negative', deviation: -3 };
  assert.deepEqual(buildConclusion(rows, byOperations, [volumeFall], 3).events, [volumeFall], 'positive control: спад числа оценок остаётся');
  assert.deepEqual(buildConclusion([], byOperations).groups, []);
});

test('summary never invents growth from static or perfect damage', () => {
  const result = buildConclusion([...rowsFor(1, 4, 'А'), ...rowsFor(1, 1, 'Б')], byOperations, [], 3);
  assert.deepEqual(result.groups.map(group => group.direction), ['below']);
  assert.deepEqual(result.groups[0].items.map(item => item.factor.key), ['Б', 'А']);
  assert.deepEqual(buildConclusion(rowsFor(1, 5, 'А'), byOperations).groups, []);
});

test('summary follows event direction even when its evaluative tone is reversed', () => {
  const make = direction => describeAnomaly({ date: '2026-05-04', metric: 'frequency', dimension: 'problem',
    key: 'Тест', direction, value: 100, deviation: 3 });
  const rise = make('above');
  const fall = make('below');
  const result = buildConclusion(rowsFor(1, 5, 'А'), byOperations, [fall, rise], 100);
  assert.deepEqual(result.groups.map(group => group.direction), ['above', 'below']);
  assert.equal(result.groups[0].items[0].event, rise);
  assert.equal(result.groups[0].tone, 'positive', 'тон группы — по типу (J-07): «Рост» зелёный');
  assert.equal(result.groups[1].items[0].event, fall);
  assert.equal(result.groups[1].tone, 'negative', '«Снижение» красный');
});

test('J-07 one key cause per type by default: «Снижение» — максимальный ущерб, аномалии видны в счётчике', () => {
  const rows = ['А', 'Б'].flatMap((key, index) => rowsFor(1, 3 + index, key));
  const fall = describeAnomaly({ date: '2026-05-04', metric: 'voc', dimension: 'channel', key: 'АБМ', direction: 'below', value: 3, deviation: -3 });
  const result = buildConclusion(rows, byOperations, [fall]);
  assert.deepEqual(result.groups.map(({ items }) => items.length), [1]);
  assert.equal(result.groups[0].items[0].kind, 'maximum');
  assert.equal(result.anomalies, 1, 'аномалия есть, хоть строку заняла причина ущерба');
  assert.deepEqual(buildConclusion(rows, byOperations, [fall], 3).groups[0].items.length, 3, 'positive control: лимит 3 возвращает прежний состав');
});
