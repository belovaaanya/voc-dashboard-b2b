import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MINIMUM_RATINGS, sampleSufficiency } from '../site/js/core/sufficiency.js';
import { ratingsWithMarks } from './helpers/ratings.js';
import { assertNoNaN } from './helpers/invariants.js';

const ratings = (count) => ratingsWithMarks(Array.from({ length: count }, (_, index) => (index % 2 === 0 ? 4 : 5)));

test('AC-18 MINIMUM_RATINGS SHOULD be the customer threshold of 420 ratings', () => {
  assert.equal(MINIMUM_RATINGS, 420);
});

test('AC-18 sampleSufficiency SHOULD mark a slice below the threshold and accept one at it', () => {
  assert.equal(sampleSufficiency(ratings(MINIMUM_RATINGS - 1)).sufficient, false);
  assert.equal(sampleSufficiency(ratings(MINIMUM_RATINGS)).sufficient, true);
});

test('AC-18 sampleSufficiency SHOULD ignore how uniform the marks are', () => {
  assert.equal(sampleSufficiency(ratingsWithMarks([5, 5])).sufficient, false);
});

test('AC-18 sampleSufficiency SHOULD accept a threshold that overrides the default', () => {
  const sample = sampleSufficiency(ratings(10), 10);
  assert.equal(sample.sufficient, true);
  assert.equal(sample.minimumRatings, 10);
  assert.equal(sampleSufficiency(ratings(9), 10).sufficient, false);
});

test('AC-19 sampleSufficiency SHOULD return the count and the mean without NaN', () => {
  const sample = sampleSufficiency(ratingsWithMarks([4, 5]));
  assert.equal(sample.n, 2);
  assert.equal(sample.mean, 4.5);
  assertNoNaN(sample, 'sufficiency');
});
