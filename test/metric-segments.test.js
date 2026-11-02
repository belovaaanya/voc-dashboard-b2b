import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availableDimensions, metricSegments } from '../site/js/dimensions.js';
import { voc } from '../site/js/metrics.js';
import { rating } from './helpers/ratings.js';

test('other segments cannot displace the three tiles or disappear from totals and filters', () => {
  const rows = [
    ...Array.from({ length: 10 }, () => rating({ segment: 'нет пина', mark: 1 })),
    rating({ segment: 'КИБ' }), rating({ segment: 'СКБ' }), rating({ segment: 'СКБ' }),
    rating({ segment: 'ММБ' }), rating({ segment: 'СБ' }),
  ];
  const before = structuredClone(rows);
  assert.deepEqual(metricSegments(), ['ММБ', 'СКБ', 'КИБ'], 'J-42: порядок фиксированный, не по объёму');
  assert.ok(availableDimensions(rows).find((d) => d.key === 'segment').options.includes('нет пина'));
  assert.equal(voc(rows), 35 / 15);
  assert.deepEqual(rows, before);
  const oldTiles = [...new Set(rows.map((r) => r.segment))].slice(0, 3);
  assert.notDeepEqual(oldTiles, metricSegments(), 'positive control: choosing unrestricted segments displaces valid tiles');
});

test('tile order is a fresh copy: a caller cannot reorder later renders', () => {
  const first = metricSegments();
  first.reverse();
  assert.deepEqual(metricSegments(), ['ММБ', 'СКБ', 'КИБ']);
});
