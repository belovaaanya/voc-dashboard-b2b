import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSelector } from '../site/js/selection.js';
import { DIMENSIONS } from '../site/js/dimensions.js';
import { rating } from './helpers/ratings.js';
import { readState, toSearch } from '../site/js/url-state.js';

const rows = [
  rating({ voc_ccode: 'cash', operations: ['Выбор категории кэшбека'] }),
  rating({ voc_ccode: 'mixed', operations: ['ВЫБОР  КАТЕГОРИИ КЭШБЕКА', 'Платёж'] }),
  rating({ voc_ccode: 'old', appeal_date: '2026-04-05', operations: ['Выбор категории кэшбека'] }),
  rating({ voc_ccode: 'payment', operations: ['Платёж'] }),
  rating({ voc_ccode: 'payment-old', appeal_date: '2026-04-05', operations: ['Платёж'] }),
  rating({ voc_ccode: 'alias', operations: ['CASH-CODE'] }),
];
const reference = { labels: { trigger: { 'CASH-CODE': 'Выбор категории кэшбека' } } };
const period = { from: '2026-05-01', to: '2026-05-31' };
test('J-21 disabling cashback removes whole ratings in current, previous and local periods', () => {
  const select = createSelector({ rows, state: { channel: 'АБМ', includeCashback: false }, period, dimensions: DIMENSIONS, reference });
  assert.deepEqual(select().rows.map(({ voc_ccode }) => voc_ccode), ['payment']);
  assert.deepEqual(select().previous.map(({ voc_ccode }) => voc_ccode), ['payment-old']);
  assert.deepEqual(select({ from: '2026-04-01', to: '2026-04-30' }).rows.map(({ voc_ccode }) => voc_ccode), ['payment-old']);
  assert.equal(select({ includeCashback: true }).rows.length, 4, 'обратимое переключение');
  assert.equal(rows[1].operations.length, 2, 'исходный факт не модифицируется');
});
test('J-21 default and old links include cashback; opting out survives URL round trip', () => {
  assert.equal(createSelector({ rows, state: {}, period, dimensions: DIMENSIONS, reference })().rows.length, 4);
  assert.notEqual(readState('?channel=АБМ').includeCashback, false);
  const restored = readState(toSearch({ channel: 'АБМ', includeCashback: false }));
  assert.equal(restored.includeCashback, false);
  assert.ok(!toSearch({ channel: 'АБМ', includeCashback: true }).includes('cashback='));
});
test('J-21 cashback exclusion also works without any reference dictionary', () => {
  const select = createSelector({ rows: rows.slice(0, 4), state: { includeCashback:false }, period, dimensions:DIMENSIONS });
  assert.deepEqual(select().rows.map(({voc_ccode})=>voc_ccode), ['payment']);
  assert.deepEqual(createSelector({rows:[],state:{includeCashback:false},period,dimensions:DIMENSIONS})().rows, []);
});
