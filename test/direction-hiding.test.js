/** J-26: старые скрытые фильтры не ограничивают срез; расчётный разрез сохранён. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { channelDimensions, DIMENSIONS, servableFilters } from '../site/js/core/dimensions.js';
import { readState, toSearch } from '../site/js/state/url-state.js';
import { createSelector } from '../site/js/state/selection.js';
import { resolveState } from '../site/js/state/resolve-state.js';
import { buildVerbatimRows, filterVerbatimRows, verbatimFilterOptions } from '../site/js/core/verbatim.js';
import { visibleColumns } from '../site/js/blocks/verbatim-table.js';
import { rating } from './helpers/ratings.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const period = { from: '2026-05-01', to: '2026-05-31' };
const reference = { operations: { АБМ: { A: { kp: 'D1' }, B: { kp: 'D2' } } } };
const rows = [
  rating({ voc_ccode: 'A', segment: 'S', operations: ['A'] }),
  rating({ voc_ccode: 'B', segment: 'S', operations: ['B'] }),
];

/* Нормализация фильтров — настоящая resolveState, без bootstrap/fetch пользовательских файлов */
function normalizeRequestedFilters(requested) {
  const manifestPeriod = { from: '2026-05-01', to: '2026-05-31' };
  return resolveState({ channel: 'АБМ', ...requested }, { rows, reference, channels: ['АБМ'], fallbackPeriod: period, manifestPeriod }).state.filters;
}

/* Модульный tableFilters нельзя восстановить через новый скрытый UI. Исполняем
   штатную нормализацию с legacy state без test-only hooks в production. */
function normalizeLegacyTableFilters(legacyFilters, detailRows, columns) {
  const source = read('site/js/blocks/verbatim-table.js');
  const start = source.indexOf('function keepReachableFilters(');
  assert.ok(start >= 0);
  const declaration = source.slice(start, source.indexOf('\n}', start) + 2);
  return new Function('legacyFilters', 'rows', 'columns', 'verbatimFilterOptions',
    `let tableFilters = legacyFilters;\n${declaration}\nkeepReachableFilters(rows, columns);\nreturn tableFilters;`)(legacyFilters, detailRows, columns, verbatimFilterOptions);
}

test('J-26 old global cp URL is normalized away while visible filters survive', () => {
  const requested = readState('?channel=АБМ&cp=D1&domain=Платежи&segment=S');
  const dimensions = channelDimensions(rows, 'АБМ', reference);
  assert.deepEqual(servableFilters(requested.filters, dimensions), { segment: ['S'], cp: ['D1'], domain: ['Платежи'] }, 'positive control: valid legacy direction really narrows data');
  const state = { ...requested, filters: normalizeRequestedFilters(requested) };
  assert.deepEqual(state.filters, { segment: ['S'] });
  assert.ok(!new URLSearchParams(toSearch(state)).has('cp'));
  assert.equal(createSelector({ rows, state, period, dimensions: DIMENSIONS, reference })().rows.length, 2);
  assert.deepEqual(normalizeRequestedFilters({}), {});
});

test('J-26 hidden direction filter is removed from legacy table state without dropping visible filters', () => {
  const text = { items: { A: { client_comment: 'Synthetic A' }, B: { client_comment: 'Synthetic B' } } };
  const detailRows = buildVerbatimRows(rows, text, reference);
  const legacyFilters = { cps: ['D1'], segment: ['S'] };
  assert.equal(filterVerbatimRows(detailRows, legacyFilters).length, 1, 'positive control: stale direction filters one of two ratings');
  const filters = normalizeLegacyTableFilters(legacyFilters, detailRows, visibleColumns(detailRows, 'АБМ'));
  assert.deepEqual(filters, { segment: ['S'] });
  assert.equal(filterVerbatimRows(detailRows, filters).length, 2);
  assert.deepEqual(legacyFilters, { cps: ['D1'], segment: ['S'] });
  assert.deepEqual(detailRows.map(({ cps }) => cps), [['D1'], ['D2']], 'source-backed mapping is retained');
  assert.equal(createSelector({ rows, state: { channel: 'АБМ', filters: { cp: ['D1'] } }, period, dimensions: DIMENSIONS, reference })().rows.length, 1, 'other blocks can still compute the direction cut');
});

test('старая ссылка с фильтром продуктов открывается и не сужает срез молча: продукт убран из шапки', () => {
  const productReference = { operations: { АБМ: { A: { product: 'P1' }, B: { product: 'P2' } } } };
  const requested = readState('?channel=АБМ&product=P1&segment=S');
  assert.deepEqual(requested.filters.product, ['P1'], 'positive control: параметр читается из адреса');
  const filters = resolveState({ channel: 'АБМ', ...requested }, { rows, reference: productReference, channels: ['АБМ'], fallbackPeriod: period,
    manifestPeriod: { from: '2026-05-01', to: '2026-05-31' } }).state.filters;
  assert.equal(filters.product, undefined, 'фильтр продукта снят');
  assert.deepEqual(filters.segment, ['S'], 'видимые фильтры сохранены');
  assert.ok(!new URLSearchParams(toSearch({ ...requested, filters })).has('product'), 'дописанный адрес — без product');
});
