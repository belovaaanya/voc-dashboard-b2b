/**
 * Загрузка прямой речи не сдвигает колонку: скелет повторяет композицию загруженного блока,
 * а не стоит на зашитой высоте карточки (C-06). Совпадение высот проверено в браузере, здесь — состав.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FakeElement, installFakeDocument, readableText } from './fake-dom.js';

installFakeDocument();
const { LOADING, createBlock } = await import('../site/js/block.js');
const { renderVerbatimCards } = await import('../site/js/blocks/verbatim-cards.js');

const CARD_ROWS = ['verbatim-card__head', 'verbatim-card__rating', 'verbatim-card__quote', 'verbatim-card__source', 'verbatim-card__count'];

test('скелет загрузки: табы в шапке и четыре карточки тех же строк, скрытых от screen reader', () => {
  const calls = [];
  const block = { setHead: (head) => calls.push(['head', head]), setState: (...args) => calls.push(['state', ...args]), setContent() {} };
  renderVerbatimCards(block, { slice: [{}], state: {}, verbatim: { status: 'loading' }, requestVerbatim() {} });

  const [, head] = calls.findLast(([kind]) => kind === 'head');
  const [, state, skeleton] = calls.find(([kind]) => kind === 'state');
  assert.equal(state, LOADING);
  assert.ok(head?.controls, 'табы и при загрузке: высота шапки та же, что после');
  assert.equal(skeleton.attributes['aria-hidden'], 'true');
  assert.deepEqual(
    skeleton.children.map((card) => [card.classList.contains('verbatim-card--skeleton'), card.attributes.tabindex, card.children.map((row) => row.attributes.class)]),
    Array.from({ length: 4 }, () => [true, undefined, CARD_ROWS]),
  );
});

test('setState(LOADING, скелет) кладёт скелет блока без отступов состояния и сохраняет текст для screen reader', () => {
  const block = createBlock({ title: 'Топ проблем' });
  const body = block.element.querySelector('.card__body');
  block.setState(LOADING, new FakeElement('div'));
  const [shaped] = body.children;
  assert.deepEqual([shaped.classList.contains('state--shaped'), shaped.attributes.role, readableText(shaped)], [true, 'status', 'Загружаем данные…']);

  block.setState(LOADING);
  const [plain] = body.children;
  assert.deepEqual([plain.classList.contains('state--shaped'), plain.querySelectorAll('.state__skeleton').length], [false, 2]);
});
