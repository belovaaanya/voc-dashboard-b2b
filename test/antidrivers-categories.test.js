/** Разрез «ДКО» в антидрайверах: частотность, доля и урон категорий негатива на главной и «Для аналитика». */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { createLabels } from '../site/js/core/labels.js';
import { customPeriod } from '../site/js/core/period.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { createSelector } from '../site/js/state/selection.js';

installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderAntidrivers } = await import('../site/js/blocks/antidrivers.js');
const { driverChip } = await import('../site/js/components/driver-chip.js');

const CUT = 'Ключевые срезы: разрез';
const METRIC = 'Показатель категорий негатива';
const COLOUR = 'Подсветка тепловой карты';

const fact = (date, mark, category) => rating({ appeal_date: date, mark, category, operations: ['Платежи'] });
/* 1 мая: VOC 3,00; потери «Сбои» 4 + 2, «Тарифы» 2 — урон 2 × 6/8 и 2 × 2/8. 2 мая жалоб нет */
const ROWS = [
  fact('2026-05-01', 1, 'Сбои'),
  fact('2026-05-01', 3, 'Сбои'),
  fact('2026-05-01', 3, 'Тарифы'),
  fact('2026-05-01', 5, null),
  fact('2026-05-02', 5, null),
  fact('2026-05-03', 1, 'Тарифы'),
];

function contextFor({ rows = ROWS, analyst = false } = {}) {
  const period = customPeriod('2026-05-01', '2026-05-03');
  const state = { channel: 'АБМ', filters: {}, focus: null };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference: null });
  const current = select();
  const context = { rows, state, period, reference: null, select, label: createLabels(null), slice: current.rows,
    previousSlice: current.previous, previousPeriod: current.previousPeriod, analyst, step: 'day',
    setState(next) { context.picked = next; } };
  return context;
}

const group = (block, label) => block.element.querySelectorAll('.segmented').find((node) => node.getAttribute('aria-label') === label);
const tabs = (block, label) => [...(group(block, label)?.children ?? [])].map((node) => node.dataset.label);
const click = (block, label, text) => [...group(block, label).children].find((node) => node.dataset.label === text).dispatch('click');
const plain = (text) => text.replaceAll('\u00a0', ' ');
const values = (block) => block.element.querySelectorAll('.heatmap-cell__value').map((node) => plain(node.textContent));
const counts = (block) => block.element.querySelectorAll('.heatmap__freq').map((node) => plain(node.textContent));
const cellNames = (block) => block.element.querySelectorAll('.heatmap-cell').map((node) => plain(node.getAttribute('aria-label')));

function openCategories(context = contextFor()) {
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, context);
  click(block, CUT, 'Категории негатива');
  /* Показатель — память страницы: каждый тест начинает с частотности */
  if (group(block, METRIC)) click(block, METRIC, 'Частотность');
  return block;
}

test('J-504 ДКО SHOULD open on the share by default', async () => {
  const { renderAntidrivers: fresh } = await import(`../site/js/blocks/antidrivers.js?fresh=${Date.now()}`);
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  fresh(block, contextFor());
  click(block, CUT, 'Категории негатива');
  const selected = [...group(block, METRIC).children].find((node) => node.getAttribute('aria-selected') === 'true');
  assert.equal(selected.dataset.label, 'Доля');
  assert.deepEqual([values(block)[0], values(block)[3]], ['66,7 %', '33,3 %']);
});

test('ДКО on the main page SHOULD switch complaints, share and damage in the cells', () => {
  const block = openCategories();
  assert.deepEqual(tabs(block, METRIC), ['Частотность', 'Доля', 'Урон']);
  assert.equal(group(block, COLOUR), undefined, '«План / Урон / Влияние» — не про ДКО');
  const shownOnDayOne = () => [values(block)[0], values(block)[3]];
  assert.deepEqual(shownOnDayOne(), ['2', '1']);
  assert.deepEqual(counts(block), [], 'частотность уже в ячейках');
  click(block, METRIC, 'Доля');
  assert.deepEqual(shownOnDayOne(), ['66,7 %', '33,3 %']);
  assert.deepEqual(counts(block), ['2', '—', '0', '1', '—', '1'], 'число жалоб остаётся справа: ноль и «жалоб нет» различимы');
  assert.match(block.element.querySelector('.heatmap__freq-group').textContent, /^Жалоб$/);
  click(block, METRIC, 'Урон');
  assert.deepEqual(shownOnDayOne(), ['1,500', '0,500']);
  assert.match(cellNames(block)[0], /^Сбои, .*: 2 жалобы, доля жалоб 66,7 %, урон 1,500, VOC среза 3,00\./);
  assert.match(cellNames(block)[1], /нет жалоб с категорией/, 'день без жалоб — не ноль');
});

test('ДКО metric SHOULD NOT change the colour mode of the other cuts', () => {
  const context = contextFor({ analyst: true });
  const block = openCategories(context);
  click(block, CUT, 'Триггеры');
  click(block, COLOUR, 'Влияние');
  click(block, CUT, 'Категории негатива');
  click(block, METRIC, 'Доля');
  click(block, CUT, 'Триггеры');
  const selected = [...group(block, COLOUR).children].find((node) => node.getAttribute('aria-selected') === 'true');
  assert.equal(selected.dataset.label, 'Влияние');
  click(block, COLOUR, 'План');
});

test('ДКО row SHOULD be pickable and named in the chip', () => {
  const context = contextFor();
  const block = openCategories(context);
  block.element.querySelector('.heatmap__row-pick').dispatch('click');
  assert.deepEqual(context.picked.driver, { cut: 'category', key: 'Сбои' });
  assert.match(driverChip({ ...context, state: context.picked }).textContent, /Категория.*Сбои/);
});

test('ДКО without categories SHOULD say so and keep the cut switch', () => {
  const block = openCategories(contextFor({ rows: [fact('2026-05-01', 1, null)] }));
  assert.match(block.element.textContent, /Нет категорий негатива/);
  assert.ok(tabs(block, CUT).includes('Триггеры'));
});
