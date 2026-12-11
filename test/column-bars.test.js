/**
 * Столбики ряда (columnBars): подпись значения — в потоке над столбиком, на максимуме, одном столбике и многих.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument, readableText } from './fake-dom.js';

installFakeDocument();
const { columnBars, labelledColumns } = await import('../site/js/components/column-bars.js');

const columnsOf = (chart) => chart.querySelectorAll('.column-bars__column');
const barOf = (column) => column.querySelector('.column-bars__bar');

test('максимум — столбик во всю дорожку, число над ним в потоке колонки, а не поверх графика', () => {
  const chart = columnBars([3, 12, 0, null], { label: (value) => (value === null ? null : String(value)) });
  const columns = columnsOf(chart);
  assert.deepEqual(columns.map((column) => barOf(column).style.getPropertyValue('--bar')), ['0.25', '1', '0', '0']);
  const peak = columns[1];
  assert.equal(peak.children[0].attributes.class, 'column-bars__value', 'подпись — первой в колонке, над столбиком');
  assert.equal(readableText(peak.children[0]), '12');
  assert.equal(peak.children[1], barOf(peak));
  assert.ok(!barOf(peak).attributes.class.includes('--empty'), 'positive control: у ненулевого столбика своя высота');
  assert.ok(barOf(columns[2]).attributes.class.includes('column-bars__bar--empty'), 'ноль — столбик без минимальной высоты');
  assert.ok(barOf(columns[3]).attributes.class.includes('column-bars__bar--empty'), 'нет значения — столбика нет');
  assert.equal(readableText(columns[3].children[0]).trim(), '', 'и подписи нет');
});

test('один столбик — подписан, шаг без прижатия к краю; при нескольких крайние шаги прижаты к краям графика', () => {
  const single = columnBars([5], { label: String, axis: ['май 26'] });
  assert.equal(barOf(columnsOf(single)[0]).style.getPropertyValue('--bar'), '1', 'единственный столбик — во всю дорожку');
  assert.equal(single.querySelector('.column-bars__tick').attributes.class, 'column-bars__tick');
  const many = columnBars([1, 2, 3], { label: String, axis: ['a', '', 'c'] });
  assert.deepEqual(many.querySelectorAll('.column-bars__tick').map((tick) => tick.attributes.class),
    ['column-bars__tick column-bars__tick--start', 'column-bars__tick', 'column-bars__tick column-bars__tick--end']);
  assert.equal(readableText(many.querySelectorAll('.column-bars__tick')[1]).trim(), '', 'пустой шаг держит высоту строки, но без текста');
});

test('labelledColumns: до предела подписаны все; при многих — максимум всегда, соседние подписи не ближе шага', () => {
  assert.deepEqual([...labelledColumns([4, 7, 1], 8)], [0, 1, 2]);
  assert.deepEqual([...labelledColumns([9], 8)], [0], 'один столбик');
  const values = Array.from({ length: 26 }, (_, index) => (index === 13 ? 99 : index % 5));
  const chosen = [...labelledColumns(values, 8)].sort((left, right) => left - right);
  assert.ok(chosen.includes(13), 'максимум подписан, даже если не попал на шаг сетки');
  assert.ok(chosen.includes(25), 'последний подписан');
  assert.ok(chosen.length <= 8 && chosen.length >= 6, `подписей ${chosen.length} — не больше предела`);
  const spacing = Math.ceil(26 / 8);
  assert.ok(chosen.every((index, at) => at === 0 || index - chosen[at - 1] >= spacing), 'соседние подписи не наезжают');
  assert.ok(!chosen.includes(12) && !chosen.includes(14), 'positive control: соседи максимума уступили ему место');
});
