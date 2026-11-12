import { test } from 'node:test';
import assert from 'node:assert/strict';

import { normalizeReference } from '../site/js/io/loader.js';

test('R-39 reference without event sheets SHOULD expose empty rollouts and incidents', () => {
  const reference = normalizeReference({ channels: ['АБМ'], operations: {}, plan: [], labels: {} });
  assert.deepEqual(reference.rollouts, []);
  assert.deepEqual(reference.incidents, []);
  assert.deepEqual(reference.channels, ['АБМ']);
});

test('R-39 reference SHOULD pass rollouts and incidents through unchanged', () => {
  const rollouts = [{ channel: 'АБМ', date: '2026-05-14', users: 10000, feature: null }];
  const incidents = [{ channel: null, date: '2026-05-21', effect: 0.12, description: null }];
  const reference = normalizeReference({ rollouts, incidents });
  assert.deepEqual(reference.rollouts, rollouts);
  assert.deepEqual(reference.incidents, incidents);
});

test('R-39 non-array events SHOULD fail the contract with the file name', () => {
  assert.throws(() => normalizeReference({ rollouts: {} }, 'reference.x.json'), /reference\.x\.json: rollouts/);
  assert.throws(() => normalizeReference({ incidents: 'нет' }), /incidents не является массивом/);
  assert.throws(() => normalizeReference(null), /не является объектом/);
});
