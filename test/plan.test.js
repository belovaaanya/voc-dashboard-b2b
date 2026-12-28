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

test('J-14 planFor WHEN a segment or any filter narrows the slice SHOULD keep the channel corridor (AC-10, R-32, D-42, R-40)', () => {
  const [ABM, , , NIB] = PLANS;
  for (const [name, query, expected] of [
    ['сегмент со своей записью', { channel: 'АБМ', segment: 'СБ' }, ABM],
    ['сегмент без своей записи', { channel: 'НИБ', segment: 'КИБ' }, NIB],
    ['сегмент и фильтр по нему', { channel: 'АБМ', segment: 'СБ', filters: { segment: ['СБ'] } }, ABM],
    ['фильтр по одному сегменту', { channel: 'АБМ', filters: { segment: ['СБ'] } }, ABM],
    ['фильтр по сегментам без своих записей', { channel: 'АБМ', filters: { segment: ['ММБ', 'КИБ'] } }, ABM],
    ['фильтр по сегментам с разными записями', { channel: 'АБМ', filters: { segment: ['ММБ', 'СБ'] } }, ABM],
    ['фильтр по продукту', { channel: 'АБМ', filters: { product: ['Валютный контроль'] } }, ABM],
    ['фильтр по ОС', { channel: 'АБМ', filters: { os: ['iOS'] } }, ABM],
  ]) assert.equal(planFor(PLANS, { ...query, ...MAY }), expected, name);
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
