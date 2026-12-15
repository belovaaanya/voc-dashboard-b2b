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

const rowKeys = (block) => block.element.querySelectorAll('.heatmap__row-pick').map((button) => button.dataset.pickKey);

test('порядок строк — по частотности, даже когда урон редкой строки сильнее', () => {
  const block = render([on('2026-05-01', 1, ['Платёж']), on('2026-05-01', 5, ['Выписка']), on('2026-05-02', 5, ['Выписка']), on('2026-05-02', 4, ['Выписка'])]);
  assert.equal(damageText(pick(block, 'Платёж')), '−1,000');
  assert.equal(damageText(pick(block, 'Выписка')), '−0,250', 'positive control: у частой строки урон слабее');
  assert.deepEqual(rowKeys(block), ['Выписка', 'Платёж']);
  assert.match(block.element.querySelector('.heatmap-pagination__status').textContent, /^По частотности · /);
});

test('версии обеих ОС — одним списком по частотности', () => {
  const block = render([version('ios', 5, '5.0'), version('ios', 5, '5.0'), version('android', 1, '7.0')], { cut: 'Версии' });
  assert.deepEqual(rowKeys(block), ['iOS 5.0', 'Android 7.0']);
});

test('J-553: переключателя порядка строк нет ни на одной странице', () => {
  const labels = (block) => block.element.querySelectorAll('.segmented').map((group) => group.getAttribute('aria-label'));
  for (const options of [{}, { cut: 'Версии' }, { cut: 'Категории негатива' }, { analyst: true }]) {
    const found = labels(render([version('ios', 5, '5.0'), version('android', 1, '7.0')], options));
    assert.ok(found.length, 'positive control: переключатели разреза на месте');
    assert.ok(!found.some((label) => label.includes('порядок')), found.join(', '));
  }
});
