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
  assert.equal(shares.get('Тишина').gapShare, 0);
});

test('element rated only 5 in a period below 5 SHOULD take a plain zero share, not a negative zero', () => {
  const shares = sharesOf([on('2026-05-01', 5, ['Довольный']), on('2026-05-01', 3, ['Платёж'])]);
  assert.ok(Object.is(shares.get('Довольный').gapShare, 0));
});

test('empty period SHOULD give neither damage nor share', () => {
  assert.deepEqual(periodGapShares([{ key: 'Платёж', mentions: 0, voc: null }], []).get('Платёж'), { damage: null, gapShare: null });
});

const reference = { operations: { АБМ: { Платёж: { product: 'П1', kp: 'КП1' }, Выписка: { product: 'П2', kp: 'КП2' } } } };

function render(rows, { analyst = false, cut = 'Триггеры', focus = null } = {}) {
  const span = customPeriod('2026-05-01', '2026-05-02');
  const state = { channel: 'АБМ', filters: {}, focus };
  const select = createSelector({ rows, state, period: span, dimensions: DIMENSIONS, reference });
  const ctx = { rows, state, period: span, reference, select, label: createLabels(reference), slice: select().rows,
    previousSlice: select().previous, previousPeriod: select().previousPeriod, analyst, setState() {} };
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, ctx);
  [...block.element.querySelectorAll('.segmented').find((group) => group.getAttribute('aria-label') === 'Ключевые срезы: разрез').children]
    .find((tab) => tab.dataset.label === cut).dispatch('click');
  return block;
}

const pick = (block, key) => block.element.querySelectorAll('.heatmap__row-pick').find((button) => button.dataset.pickKey === key);
const marks = (block) => block.element.querySelectorAll('.heatmap__gap-share');

test('main page row SHOULD carry its share of the gap to 5 and name both numbers for the screen reader', () => {
  const block = render(period());
  const button = pick(block, 'Платёж');
  assert.equal(block.element.querySelector('.heatmap__gap-share-head').textContent, 'ОценокУрон');
  const mark = button.querySelector('.heatmap__gap-share');
  assert.equal(mark.textContent, '75,0\u00a0%');
  assert.equal(mark.getAttribute('aria-hidden'), 'true');
  assert.equal(button.querySelector('.heatmap__mentions').textContent, '3');
  assert.equal(button.getAttribute('aria-description'), '3 оценки с упоминанием. Урон за период: 75,0\u00a0% разрыва до 5 · урон −0,750 VOC');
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
  assert.equal(marks(render(period(), { cut: 'Категории негатива' })).length, 0);
});

test('selected day SHOULD measure the share against the gap of that day only', () => {
  /* 01.05: VOC 4 из «3» платежа и «5» выписки — весь разрыв дня у платежа; 02.05 разрыв дала бы выписка */
  const rows = [on('2026-05-01', 3, ['Платёж']), on('2026-05-01', 5, ['Выписка']), on('2026-05-02', 1, ['Выписка']), on('2026-05-02', 5, ['Платёж'])];
  const day = render(rows, { focus: '2026-05-01' });
  assert.equal(pick(day, 'Платёж').querySelector('.heatmap__gap-share').textContent, '100,0\u00a0%');
  assert.equal(pick(render(rows), 'Платёж').querySelector('.heatmap__gap-share').textContent, '33,3\u00a0%', 'positive control: за период — другая доля');
});

test('version rows SHOULD measure the share against the gap of their own OS', () => {
  const version = (os, mark, number) => rating({ device_os: os, app_version: number, mark, operations: ['Платёж'], category: 'Категория' });
  /* iOS: 5.0 даёт весь разрыв своей ОС; оценки Android в знаменатель iOS не входят */
  const rows = [version('ios', 3, '5.0'), version('ios', 5, '5.1'), version('android', 1, '7.0'), version('android', 5, '7.1')];
  const block = render(rows, { cut: 'Версии' });
  const shareOf = (key) => pick(block, key).querySelector('.heatmap__gap-share').textContent;
  assert.equal(shareOf('iOS 5.0'), '100,0\u00a0%');
  assert.equal(shareOf('Android 7.0'), '100,0\u00a0%');
});

test('click on the damage mark SHOULD stay with its hint and not reach the row button', () => {
  let stopped = false;
  pick(render(period()), 'Платёж').querySelector('.heatmap__gap-share').dispatch('click', { stopPropagation() { stopped = true; } });
  assert.equal(stopped, true);
});

const orderBy = (block, label) => [...block.element.querySelectorAll('.segmented')
  .find((group) => group.getAttribute('aria-label') === 'Ключевые срезы: порядок строк').children]
  .find((tab) => tab.dataset.label === label).dispatch('click');
const rowKeys = (block) => block.element.querySelectorAll('.heatmap__row-pick').map((button) => button.dataset.pickKey);

/* «Выписка» частая, но почти без урона; «Платёж» реже, зато весь разрыв — его */
const damageVsFrequency = () => [
  on('2026-05-01', 1, ['Платёж']),
  on('2026-05-01', 5, ['Выписка']),
  on('2026-05-02', 5, ['Выписка']),
  on('2026-05-02', 4, ['Выписка']),
];

test('order by damage SHOULD put the biggest share of the gap first, and frequency SHOULD bring the default order back', () => {
  const block = render(damageVsFrequency());
  assert.deepEqual(rowKeys(block), ['Выписка', 'Платёж'], 'positive control: по частотности первой идёт частая строка');
  orderBy(block, 'По урону');
  assert.deepEqual(rowKeys(block), ['Платёж', 'Выписка']);
  assert.match(block.element.querySelector('.heatmap-pagination__status').textContent, /^По урону · /);
  orderBy(block, 'По частотности');
  assert.deepEqual(rowKeys(block), ['Выписка', 'Платёж']);
  assert.match(block.element.querySelector('.heatmap-pagination__status').textContent, /^По частотности · /);
});

test('row order control SHOULD live only where rows carry damage: not in the analyst section, not on ДКО', () => {
  const control = (block) => block.element.querySelectorAll('.segmented').find((group) => group.getAttribute('aria-label') === 'Ключевые срезы: порядок строк');
  assert.ok(control(render(period())), 'positive control: на главной переключатель есть');
  assert.equal(control(render(period(), { analyst: true })), undefined);
  assert.equal(control(render(period(), { cut: 'Категории негатива' })), undefined);
});
