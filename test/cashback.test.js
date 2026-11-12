import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSelector } from '../site/js/state/selection.js';
import { dashboardRows } from '../site/js/core/cashback.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { rating } from './helpers/ratings.js';
import { readState, toSearch } from '../site/js/state/url-state.js';

const rows = [
  rating({ voc_ccode: 'cash', operations: ['Подтверждение категорий кэшбека'] }),
  rating({ voc_ccode: 'mixed', operations: ['ПОДТВЕРЖДЕНИЕ  КАТЕГОРИЙ КЭШБЕКА', 'Платёж'] }),
  rating({ voc_ccode: 'old', appeal_date: '2026-04-05', operations: ['Клиент подтвердил категории кэшбека (АБМ)'] }),
  rating({ voc_ccode: 'payment', operations: ['Платёж'] }),
  rating({ voc_ccode: 'payment-old', appeal_date: '2026-04-05', operations: ['Платёж'] }),
  rating({ voc_ccode: 'alias', operations: ['CASH-CODE'] }),
];
const reference = { labels: { trigger: { 'CASH-CODE': 'Подтверждение категорий кэшбека' } } };
const period = { from: '2026-05-01', to: '2026-05-31' };
test('J-103 галочка исключает оба названия из выгрузки, но не похожие триггеры', () => {
  const kept = (operation) => createSelector({
    rows: [rating({ operations: [operation] })], state: { includeCashback: false }, period, dimensions: DIMENSIONS,
  })().rows.length;
  assert.equal(kept('Подтверждение категорий кэшбека'), 0, 'НИБ');
  assert.equal(kept('Клиент подтвердил категории кэшбека (АБМ)'), 0, 'АБМ');
  assert.equal(kept('Клиент подтвердил категории кэшбека'), 1, 'название АБМ — целиком, со скобкой');
  assert.equal(kept('Подтверждение категорий кэшбека повторно'), 1, 'совпадение точное, а не по части названия');
  assert.equal(kept('Выбор категории кэшбека'), 1, 'прежнее название больше не исключается');
  assert.equal(kept('Выбор кэшбека'), 1, 'другое действие со словом «кэшбек» остаётся');
});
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

test('J-180 срез из уже отфильтрованных строк не фильтруется второй раз: тот же массив, тот же результат', () => {
  const state = { channel: 'АБМ', includeCashback: false };
  const eligible = dashboardRows(rows, state, reference);
  assert.notEqual(eligible, rows, 'positive control: the rule drops cashback rows');
  assert.equal(dashboardRows(eligible, state, reference), eligible);
  const fromRaw = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference })().rows;
  const fromEligible = createSelector({ rows: eligible, state, period, dimensions: DIMENSIONS, reference })().rows;
  assert.deepEqual(fromEligible.map(({ voc_ccode }) => voc_ccode), fromRaw.map(({ voc_ccode }) => voc_ccode));
});
