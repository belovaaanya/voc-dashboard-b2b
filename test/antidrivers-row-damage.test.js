import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { createLabels } from '../site/js/core/labels.js';
import { customPeriod } from '../site/js/core/period.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { voc } from '../site/js/core/metrics.js';
import { createSelector } from '../site/js/state/selection.js';
import { frequentElements, periodDamages } from '../site/js/core/antidrivers.js';
installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderAntidrivers } = await import('../site/js/blocks/antidrivers.js');

const byOperations = (row) => row.operations;
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} ≠ ${expected}`);
const on = (appealDate, mark, operations) => rating({ appeal_date: appealDate, mark, operations, category: 'Категория' });
const damagesOf = (ratings) => periodDamages(frequentElements(ratings, byOperations, createLabels({})), ratings);

/* Урон по определению D-46: VOC периода минус VOC, в котором все оценки с элементом заменены на 5 */
const literalDamage = (ratings, key) => voc(ratings) - voc(ratings.map((row) => (row.operations.includes(key) ? { ...row, mark: 5 } : row)));

/* VOC = 4, разрыв до 5 — 1; оценка «4» упоминает оба элемента и поднимается целиком у каждого */
const period = () => [
  on('2026-05-01', 3, ['Платёж']),
  on('2026-05-02', 5, ['Платёж']),
  on('2026-05-01', 4, ['Выписка']),
  on('2026-05-02', 4, ['Платёж', 'Выписка']),
];

test('row damage SHOULD be the D-46 damage over the whole period', () => {
  const ratings = period();
  const damages = damagesOf(ratings);
  near(damages.get('Платёж'), literalDamage(ratings, 'Платёж'));
  near(damages.get('Платёж'), -0.75);
});

test('row damages SHOULD be able to exceed the gap to 5 together: a rating with two elements lifts both', () => {
  const ratings = period();
  const damages = damagesOf(ratings);
  near(damages.get('Платёж') + damages.get('Выписка'), -1.25);
  assert.ok(1.25 > 5 - voc(ratings));
});

test('period VOC of 5 SHOULD leave nothing to lose: no damage', () => {
  const damages = damagesOf([on('2026-05-01', 5, ['Платёж']), on('2026-05-02', 5, ['Выписка'])]);
  assert.deepEqual([...damages.values()], [null, null]);
});

test('element without ratings or rated only 5 in a period below 5 SHOULD have zero damage, not a missing one', () => {
  assert.equal(Math.abs(periodDamages([{ key: 'Тишина', mentions: 0, voc: null }], period()).get('Тишина')), 0);
  assert.equal(Math.abs(damagesOf([on('2026-05-01', 5, ['Довольный']), on('2026-05-01', 3, ['Платёж'])]).get('Довольный')), 0);
});

test('empty period SHOULD give no damage', () => {
  assert.equal(periodDamages([{ key: 'Платёж', mentions: 0, voc: null }], []).get('Платёж'), null);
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
const damageText = (button) => button.querySelector('.heatmap__damage').textContent;
const marks = (block) => block.element.querySelectorAll('.heatmap__damage');

test('main page row SHOULD carry its damage in VOC points and explain it in the hint and for the screen reader', () => {
  const block = render(period());
  const button = pick(block, 'Платёж');
  assert.equal(block.element.querySelector('.heatmap__row-totals-head').textContent, 'ОценокУрон');
  const mark = button.querySelector('.heatmap__damage');
  assert.equal(mark.textContent, '−0,750');
  assert.equal(mark.getAttribute('aria-hidden'), 'true');
  assert.equal(button.querySelector('.heatmap__mentions').textContent, '3');
  assert.equal(button.getAttribute('aria-description'), '3 оценки с упоминанием. Урон за период: −0,750. VOC был бы выше на 0,750, если бы все оценки с элементом были 5');
  assert.equal(mark.getAttribute('aria-description'), 'Урон за период\nVOC был бы выше на 0,750, если бы все оценки с элементом были 5');
  assert.doesNotMatch(button.textContent + button.getAttribute('aria-description'), /%|разрыв/);
});

test('row whose ratings are all 5 SHOULD show a plain zero and say that VOC would not change', () => {
  const button = pick(render([on('2026-05-01', 5, ['Выписка']), on('2026-05-01', 3, ['Платёж'])]), 'Выписка');
  assert.equal(damageText(button), '0,000');
  assert.match(button.getAttribute('aria-description'), /Урон за период: 0,000\. VOC не изменился бы, если бы/);
});

test('damage that rounds to zero SHOULD say that VOC would hardly change, not that it would not', () => {
  const rows = [on('2026-05-01', 4, ['Выписка']), ...Array.from({ length: 2500 }, () => on('2026-05-01', 5, ['Платёж']))];
  const button = pick(render(rows), 'Выписка');
  assert.equal(damageText(button), '0,000');
  assert.match(button.getAttribute('aria-description'), /VOC почти не изменился бы, если бы/);
});

test('main page map at VOC 5 SHOULD carry no damage mark', () => {
  const block = render([on('2026-05-01', 5, ['Платёж'])]);
  assert.equal(marks(block).length, 0);
  assert.equal(block.element.querySelector('.heatmap__row-totals-head'), null, 'без чисел нет и подписи над ними');
});

test('analyst section SHOULD keep its damage colour mode without the row mark', () => {
  assert.equal(marks(render(period(), { analyst: true })).length, 0);
});

test('ДКО map SHOULD carry no row mark: its cells are already damage of complaints', () => {
  assert.equal(marks(render(period(), { cut: 'Категории негатива' })).length, 0);
});

test('selected day SHOULD measure the damage over the ratings of that day only', () => {
  /* 01.05 — две оценки, «3» платежа теряет 2 из 5: −1; за период — те же 2 на четыре оценки */
  const rows = [on('2026-05-01', 3, ['Платёж']), on('2026-05-01', 5, ['Выписка']), on('2026-05-02', 1, ['Выписка']), on('2026-05-02', 5, ['Платёж'])];
  const day = render(rows, { focus: '2026-05-01' });
  assert.equal(damageText(pick(day, 'Платёж')), '−1,000');
  assert.equal(damageText(pick(render(rows), 'Платёж')), '−0,500', 'positive control: за период — другой урон');
});

const version = (os, mark, number) => rating({ device_os: os, app_version: number, mark, operations: ['Платёж'], category: 'Категория' });

test('version rows SHOULD measure the damage over the ratings of their own OS and name that OS', () => {
  const rows = [version('ios', 3, '5.0'), version('ios', 5, '5.1'), version('android', 1, '7.0'), version('android', 5, '7.1')];
  const block = render(rows, { cut: 'Версии' });
  /* Оценки Android в знаменатель iOS не входят: −2/2, а не −2/4 */
  assert.equal(damageText(pick(block, 'iOS 5.0')), '−1,000');
  assert.equal(damageText(pick(block, 'Android 7.0')), '−2,000');
  assert.match(pick(block, 'iOS 5.0').getAttribute('aria-description'), /VOC iOS был бы выше на 1,000/);
});

test('click on the damage mark SHOULD stay with its hint and not reach the row button', () => {
  let stopped = false;
  pick(render(period()), 'Платёж').querySelector('.heatmap__damage').dispatch('click', { stopPropagation() { stopped = true; } });
  assert.equal(stopped, true);
});

const orderBy = (block, label) => [...block.element.querySelectorAll('.segmented')
  .find((group) => group.getAttribute('aria-label') === 'Ключевые срезы: порядок строк').children]
  .find((tab) => tab.dataset.label === label).dispatch('click');
const rowKeys = (block) => block.element.querySelectorAll('.heatmap__row-pick').map((button) => button.dataset.pickKey);

/* «Выписка» частая, но почти без урона; «Платёж» реже, зато теряет больше */
const damageVsFrequency = () => [
  on('2026-05-01', 1, ['Платёж']),
  on('2026-05-01', 5, ['Выписка']),
  on('2026-05-02', 5, ['Выписка']),
  on('2026-05-02', 4, ['Выписка']),
];

test('order by damage SHOULD put the strongest damage first, and frequency SHOULD bring the default order back', () => {
  const block = render(damageVsFrequency());
  assert.deepEqual(rowKeys(block), ['Выписка', 'Платёж'], 'positive control: по частотности первой идёт частая строка');
  orderBy(block, 'По урону');
  assert.deepEqual(rowKeys(block), ['Платёж', 'Выписка']);
  assert.match(block.element.querySelector('.heatmap-pagination__status').textContent, /^По урону · /);
  orderBy(block, 'По частотности');
  assert.deepEqual(rowKeys(block), ['Выписка', 'Платёж']);
  assert.match(block.element.querySelector('.heatmap-pagination__status').textContent, /^По частотности · /);
});

test('rows with the same shown damage SHOULD keep the frequency order', () => {
  /* У обеих строк «−0,100», но в двоичной арифметике урон редкой чуть сильнее */
  const rows = [on('2026-05-01', 5, ['Платёж']), on('2026-05-01', 5, ['Платёж']), on('2026-05-01', 4, ['Платёж']), on('2026-05-01', 4, ['Выписка']),
    ...Array.from({ length: 6 }, () => on('2026-05-01', 5, ['Прочее']))];
  const damages = damagesOf(rows);
  assert.ok(damages.get('Выписка') < damages.get('Платёж'), 'positive control: неокруглённые числа различаются');
  const block = render(rows);
  orderBy(block, 'По урону');
  assert.deepEqual(rowKeys(block), ['Платёж', 'Выписка', 'Прочее']);
});

test('order by damage SHOULD rank versions of both OS by the shown number, with rows without damage last', () => {
  /* У iOS 5.0 — весь разрыв своей ОС, но он мал; у каждой версии Android — половина большого разрыва */
  const rows = [version('ios', 4, '5.0'), version('ios', 5, '5.1'), version('ios', 5, '5.1'), version('android', 1, '7.0'), version('android', 2, '7.1')];
  const block = render(rows, { cut: 'Версии' });
  orderBy(block, 'По урону');
  const shown = (map) => map.element.querySelectorAll('.heatmap__row-pick').map((button) => [button.dataset.pickKey, damageText(button)]);
  assert.deepEqual(shown(block), [['Android 7.0', '−2,000'], ['Android 7.1', '−1,500'], ['iOS 5.0', '−0,333'], ['iOS 5.1', '0,000']]);

  const lossless = render([version('ios', 5, '5.0'), version('ios', 5, '5.0'), version('android', 1, '7.0'), version('android', 5, '7.1')], { cut: 'Версии' });
  assert.deepEqual(rowKeys(lossless), ['Android 7.0', 'Android 7.1', 'iOS 5.0'], 'у iOS VOC 5 — урона нет, строка после нулевого урона, хотя она самая частая');
  orderBy(lossless, 'По частотности');
  assert.equal(rowKeys(lossless)[0], 'iOS 5.0', 'positive control: по частотности она первая');
});

test('row order control SHOULD live only where rows carry damage: not in the analyst section, not on ДКО', () => {
  const control = (block) => block.element.querySelectorAll('.segmented').find((group) => group.getAttribute('aria-label') === 'Ключевые срезы: порядок строк');
  assert.ok(control(render(period())), 'positive control: на главной переключатель есть');
  assert.equal(control(render(period(), { analyst: true })), undefined);
  assert.equal(control(render(period(), { cut: 'Категории негатива' })), undefined);
});
