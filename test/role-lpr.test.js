/* ЛПР и Альфа-Босс — разные роли: ЛПР скрыт только на странице ролей, в фильтре «Роли» и таблице детализации он есть */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { channelDimensions } = await import('../site/js/core/dimensions.js');
const { buildVerbatimRows } = await import('../site/js/core/verbatim.js');
const { tableRow, visibleColumns } = await import('../site/js/blocks/verbatim-table.js');

test('фильтр «Роли» SHOULD list ЛПР and Альфа-Босс as two values', () => {
  const rows = [rating({ voc_ccode: 'A', role: 'ЛПР' }), rating({ voc_ccode: 'B', role: 'Альфа-Босс' })];
  const role = channelDimensions(rows, 'АБМ', null).find(({ key }) => key === 'role');
  assert.deepEqual(role.options, ['Альфа-Босс', 'ЛПР']);
});

test('таблица детализации SHOULD show ЛПР in the role column', () => {
  const [row] = buildVerbatimRows([rating({ voc_ccode: 'A', role: 'ЛПР' })], { items: { A: { client_comment: 'Синтетика.' } } }, {});
  const columns = visibleColumns([row], 'АБМ');
  const cells = tableRow(row, (key, code) => code, columns).children;
  assert.equal(cells[columns.findIndex(({ key }) => key === 'role')].textContent, 'ЛПР');
});
