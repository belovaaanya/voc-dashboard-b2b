import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createSelector } from '../site/js/state/selection.js';
import { customPeriod } from '../site/js/core/period.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { rating } from './helpers/ratings.js';

const rows = [
  rating({ appeal_date: '2026-05-05', segment: 'ММБ' }),
  rating({ appeal_date: '2026-04-05', segment: 'ММБ' }),
  rating({ appeal_date: '2026-04-06', segment: 'СБ' }),
  rating({ appeal_date: '2026-03-05', segment: 'ММБ' }),
];

const globalState = {
  channel: 'АБМ',
  from: '2026-05-01',
  to: '2026-05-31',
  filters: {},
};

function selector() {
  return createSelector({
    rows,
    state: globalState,
    period: customPeriod(globalState.from, globalState.to),
    dimensions: DIMENSIONS,
    reference: null,
  });
}

test('AC-6 select without a period override SHOULD use and expose the global period', () => {
  const select = selector();
  const result = select();

  assert.deepEqual(result.period, customPeriod('2026-05-01', '2026-05-31'));
  assert.deepEqual(result.rows.map((row) => row.appeal_date), ['2026-05-05']);
  assert.deepEqual(result.previous.map((row) => row.appeal_date), ['2026-04-05', '2026-04-06']);
});

test('AC-6 select with a local period SHOULD return that period and its previous slice', () => {
  const select = selector();
  const result = select({ from: '2026-04-01', to: '2026-04-30' });

  assert.deepEqual(result.period, customPeriod('2026-04-01', '2026-04-30'));
  assert.deepEqual(result.previousPeriod, customPeriod('2026-03-02', '2026-03-31'));
  assert.deepEqual(result.rows.map((row) => row.appeal_date), ['2026-04-05', '2026-04-06']);
  assert.deepEqual(result.previous.map((row) => row.appeal_date), ['2026-03-05']);
});

test('AC-6 local selection SHOULD NOT mutate global state or the next global selection', () => {
  const select = selector();
  const before = structuredClone(globalState);

  select({ from: '2026-04-01', to: '2026-04-30' });

  assert.deepEqual(globalState, before);
  assert.deepEqual(select().rows.map((row) => row.appeal_date), ['2026-05-05']);
});

test('AC-6 select SHOULD reject a half-specified local period', () => {
  const select = selector();

  assert.throws(() => select({ from: '2026-04-01' }), /from.*to|to.*from/i);
  assert.throws(() => select({ to: '2026-04-30' }), /from.*to|to.*from/i);
});

test('AC-4 select SHOULD keep filter overrides local to the requested cut', () => {
  const select = selector();
  const filtered = select({ filters: { segment: ['ММБ'] } });

  assert.deepEqual(filtered.previous.map((row) => row.segment), ['ММБ']);
  assert.deepEqual(select().previous.map((row) => row.segment), ['ММБ', 'СБ']);
});

test('срез периода: отсортированные и неотсортированные строки дают те же строки в исходном порядке', () => {
  const days = ['2026-04-01', '2026-04-02', '2026-04-02', '2026-04-03', '2026-04-05', '2026-04-05', '2026-04-09'];
  const sorted = days.map((appeal_date, index) => rating({ appeal_date, segment: index % 2 ? 'ММБ' : 'СБ' }));
  const shuffled = [sorted[4], sorted[0], sorted[6], sorted[2], sorted[5], sorted[1], sorted[3]];
  const naive = (list, from, to, segment) => list.filter((row) => row.appeal_date >= from && row.appeal_date <= to && (!segment || row.segment === segment));
  for (const list of [sorted, shuffled]) {
    for (const [from, to] of [['2026-04-02', '2026-04-05'], ['2026-04-04', '2026-04-04'], ['2026-03-01', '2026-04-01'], ['2026-04-06', '2026-05-01'], ['2026-03-01', '2026-12-31']]) {
      for (const segment of [null, 'ММБ']) {
        const state = { ...globalState, from, to, filters: segment ? { segment: [segment] } : {} };
        const select = createSelector({ rows: list, state, period: customPeriod(from, to), dimensions: DIMENSIONS, reference: null });
        assert.deepEqual(select().rows, naive(list, from, to, segment), `${list === sorted ? 'sorted' : 'shuffled'} ${from}–${to} ${segment}`);
      }
    }
  }
});
