import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ABOVE_PLAN,
  BELOW_PLAN,
  IN_PLAN,
  planFor,
  planStatus,
} from '../site/js/core/plan.js';

const MAY = { from: '2026-05-01', to: '2026-05-31' };

const PLANS = [
  { channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4.85, max: 4.95 },
  { channel: 'АБМ', segment: 'СБ', period_from: '2026-05-01', period_to: '2026-05-31', min: 4.8, max: 4.9 },
  { channel: 'АБМ', segment: null, period_from: '2026-04-01', period_to: '2026-04-30', min: 4.82, max: 4.9 },
  { channel: 'НИБ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4.7, max: 4.8 },
];

test('AC-10 planFor WHEN no segment selected SHOULD take the channel-wide row (segment null)', () => {
  const plan = planFor(PLANS, { channel: 'АБМ', ...MAY });

  assert.deepEqual([plan.min, plan.max], [4.85, 4.95]);
});

test('AC-10 planFor WHEN a segment is given SHOULD keep the channel corridor (J-14)', () => {
  const plan = planFor(PLANS, { channel: 'АБМ', segment: 'СБ', ...MAY });

  assert.deepEqual([plan.min, plan.max], [4.85, 4.95]);
});

test('R-32 planFor WHEN the segment has no own row SHOULD take the channel corridor', () => {
  const plan = planFor(PLANS, { channel: 'НИБ', segment: 'КИБ', ...MAY });
  assert.deepEqual([plan.min, plan.max], [4.7, 4.8]);
  assert.deepEqual([planFor(PLANS, { channel: 'АБМ', segment: 'СБ', ...MAY }).min], [4.85], 'J-14: запись сегмента не подменяет план канала');
});

test('AC-11 planFor WHEN neither the segment nor its channel has a row SHOULD return null', () => {
  assert.equal(planFor(PLANS, { channel: 'НИБ', segment: 'КИБ', from: '2026-04-01', to: '2026-04-30' }), null);
});

test('AC-11 planFor WHEN reference carries no plan at all SHOULD return null', () => {
  assert.equal(planFor(undefined, { channel: 'АБМ', ...MAY }), null);
});

test('D-42 planFor WHEN the period straddles two corridors SHOULD return null', () => {
  assert.equal(planFor(PLANS, { channel: 'АБМ', from: '2026-04-01', to: '2026-05-31' }), null);
});

test('D-42 planFor WHEN a non-segment filter narrows the slice SHOULD keep the channel corridor (J-14)', () => {
  const filtered = planFor(PLANS, { channel: 'АБМ', ...MAY, filters: { product: ['Валютный контроль'] } });

  assert.equal(filtered, PLANS[0]);
});

test('D-42 planFor WHEN only a segment filter is set SHOULD still find the corridor', () => {
  const plan = planFor(PLANS, { channel: 'АБМ', segment: 'СБ', ...MAY, filters: { segment: ['СБ'] } });

  assert.equal(plan.min, 4.85);
});

test('R-32 planFor WHEN selected segments share the channel corridor SHOULD keep it', () => {
  const plan = planFor(PLANS, { channel: 'АБМ', ...MAY, filters: { segment: ['ММБ', 'КИБ'] } });
  assert.deepEqual([plan.min, plan.max], [4.85, 4.95]);
});

test('D-42 planFor WHEN selected segments have different legacy corridors SHOULD keep the channel corridor (J-14)', () => {
  assert.equal(planFor(PLANS, { channel: 'АБМ', ...MAY, filters: { segment: ['ММБ', 'СБ'] } }), PLANS[0]);
});

test('D-42 planFor WHEN one segment is selected SHOULD keep the channel corridor (J-14)', () => {
  const plan = planFor(PLANS, { channel: 'АБМ', ...MAY, filters: { segment: ['СБ'] } });

  assert.equal(plan.min, 4.85);
});

test('AC-9 planStatus WHEN value rounds onto the upper bound SHOULD read as in plan (D-22)', () => {
  const plan = { min: 4.69, max: 4.78 };

  assert.equal(planStatus(4.784, plan), IN_PLAN);
});

test('AC-9 planStatus WHEN value rounds past the upper bound SHOULD read as above plan', () => {
  const plan = { min: 4.69, max: 4.78 };

  assert.equal(planStatus(4.786, plan), ABOVE_PLAN);
});

test('AC-9 planStatus WHEN value sits exactly on a bound SHOULD read as in plan — bounds inclusive', () => {
  const plan = { min: 4.69, max: 4.78 };

  assert.equal(planStatus(4.78, plan), IN_PLAN);
  assert.equal(planStatus(4.69, plan), IN_PLAN);
});

test('AC-9 planStatus WHEN value rounds below the lower bound SHOULD read as below plan', () => {
  assert.equal(planStatus(4.684, { min: 4.69, max: 4.78 }), BELOW_PLAN);
});

test('AC-11 planStatus WHEN there is no plan or no value SHOULD return null', () => {
  assert.equal(planStatus(4.9, null), null);
  assert.equal(planStatus(null, { min: 4.69, max: 4.78 }), null);
});

/*
  Positive control к предыдущему: не-число в границе обязано гасить бейдж, а не
  проваливаться в «выше плана» через сравнение с null
*/
test('AC-11 planStatus WHEN a bound is not a number SHOULD return null, not a verdict', () => {
  assert.equal(planStatus(4.9, { min: null, max: 4.95 }), null);
  assert.equal(planStatus(4.9, { min: 4.85, max: undefined }), null);
});

test('D-65 у VOC 1.0 и VOC 2.1 планы разные: один вместо другого не подставляется', () => {
  const weighted = { ...PLANS[0], voc: '2.1', min: 4.5, max: 4.6 };
  const min = (plans, version) => planFor(plans, { channel: 'АБМ', ...MAY, ...(version ? { version } : {}) })?.min;
  assert.deepEqual([min([weighted, ...PLANS]), min([weighted, ...PLANS], '2.1'), min(PLANS, '2.1')], [4.85, 4.5, undefined]);
});
