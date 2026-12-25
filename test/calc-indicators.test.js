/** Запись показателя (core/calc/indicators.js) — это то, что на самом деле считает дашборд, а не описание рядом. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { CHANNEL_VOC, ROLE_VOC } = await import('../site/js/core/calc/indicators.js');
const { isCashbackTrigger } = await import('../site/js/core/cashback.js');
const { resolveState } = await import('../site/js/state/resolve-state.js');
const { setDeveloperAllowed } = await import('../site/js/state/developer-mode.js');
const { createSelector } = await import('../site/js/state/selection.js');

/* Страница `voc` открыта только в режиме разработчика */
setDeveloperAllowed(true);
const CASHBACK = 'Подтверждение категорий кэшбека';
const reference = {};
const manifestPeriod = { from: '2026-04-01', to: '2026-05-31' };
const pick = (list, index) => list[index % list.length];
/* Длины списков взаимно просты: встречаются все сочетания признаков, а оценка зависит от каждого */
const ROWS = Array.from({ length: 2310 }, (_, index) => ({
  voc_ccode: String(index),
  channel: pick(['АБМ', 'НИБ'], index),
  role: pick(['Бухгалтер', 'Предприниматель', null], index),
  segment: pick(['ММБ', 'СБ', 'КИБ', 'ММБ', null], index),
  operations: pick([['Платёж'], [CASHBACK, 'Платёж'], ['Выписка'], [], ['Платёж', 'Выписка'], [CASHBACK], ['Вход']], index),
  appeal_date: pick(['2026-04-01', '2026-04-15', '2026-04-30', '2026-05-01', '2026-05-02', '2026-05-10', '2026-05-15', '2026-05-20', '2026-05-30', '2026-05-31', '2026-04-20'], index),
  mark: 1 + ((index * index) % 5),
}));
/* Отсортированные строки период режет поиском границ, остальные — проходом: оба пути дают один отбор */
const SORTED = [...ROWS].sort((left, right) => (left.appeal_date < right.appeal_date ? -1 : Number(left.appeal_date > right.appeal_date)));

function pipeline(asked, rows = ROWS) {
  const { state, period, eligible, dimensions } = resolveState({ filters: {}, preset: 'custom', from: '2026-05-01', to: '2026-05-31', ...asked },
    { rows, fallbackPeriod: { preset: 'custom', ...manifestPeriod, complete: true }, manifestPeriod, reference, channels: ['АБМ', 'НИБ'] });
  assert.equal(state.page, asked.page, 'страница не подменена');
  const query = { channel: state.channel, role: state.roleFocus, ...period, includeCashback: state.includeCashback, filters: state.filters, dimensions, reference,
    isCashback: (trigger) => isCashbackTrigger(trigger, reference) };
  return { slice: createSelector({ rows: eligible, state, period, dimensions, reference })().rows, query };
}
const byRecord = ({ filters }, query, rows = ROWS) => rows.filter((rating) => filters.every((filter) => filter(rating, query)));
const ids = (rows) => rows.map(({ voc_ccode: id }) => id);

const CUTS = [{}, { includeCashback: false }, { filters: { segment: ['ММБ', 'СБ'] } }, { filters: { trigger: ['Выписка'] }, includeCashback: false },
  { from: '2026-04-15', to: '2026-05-10' }];

for (const [name, indicator, page] of [['ROLE_VOC', ROLE_VOC, 'role-accountant'], ['CHANNEL_VOC', CHANNEL_VOC, 'voc']]) {
  test(`${name}: отбор из записи даёт те же оценки, что срез страницы`, () => {
    for (const rows of [ROWS, SORTED]) for (const channel of ['АБМ', 'НИБ']) for (const cut of CUTS) {
      const { slice, query } = pipeline({ page, channel, ...cut }, rows);
      assert.ok(slice.length > 0 && slice.length < ROWS.length, 'срез не пуст и что-то отсеивает');
      assert.deepEqual(ids(byRecord(indicator, query, rows)), ids(slice), JSON.stringify([channel, cut]));
    }
  });

  test(`${name}: каждый отбор записи что-то меняет`, () => {
    const { slice, query } = pipeline({ page, channel: 'АБМ', includeCashback: false, filters: { segment: ['ММБ'] } });
    for (const dropped of indicator.filters) {
      const without = { filters: indicator.filters.filter((filter) => filter !== dropped) };
      assert.notDeepEqual(ids(byRecord(without, query)), ids(slice), `без ${dropped.name}`);
    }
  });
}
