import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ANOMALY_TRACKS, detectAnomalies } from '../site/js/core/anomalies.js';
import { rankCategories, buildCategoryHeatmap } from '../site/js/core/antidrivers.js';
import { buildProblemCards, buildVerbatimRows } from '../site/js/core/verbatim.js';
import { buildAnomalyTable } from '../tools/anomaly_table.mjs';
import { voc } from '../site/js/core/metrics.js';
import { buildConclusion } from '../site/js/core/conclusions.js';
import { createLabels } from '../site/js/core/labels.js';
import { rating } from './helpers/ratings.js';

const ignored = '  НЕ   ДОЗВОНИЛИСЬ  ';
const period = { from: '2026-05-06', to: '2026-05-06' };
const days = ['2026-05-04', '2026-05-05', '2026-05-06'];
const history = (name) => days.flatMap((date, index) => Array.from({ length: index === 2 ? 6 : 1 }, () =>
  rating({ appeal_date: date, mark: 3, problem: name, problem_type: name, category: name })));

test('ignored cause produces no complaint anomalies or agent rows; other causes still do', () => {
  const rows = history(ignored);
  const args = { rows, period, channel: 'АБМ', reference: {} };
  assert.equal(detectAnomalies(args).filter(event => ['problem', 'problem_type', 'category'].includes(event.dimension)).length, 0);
  assert.equal(buildAnomalyTable({ ...args, minimumRatings: 1 }).filter(event => ['problem', 'problem_type', 'category'].includes(event.dimension)).length, 0);
  assert.ok(detectAnomalies({ ...args, rows: history('Не прошёл платёж') }).some(event => event.dimension === 'problem'));
  assert.equal(voc(rows), 3);
  assert.equal(rows.length, 8);
});

test('ignored annotations do not feed related complaint types or domains; mixed facts keep valid causes', () => {
  const row = rating({ annotations: [
    { problem: ignored, problem_type: 'Связь', domain: 'Контактный центр' },
    { problem: 'Не прошёл платёж', problem_type: 'Ошибка', domain: 'Платежи' },
  ] });
  assert.deepEqual(ANOMALY_TRACKS.find(track => track.dimension === 'problem').project(row), ['Не прошёл платёж']);
  assert.deepEqual(ANOMALY_TRACKS.find(track => track.dimension === 'problem_type').project(row), ['Ошибка']);
  const texts = { items: { [row.voc_ccode]: { client_comment: 'Синтетический текст' } } };
  const snapshot = JSON.stringify(row);
  const month = { from: '2026-05-01', to: '2026-05-31' };
  assert.deepEqual(buildProblemCards([], [row], month, texts).map(card => card.key), ['Не прошёл платёж']);
  assert.deepEqual(buildProblemCards([], [row], month, texts, 'frequent', { cut: 'domain' }).map(card => card.key), ['Платежи']);
  assert.equal(buildVerbatimRows([row], texts)[0].domain, 'Контактный центр · Платежи');
  assert.equal(JSON.stringify(row), snapshot, 'raw facts and annotations are preserved');
});

test('ignored category is absent from ranking, heatmap and cards, with all scores retained in slice VOC', () => {
  const rows = [rating({ mark: 1, category: ignored }), rating({ mark: 3, category: 'Ошибка' })];
  const ranked = rankCategories(rows);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].key, 'Ошибка');
  assert.equal(ranked[0].share, 1);
  assert.equal(ranked[0].damage, 3, 'slice VOC still includes ignored-category score: 5 − 2, the whole gap');
  const heatmap = buildCategoryHeatmap(rows, { from: '2026-05-01', to: '2026-05-01' }, 'day', ['Ошибка']);
  assert.equal(heatmap.rows[0].cells[0].sliceVoc, 2);
  const texts = { items: Object.fromEntries(rows.map(row => [row.voc_ccode, { client_comment: 'Синтетический текст' }])) };
  assert.deepEqual(buildProblemCards([], rows, { from: '2026-05-01', to: '2026-05-31' }, texts, 'frequent', { cut: 'category' }).map(card => [card.key, card.currentShare]), [['Ошибка', 100]], 'J-133: оценка с исключённой категорией — вне базы доли');
});

test('excluded labels behind codes follow the same policy in anomalies, factors, categories and problem cards', () => {
  const reference = { labels: {
    problem: { P: 'Не дозвонились' }, category: { C: 'Не дозвонились' }, trigger: { T: 'Не дозвонились' },
  } };
  const rows = history('P').map(row => ({ ...row, category: 'C', operations: ['T'] }));
  assert.ok(detectAnomalies({ rows, period, reference: {}, channel: 'АБМ' }).some(event => event.key === 'P'), 'positive control: coded cause has an anomaly');
  assert.ok(detectAnomalies({ rows, period, reference, channel: 'АБМ' }).every(event => !['P', 'C', 'T'].includes(event.key)));
  assert.deepEqual(buildConclusion(rows, [], row => row.operations, createLabels(reference)).groups, []);
  assert.deepEqual(rankCategories(rows, 5, reference), []);
  assert.deepEqual(buildCategoryHeatmap(rows, period, 'day', ['C'], reference).rows, []);
  const texts = { items: Object.fromEntries(rows.map(row => [row.voc_ccode, { client_comment: 'Синтетический текст' }])) };
  for (const cut of ['problem', 'domain', 'category']) {
    assert.deepEqual(buildProblemCards([], rows, period, texts, 'frequent', { cut, reference }), []);
  }
});
