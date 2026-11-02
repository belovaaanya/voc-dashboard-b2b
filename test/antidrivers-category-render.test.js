/** J-06: ячейка `ДКО` — жалобы, доля или damage по режиму; срез — с фильтрами шапки (D-42). */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { createBlock } = await import('../site/js/block.js');
const { renderAntidrivers } = await import('../site/js/blocks/antidrivers.js');
const { DIMENSIONS } = await import('../site/js/dimensions.js');
const { createLabels } = await import('../site/js/labels.js');
const { customPeriod } = await import('../site/js/period.js');
const { createSelector } = await import('../site/js/selection.js');

const PERIOD = customPeriod('2026-05-01', '2026-05-02');
const mmb = (date, mark, category) => rating({ appeal_date: date, mark, category, segment: 'ММБ' });
const kb = (date, mark, category) => rating({ appeal_date: date, mark, category, segment: 'КБ' });

/* ММБ 01.05: A — 1 и 3, B — 4, без категории — 5 (VOC среза 3,25); КБ добавляет две жалобы A */
const ROWS = [
  mmb('2026-05-01', 1, 'A'),
  mmb('2026-05-01', 3, 'A'),
  mmb('2026-05-01', 4, 'B'),
  mmb('2026-05-01', 5, null),
  mmb('2026-05-02', 5, 'A'),
  kb('2026-05-01', 2, 'A'),
  kb('2026-05-01', 1, 'A'),
  kb('2026-05-02', 1, 'B'),
];

function contextFor(filters) {
  const state = { channel: 'АБМ', filters, focus: null };
  const select = createSelector({ rows: ROWS, state, period: PERIOD, dimensions: DIMENSIONS, reference: null });
  const current = select();
  return {
    rows: ROWS,
    slice: current.rows,
    previousSlice: current.previous,
    state,
    period: PERIOD,
    previousPeriod: current.previousPeriod,
    reference: null,
    label: createLabels(null),
    select,
    setState() {},
  };
}

const tab = (block, label, text) =>
  block.element.querySelectorAll('.segmented').find((group) => group.attributes['aria-label'] === label)
    ?.children.find((node) => node.dataset.label === text);

function renderCategory(filters, mode = 'Частотность') {
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, contextFor(filters));
  tab(block, 'Разрез антидрайверов', 'ДКО').dispatch('click');
  tab(block, 'Подсветка тепловой карты', mode).dispatch('click');
  const cells = block.element.querySelectorAll('.heatmap-cell');
  const keyOf = (node) => node.attributes['aria-label'].split(', ')[0];
  const rows = [...new Set(cells.map(keyOf))];
  const cell = (key, column) => cells.filter((node) => keyOf(node) === key)[column];
  const legend = block.element.querySelector('.heatmap-legend__note')?.textContent;
  return { rows, cell, legend };
}

const value = (node) => node.textContent;
const label = (node) => node.attributes['aria-label'].replaceAll(' ', ' ');

test('J-06/J-38 ДКО «Частотность» SHOULD show complaint counts narrowed by the header filters and redden the most frequent', () => {
  const all = renderCategory({});
  assert.equal(value(all.cell('A', 0)), '4', 'positive control: без фильтра — жалобы обоих сегментов');

  const { rows, cell, legend } = renderCategory({ segment: ['ММБ'] });
  assert.deepEqual(rows, ['A', 'B'], 'порядок по жалобам за период среза (J-11)');
  assert.deepEqual([0, 1].map((column) => value(cell('A', column))), ['2', '1']);
  assert.deepEqual([0, 1].map((column) => value(cell('B', column))), ['1', '0']);
  assert.match(legend, /число жалоб категории.*чем больше жалоб, тем краснее/);
  assert.match(cell('A', 0).attributes.class, /heatmap-cell--bad/, 'больше жалоб — красная ячейка');
  assert.doesNotMatch(cell('B', 1).attributes.class, /heatmap-cell--(bad|good)/, 'ноль жалоб не подсвечен');
  assert.equal(label(cell('A', 0)), 'A, 01.05.26: 2 жалобы, доля 66,7 %, урон 0,833, VOC среза 3,25');
  assert.doesNotMatch(label(cell('A', 0)), /VOC 2,00|VOC категории/, 'VOC категории не выводится');
});

test('J-06 ДКО share and damage modes SHOULD put the mode value into the cell', () => {
  const share = renderCategory({ segment: ['ММБ'] }, 'Доля');
  assert.deepEqual([value(share.cell('A', 0)), value(share.cell('B', 1))].map((text) => text.replaceAll(' ', ' ')), ['66,7 %', '0,0 %']);
  assert.match(share.legend, /среди жалоб с\sлюбой категорией/);

  const damage = renderCategory({ segment: ['ММБ'] }, 'Урон');
  assert.deepEqual([value(damage.cell('A', 0)), value(damage.cell('B', 0)), value(damage.cell('A', 1))], ['0,833', '−0,250', '0,000']);
  assert.match(damage.cell('A', 0).attributes.class, /heatmap-cell--bad/);
  assert.doesNotMatch(damage.cell('B', 0).attributes.class, /heatmap-cell--/, 'категория выше VOC среза не подсвечена');
  assert.match(damage.legend, /VOC среза − VOC жалоб категории/);
});
