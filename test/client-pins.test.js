/* U-pin и X-pin в таблице детализации: в ячейках и Excel, но не в копировании из таблицы и не в подсказках */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { buildVerbatimRows } = await import('../site/js/core/verbatim.js');
const { detailSheets } = await import('../site/js/core/export.js');
const { reviewText, tableRow, visibleColumns } = await import('../site/js/blocks/verbatim-table.js');

const PINS = { legalclientid: 'ТЕСТ-U-0000123', legclientauthorizedpersonid: 'ТЕСТ-X-0000123' };

test('пины — строкой как в verbatim, ведущие нули сохраняются; без пина — прочерк', () => {
  const rows = buildVerbatimRows([rating({ voc_ccode: 'A' }), rating({ voc_ccode: 'B' })], { items: {
    A: { client_comment: 'Синтетика.', legalclientid: '0004567', legclientauthorizedpersonid: PINS.legclientauthorizedpersonid },
    B: { client_comment: 'Синтетика без пинов.' },
  } }, {});
  const byId = Object.fromEntries(rows.map((row) => [row.vocCcode, row]));
  assert.equal(byId.A.uPin, '0004567');
  assert.equal(byId.A.xPin, PINS.legclientauthorizedpersonid);
  assert.equal(byId.B.uPin, null);
  const columns = visibleColumns(rows, 'АБМ');
  const labels = columns.map(({ label }) => label);
  assert.deepEqual(labels.slice(labels.indexOf('Роль') + 1, labels.indexOf('Роль') + 3), ['U-pin', 'X-pin'], 'пины — за ролью');
  const cells = tableRow(byId.A, (key, code) => code, columns).children;
  const uCell = cells[labels.indexOf('U-pin')];
  assert.equal(uCell.textContent, '0004567');
  assert.equal(uCell.title ?? '', '', 'пин не уходит в подсказку');
  assert.equal(cells[labels.indexOf('U-pin')].textContent === '—', false);
  assert.equal(tableRow(byId.B, (key, code) => code, columns).children[labels.indexOf('X-pin')].textContent, '—');
});

test('«Скопировать отзыв с контекстом» пинов не содержит', () => {
  const [row] = buildVerbatimRows([rating({ voc_ccode: 'A', segment: 'ММБ' })], { items: { A: { client_comment: 'Синтетика.', ...PINS } } }, {});
  const text = reviewText(row, (key, code) => code, visibleColumns([row], 'АБМ'));
  assert.ok(text.includes('Синтетика.') && text.includes('Сегмент'), 'контекст копируется');
  assert.doesNotMatch(text, /ТЕСТ-U|ТЕСТ-X|U-pin|X-pin/, 'пинов в буфере нет');
});

test('Excel таблицы — лист параметров и все строки с пинами в видимых колонках', () => {
  const context = { state: { channel: 'АБМ', filters: {} }, period: { from: '2026-05-01', to: '2026-05-31' }, label: (key, code) => code };
  const header = ['Дата', 'U-pin', 'X-pin'];
  const sheets = detailSheets(context, { header, rows: [['31.05.26', PINS.legalclientid, PINS.legclientauthorizedpersonid]], extra: [['Поиск по прямой речи', 'выписка']] });
  assert.deepEqual(sheets.map(({ name }) => name), ['Параметры', 'Детализация']);
  assert.deepEqual(sheets[1].rows[0], header);
  assert.equal(sheets[1].rows[1][1], PINS.legalclientid);
  assert.ok(sheets[0].rows.some(([name]) => name === 'Поиск по прямой речи'));
  assert.ok(!sheets[0].rows.flat().some((value) => String(value).includes('ТЕСТ-')), 'пины — только в листе таблицы');
});

test('дата детализации — со временем опроса, когда оно есть; сортировка дня — по времени', async () => {
  const { sortVerbatimRows } = await import('../site/js/blocks/verbatim-table.js');
  const rows = buildVerbatimRows(['A', 'B', 'C'].map((code) => rating({ voc_ccode: code, appeal_date: '2026-05-02' })), { items: {
    A: { client_comment: 'Синтетика.', appeal_time: '09:05' }, B: { client_comment: 'Синтетика.', appeal_time: '18:40' }, C: { client_comment: 'Синтетика.' },
  } }, {});
  const columns = visibleColumns(rows, 'АБМ');
  const dates = sortVerbatimRows(rows, { key: 'date', direction: 'desc' }, columns).map((row) => columns[0].text(row));
  assert.deepEqual(dates, ['02.05.26 18:40', '02.05.26 09:05', '02.05.26']);
});
