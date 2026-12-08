import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { createLabels } from '../site/js/core/labels.js';
import { customPeriod } from '../site/js/core/period.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { voc } from '../site/js/core/metrics.js';
import { createSelector } from '../site/js/state/selection.js';
import { frequentElements, periodGapShares } from '../site/js/core/antidrivers.js';
installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderAntidrivers } = await import('../site/js/blocks/antidrivers.js');

const byOperations = (row) => row.operations;
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} ≠ ${expected}`);
const on = (appealDate, mark, operations) => rating({ appeal_date: appealDate, mark, operations, category: 'Категория' });
const sharesOf = (ratings) => periodGapShares(frequentElements(ratings, byOperations, createLabels({})), ratings);

/* Урон по определению D-46: VOC периода минус VOC, в котором все оценки с элементом заменены на 5 */
const literalDamage = (ratings, key) => voc(ratings) - voc(ratings.map((row) => (row.operations.includes(key) ? { ...row, mark: 5 } : row)));

/* VOC = 4, разрыв до 5 — 1; оценка «4» упоминает оба элемента и поднимается целиком у каждого */
const period = () => [
  on('2026-05-01', 3, ['Платёж']),
  on('2026-05-02', 5, ['Платёж']),
  on('2026-05-01', 4, ['Выписка']),
  on('2026-05-02', 4, ['Платёж', 'Выписка']),
];

test('gap share SHOULD be the D-46 damage over the whole period divided by the gap of its VOC to 5', () => {
  const ratings = period();
  const shares = sharesOf(ratings);
  near(shares.get('Платёж').damage, literalDamage(ratings, 'Платёж'));
  near(shares.get('Платёж').gapShare, -literalDamage(ratings, 'Платёж') / (5 - voc(ratings)));
  near(shares.get('Платёж').gapShare, 0.75);
});

test('gap shares SHOULD be able to add up to more than 100 %: a rating with two elements lifts both', () => {
  const shares = sharesOf(period());
  near(shares.get('Платёж').gapShare + shares.get('Выписка').gapShare, 1.25);
});

test('period VOC of 5 SHOULD leave no gap to share: no mark', () => {
  const ratings = [on('2026-05-01', 5, ['Платёж']), on('2026-05-02', 5, ['Выписка'])];
  const shares = sharesOf(ratings);
  assert.equal(shares.get('Платёж').gapShare, null);
  assert.equal(shares.get('Платёж').damage, 0);
});

test('element without ratings in the period SHOULD take no share of the gap', () => {
  const shares = periodGapShares([{ key: 'Тишина', mentions: 0, voc: null }], period());
  assert.equal(Math.abs(shares.get('Тишина').damage), 0);
  assert.equal(shares.get('Тишина').gapShare, 0, 'ноль, а не «−0,0 %»');
});

test('empty period SHOULD give neither damage nor share', () => {
  assert.deepEqual(periodGapShares([{ key: 'Платёж', mentions: 0, voc: null }], []).get('Платёж'), { damage: null, gapShare: null });
});

const reference = { operations: { АБМ: { Платёж: { product: 'П1', kp: 'КП1' }, Выписка: { product: 'П2', kp: 'КП2' } } } };

function render(rows, { analyst = false, cut = 'Триггеры' } = {}) {
  const span = customPeriod('2026-05-01', '2026-05-02');
  const state = { channel: 'АБМ', filters: {}, focus: null };
  const select = createSelector({ rows, state, period: span, dimensions: DIMENSIONS, reference });
  const ctx = { rows, state, period: span, reference, select, label: createLabels(reference), slice: select().rows,
    previousSlice: select().previous, previousPeriod: select().previousPeriod, analyst, setState() {} };
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, ctx);
  [...block.element.querySelectorAll('.segmented').find((group) => group.getAttribute('aria-label') === 'Разрез антидрайверов').children]
    .find((tab) => tab.dataset.label === cut).dispatch('click');
  return block;
}

const pick = (block, key) => block.element.querySelectorAll('.heatmap__row-pick').find((button) => button.dataset.pickKey === key);
const marks = (block) => block.element.querySelectorAll('.heatmap__gap-share');

test('main page row SHOULD carry its share of the gap to 5 and name both numbers for the screen reader', () => {
  const block = render(period());
  const button = pick(block, 'Платёж');
  assert.equal(block.element.querySelector('.heatmap__gap-share-head').textContent, 'Урон');
  const mark = button.querySelector('.heatmap__gap-share');
  assert.equal(mark.textContent, '75,0\u00a0%');
  assert.equal(mark.getAttribute('aria-hidden'), 'true');
  assert.equal(button.getAttribute('aria-description'), 'Урон за период: 75,0\u00a0% разрыва до 5 · урон −0,750 VOC');
});

test('main page map at VOC 5 SHOULD carry no damage mark', () => {
  const block = render([on('2026-05-01', 5, ['Платёж'])]);
  assert.equal(marks(block).length, 0);
  assert.equal(block.element.querySelector('.heatmap__gap-share-head'), null, 'без чисел нет и подписи над ними');
});

test('analyst section SHOULD keep its damage colour mode without the row mark', () => {
  assert.equal(marks(render(period(), { analyst: true })).length, 0);
});

test('ДКО map SHOULD carry no row mark: its cells are already damage of complaints', () => {
  assert.equal(marks(render(period(), { cut: 'ДКО' })).length, 0);
});
