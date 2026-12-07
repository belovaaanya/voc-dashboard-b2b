import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { createLabels } from '../site/js/core/labels.js';
import { customPeriod } from '../site/js/core/period.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { createSelector } from '../site/js/state/selection.js';
import { fewRatingsRow } from '../site/js/core/antidrivers.js';
import { MINIMUM_RATINGS } from '../site/js/core/sufficiency.js';
installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderAntidrivers } = await import('../site/js/blocks/antidrivers.js');

const reference = { operations: { АБМ: { Частый: { product: 'П1', kp: 'КП1' }, Редкий: { product: 'П2', kp: 'КП2' } } } };

/* Оценки поровну на два дня: порог считается по сумме периода, а не по одной колонке */
const ratingsOf = (trigger, count) => Array.from({ length: count }, (_, i) => rating({
  mark: 5, appeal_date: i % 2 ? '2026-05-02' : '2026-05-01', operations: [trigger], category: `Категория ${trigger}`,
}));

function render(rows, focus = null) {
  const period = customPeriod('2026-05-01', '2026-05-02');
  const state = { channel: 'АБМ', filters: {}, focus };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  const ctx = { rows, state, period, reference, select, label: createLabels(reference), slice: select().rows,
    previousSlice: select().previous, previousPeriod: select().previousPeriod, analyst: true, setState() {} };
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, ctx);
  return block;
}

const pickOf = (block, key) => block.element.querySelectorAll('.heatmap__row-pick').find((button) => button.dataset.pickKey === key);
const note = (block) => block.element.querySelector('.heatmap-pagination__note');

test('ПД-212 row with fewer ratings than the threshold over the period SHOULD carry an asterisk and a footnote', () => {
  const block = render([...ratingsOf('Частый', MINIMUM_RATINGS), ...ratingsOf('Редкий', MINIMUM_RATINGS - 1)]);
  assert.equal(pickOf(block, 'Частый').querySelector('.heatmap__few'), null, 'ровно порог — без пометки');
  const rare = pickOf(block, 'Редкий');
  assert.equal(rare.querySelector('.heatmap__few').textContent, '*');
  assert.equal(rare.querySelector('.heatmap__few').getAttribute('aria-hidden'), 'true');
  assert.match(rare.getAttribute('aria-label'), /^Редкий\. Мало оценок: меньше 400 оценок за период\. /);
  assert.equal(note(block).textContent, '* Мало оценок: меньше 400 оценок за период');
});

test('ПД-212 map without thin rows SHOULD have no footnote', () => {
  const block = render(ratingsOf('Частый', MINIMUM_RATINGS));
  assert.equal(block.element.querySelector('.heatmap__few'), null);
  assert.equal(note(block), null);
});

test('ПД-212 selected day SHOULD drop the period mark: one day is below the threshold almost everywhere', () => {
  const block = render([...ratingsOf('Частый', MINIMUM_RATINGS), ...ratingsOf('Редкий', MINIMUM_RATINGS - 1)], '2026-05-01');
  assert.equal(block.element.querySelector('.heatmap__few'), null);
  assert.equal(note(block), null);
});

test('ПД-212 fewRatingsRow SHOULD sum the period and skip the ДКО map of complaints', () => {
  const row = { cells: [{ mentions: MINIMUM_RATINGS / 2 }, { mentions: MINIMUM_RATINGS / 2 }] };
  assert.equal(fewRatingsRow({}, row), false);
  assert.equal(fewRatingsRow({}, { cells: [{ mentions: MINIMUM_RATINGS - 1 }, { mentions: 0 }] }), true);
  assert.equal(fewRatingsRow({ byCategory: true }, { cells: [{ complaints: 1, mentions: 1 }] }), false);
});
