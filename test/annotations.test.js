import { test } from 'node:test';
import assert from 'node:assert/strict';
import { annotationValues } from '../site/js/core/annotations.js';
import { ANOMALY_TRACKS } from '../site/js/core/anomalies.js';
import { breakdown } from '../site/js/core/breakdown.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { createSelector } from '../site/js/state/selection.js';
import { buildProblemCards, buildVerbatimRows, filterVerbatimRows, verbatimFilterOptions } from '../site/js/core/verbatim.js';
import { voc } from '../site/js/core/metrics.js';
import { rating } from './helpers/ratings.js';

const annotations = [
  { domain: 'ФО 1', problem_type: 'Тип 1', problem: 'Проблема 1' },
  { domain: 'ФО 2', problem_type: 'Тип 2', problem: 'Проблема 2' },
  { domain: 'ФО 2', problem_type: 'Тип 2', problem: 'Проблема 2' },
];
const row = rating({ voc_ccode: 'synthetic-multi', mark: 1, domain: 'ФО 1', problem: 'Проблема 1', annotations });
const period = { from: '2026-05-01', to: '2026-05-31', preset: 'month', complete: true };
const text = { items: { 'synthetic-multi': { client_comment: 'Синтетический комментарий' } } };

test('multiple annotations preserve one rating, all distinct groups, and weights', () => {
  assert.equal(voc([row]), 1);
  assert.deepEqual(annotationValues(row, 'domain'), ['ФО 1', 'ФО 2']);
  const project = ANOMALY_TRACKS.find((t) => t.dimension === 'problem').project;
  const groups = breakdown([row], project);
  assert.equal(groups.length, 2);
  assert.equal(groups.reduce((sum, group) => sum + group.weightedCount, 0), 1);
  assert.ok(groups.every((group) => group.mentions === 1));
  assert.notDeepEqual(project({ ...row, annotations: undefined }), project(row), 'positive control: dropping annotations loses a problem');
});

test('ФО filter includes the same fact under any of its annotations, without duplication', () => {
  const select = createSelector({ rows: [row], state: { filters: { domain: ['ФО 2'] } }, period, dimensions: DIMENSIONS, reference: null });
  assert.deepEqual(select().rows, [row]);
});

test('problem cards keep both problems, each counting the multi-label rating once', () => {
  const cards = buildProblemCards([], [row], period, text);
  assert.deepEqual(cards.map((card) => [card.key, card.count, card.currentShare]), [
    ['Проблема 1', 1, 100], ['Проблема 2', 1, 100],
  ]);
});

test('detail stays one row, displays all ФО, and filters on individual values', () => {
  const rows = buildVerbatimRows([row], text);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].domain, 'ФО 1 · ФО 2');
  assert.deepEqual(verbatimFilterOptions(rows, 'domain'), ['ФО 1', 'ФО 2']);
  assert.deepEqual(filterVerbatimRows(rows, { domain: ['ФО 2'] }), rows);
});
