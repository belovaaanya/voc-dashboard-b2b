import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availableDimensions, metricSegments } from '../site/js/core/dimensions.js';
import { summarize, voc } from '../site/js/core/metrics.js';
import { rating } from './helpers/ratings.js';

test('other segments cannot displace the three tiles or disappear from totals and filters', () => {
  const rows = [
    ...Array.from({ length: 10 }, () => rating({ segment: 'Без сегмента', mark: 1 })),
    rating({ segment: 'КИБ' }), rating({ segment: 'СБ' }), rating({ segment: 'СБ' }),
    rating({ segment: 'ММБ' }), rating({ segment: 'СБ' }),
  ];
  const before = structuredClone(rows);
  assert.deepEqual(metricSegments(), ['ММБ', 'СБ', 'КИБ'], 'J-42: порядок фиксированный, не по объёму');
  /* 20.11: «Без сегмента» в фильтре не стоит, но в VOC канала остаётся */
  assert.ok(!availableDimensions(rows).find((d) => d.key === 'segment').options.includes('Без сегмента'));
  assert.equal(voc(rows), 35 / 15);
  assert.deepEqual(rows, before);
  const oldTiles = [...new Set(rows.map((r) => r.segment))].slice(0, 3);
  assert.notDeepEqual(oldTiles, metricSegments(), 'positive control: choosing unrestricted segments displaces valid tiles');
});

test('tile order is a fresh copy: a caller cannot reorder later renders', () => {
  const first = metricSegments();
  first.reverse();
  assert.deepEqual(metricSegments(), ['ММБ', 'СБ', 'КИБ']);
});

test('«Без сегмента» и «NA» в списке не стоят (20.11, до этого — внизу, J-85), остальные — по алфавиту', () => {
  const rows = ['Без сегмента', 'NA', 'ММБ', 'КИБ', 'СБ'].map((segment) => rating({ segment }));
  assert.deepEqual(availableDimensions(rows).find((d) => d.key === 'segment').options, ['КИБ', 'ММБ', 'СБ']);
  const without = availableDimensions([rating({ segment: 'КИБ' })]).find((d) => d.key === 'segment').options;
  assert.deepEqual(without, ['КИБ'], 'positive control: значения нет — в списке его не появляется');
});

test('J-85 доля оценок 1–3 считает и тройки, а lowCount остаётся 1–2', () => {
  const summary = summarize([1, 2, 3, 4, 5].map((mark) => rating({ mark })));
  assert.equal(summary.shareLow, 60);
  assert.equal(summary.lowCount, 2);
  assert.equal(summarize([]).shareLow, null);
});
