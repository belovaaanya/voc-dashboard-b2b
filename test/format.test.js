import { test } from 'node:test';
import assert from 'node:assert/strict';

import { formatDays, formatRatings, formatSigned, monthName, plural } from '../site/js/core/format.js';

test('FMT-1 counts SHOULD agree with the noun in Russian', () => {
  const forms = ['оценка', 'оценки', 'оценок'];
  assert.deepEqual([0, 1, 2, 4, 5, 11, 14, 21, 22, 25, 111].map((count) => plural(count, forms)), [
    'оценок', 'оценка', 'оценки', 'оценки', 'оценок', 'оценок', 'оценок', 'оценка', 'оценки', 'оценок', 'оценок',
  ]);
  assert.equal(formatRatings(1234), '1 234 оценки', 'число и слово не разрываются переносом');
});

test('FMT-2 signed numbers SHOULD carry a plus for growth, the minus sign U+2212 for a fall and no sign at zero', () => {
  assert.deepEqual([2.46, -0.25, 0, Number.NaN].map((value) => formatSigned(value, 1)), ['+2,5', '−0,3', '0,0', '—']);
});

test('J-180 общие подписи блоков экспортируются из core/format.js', async () => {
  const format = await import('../site/js/core/format.js');
  for (const name of ['plural', 'formatRatings', 'formatDateRange', 'quoted']) assert.equal(typeof format[name], 'function', name);
  assert.equal(format.MONTHS.length, 12);
  assert.equal(format.MONTHS[0], 'янв');
});

test('J-182 monthName: месяц словом из месяца и дня, вне диапазона — прочерк', () => {
  assert.equal(monthName('2026-05'), 'май');
  assert.equal(monthName('2026-12-31'), 'декабрь');
  assert.equal(monthName('2026-01-01'), 'январь');
  assert.equal(monthName('2026-13'), '—');
});

test('formatDays согласует слово с числом и не разрывает их переносом', () => {
  assert.deepEqual([21, 22, 38, 111].map(formatDays), ['21\u00a0день', '22\u00a0дня', '38\u00a0дней', '111\u00a0дней']);
});
