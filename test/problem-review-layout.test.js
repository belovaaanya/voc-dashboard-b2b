import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeElement, installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { createBlock } from '../site/js/block.js';
import * as problems from '../site/js/blocks/verbatim-cards.js';
import { renderDistribution } from '../site/js/blocks/distribution.js';
installFakeDocument();
globalThis.Node = FakeElement;
const rows = [
  rating({ voc_ccode: 'A', appeal_date: '2026-05-01', mark: 1, segment: 'ММБ', problem: 'Длинная формулировка проблемы, которая должна переноситься целиком' }),
  rating({ voc_ccode: 'B', appeal_date: '2026-05-02', mark: 4, segment: 'КИБ', problem: 'Длинная формулировка проблемы, которая должна переноситься целиком' }),
];
function context() {
  return { rows, slice: rows, previousSlice: [], period: { from: '2026-05-01', to: '2026-05-31' },
    state: { channel: 'АБМ', filters: {}, focus: null }, label: (_, key) => key,
    verbatim: { status: 'ready', data: { items: { A: { client_comment: 'Первый отзыв' }, B: { client_comment: 'Другой отзыв' } } } } };
}
test('J-23 quote stars, date and segment follow the same review on mouse and keyboard rotation', () => {
  const block = createBlock({ title: 'Топ проблем' });
  problems.renderVerbatimCards(block, context());
  const card = block.element.querySelector('.verbatim-card');
  const stars = () => card.querySelectorAll('.verbatim-card__star--filled').length;
  assert.equal(stars(), 1);
  assert.equal(card.querySelectorAll('.verbatim-card__star').length, 5);
  assert.match(card.querySelector('.verbatim-card__source').textContent, /01.05.26.*ММБ/);
  assert.match(card.getAttribute('aria-label'), /1 из 5.*01.05.26/);
  /* J-64: мини-графика жалоб нет ни в карточке, ни в её доступном имени; частотность осталась */
  assert.equal(card.querySelector('.verbatim-card__trend'), null);
  assert.equal(card.querySelector('svg.sparkline'), null);
  assert.doesNotMatch(card.getAttribute('aria-label'), /Динамика жалоб/);
  assert.match(card.querySelector('.verbatim-card__frequency').textContent, /Жалоб за период/);
  assert.match(card.querySelector('.verbatim-card__reviews').textContent, /^\d+\s(комментарий|комментария|комментариев)$/);
  assert.equal(card.querySelector('.tag--truncate'), null);
  card.focus();card.dispatch('click');
  assert.equal(stars(), 4);
  assert.match(card.querySelector('.verbatim-card__source').textContent, /02.05.26.*КИБ/);
  assert.match(card.getAttribute('aria-label'), /4 из 5.*02.05.26/);
  card.dispatch('keydown', { key: 'Enter' });
  assert.equal(stars(), 1);
  assert.equal(document.activeElement, card);
});
test('J-23 a narrow problem block shows three cards in a row, a wide one four; pagination keeps whole rows', () => {
  const many = Array.from({ length: 11 }, (_, i) => rating({ voc_ccode: `T${i}`, problem: `Тема ${i}` }));
  const ctx = { ...context(), rows: many, slice: many, verbatim: { status: 'ready', data: { items: Object.fromEntries(many.map(r => [r.voc_ccode, { client_comment: 'Синтетический отзыв' }])) } } };
  for (const [width, columns] of [[1000, 4], [800, 3]]) {
    const block = createBlock({ title: 'Топ проблем' });
    block.element.querySelector('.card__body').getBoundingClientRect = () => ({ width });
    problems.renderVerbatimCards(block, ctx);
    const cards = () => block.element.querySelectorAll('.verbatim-card');
    assert.equal(cards().length, columns);
    block.element.querySelector('.verbatim-problems__more').dispatch('click');
    assert.equal(cards().length, columns * 2);
    block.element.querySelector('.verbatim-problems__collapse').dispatch('click');
    assert.equal(cards().length, columns);
  }
});
test('J-23 distribution renders five at the top and one at the bottom, with their own shares', () => {
  const block = createBlock({ title: 'Распределение оценок' });
  renderDistribution(block, { slice: [rating({ mark: 1 }), rating({ mark: 5 }), rating({ mark: 5 })] });
  const items = block.element.querySelectorAll('.distribution-row');
  assert.deepEqual(items.map(n=>Number(n.attributes.class.match(/distribution-row--(\d)/)[1])), [5,4,3,2,1]);
  assert.match(items[0].getAttribute('aria-label'), /66,7/);
  assert.match(items[4].getAttribute('aria-label'), /33,3/);
});
