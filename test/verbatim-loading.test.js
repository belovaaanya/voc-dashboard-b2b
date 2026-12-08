/**
 * Загрузка прямой речи не сдвигает колонку: скелет повторяет композицию загруженного блока,
 * а не стоит на зашитой высоте карточки (C-06). Совпадение высот проверено в браузере, здесь — состав.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FakeElement, installFakeDocument, readableText } from './fake-dom.js';

installFakeDocument();
const { LOADING, createBlock } = await import('../site/js/shell/block.js');
const { renderVerbatimCards } = await import('../site/js/blocks/verbatim-cards.js');

test('скелет загрузки: табы в шапке, карточка выбранной проблемы с цитатами тех же частей и таблица из десяти строк, скрытые от screen reader', () => {
  const calls = [];
  const block = { setHead: (head) => calls.push(['head', head]), setState: (...args) => calls.push(['state', ...args]), setContent() {} };
  renderVerbatimCards(block, { slice: [{}], state: {}, verbatim: { status: 'loading' }, requestVerbatim() {} });

  const [, head] = calls.findLast(([kind]) => kind === 'head');
  const [, state, skeleton] = calls.find(([kind]) => kind === 'state');
  assert.equal(state, LOADING);
  assert.ok(head?.controls, 'табы и при загрузке: высота шапки та же, что после');
  assert.equal(skeleton.attributes['aria-hidden'], 'true');
  assert.ok(skeleton.classList.contains('problem-view'), 'та же раскладка, что у загруженного блока');
  assert.equal(skeleton.children.length, 1, 'одна колонка: ленты справа нет');
  const [column] = skeleton.children;
  const [feed, table] = column.children;
  assert.ok(table.classList.contains('problem-table--skeleton'));
  const [body] = table.children;
  assert.deepEqual([...body.children].map((row) => row.attributes.class), Array.from({ length: 10 }, () => 'problem-table__row'));
  const nodes = (node) => [node, ...(node.childNodes ?? []).flatMap(nodes)];
  assert.deepEqual(nodes(skeleton).filter((node) => node.tag === 'button' || node.attributes?.tabindex !== undefined), [], 'в скелете нечего нажать или сфокусировать');
  assert.ok(feed.classList.contains('problem-spotlight--skeleton'), 'карточка выбранной проблемы — над таблицей, как после загрузки');
  assert.deepEqual([...feed.querySelector('.verbatim-feed__list').children].map((entry) => [...entry.children].map((part) => part.attributes.class)),
    Array.from({ length: 4 }, () => ['verbatim-card__rating', 'verbatim-feed__quote', 'verbatim-feed__source']), 'цитаты — тех же частей и первой порции');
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
