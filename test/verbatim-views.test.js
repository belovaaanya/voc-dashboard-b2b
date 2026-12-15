/**
 * Два вида «Топ проблем» — «Сводка» и «Отзывы»: переключатель на одном месте, без слоя поверх страницы;
 * выбор сводки сужает отзывы и виден чипом, прокрутка страницы и таблицы не сбивается.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderVerbatimCards } = await import('../site/js/blocks/verbatim-cards.js');

const period = { from: '2026-05-01', to: '2026-05-31' };
/* Тема 00 — две жалобы ФО А, Тема 01 — одна ФО А, Тема 02 — одна ФО Б; N0 — отзыв без разметки */
const rows = [
  ...['A0', 'A1'].map((voc_ccode) => rating({ voc_ccode, mark: 1, problem: 'Тема 00', domain: 'ФО А' })),
  rating({ voc_ccode: 'B0', mark: 2, problem: 'Тема 01', domain: 'ФО А' }),
  rating({ voc_ccode: 'C0', mark: 2, problem: 'Тема 02', domain: 'ФО Б' }),
  rating({ voc_ccode: 'N0', mark: 5 }),
];
const data = { items: Object.fromEntries(rows.map((row) => [row.voc_ccode, { client_comment: `Цитата ${row.voc_ccode}` }])) };
const context = (extra = {}) => ({ rows, slice: rows, previousSlice: [], period, state: { channel: 'АБМ', filters: {}, focus: null, page: 'voc' },
  verbatim: { status: 'ready', data }, label: (_, code) => code, requestVerbatim() {}, step: 'week', setStep() {}, ...extra });
const render = (extra) => {
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, context(extra));
  return block;
};
const tab = (block, label) => block.element.querySelectorAll('.segmented__tab').find((node) => node.dataset.label === label);
const show = (block, label) => tab(block, label).dispatch('click');
const groups = (node) => node.querySelectorAll('.segmented').map((group) => group.getAttribute('aria-label'));
const reviews = (block) => block.element.querySelectorAll('.verbatim-table__text--comment').map((cell) => cell.textContent.match(/Цитата (\w+)/)[1]).sort();
const chip = (block, action) => block.element.querySelector(`[data-action="${action}"]`);
const openProblem = (block) => block.element.querySelector('.problem-spotlight__reviews').click();
const VIEW = 'Вид «Топ проблем»';

test('«Отзывы» — все отзывы среза, с отзывами без разметки, таблицей детализации вместо сводки; «Сводка» возвращает', () => {
  const block = render();
  assert.ok(block.element.querySelector('.problem-table'));
  assert.equal(block.element.querySelector('.verbatim-table'), null);
  show(block, 'Отзывы');
  assert.equal(block.element.querySelector('.problem-table'), null);
  assert.deepEqual(reviews(block), ['A0', 'A1', 'B0', 'C0', 'N0']);
  assert.ok(block.element.querySelectorAll('.verbatim-head__sort').length >= 10, 'колонки — как у таблицы детализации');
  show(block, 'Сводка');
  assert.ok(block.element.querySelector('.problem-table'));
});

test('переключатель вида — в шапке перед «Скачать» в обоих видах, с чипом и без данных; кнопки раскрытия нет', () => {
  const block = render();
  const tools = () => [...block.element.querySelector('.card__tools').children];
  const place = () => {
    const at = tools().findIndex((node) => node.getAttribute('aria-label') === VIEW);
    return tools().slice(at).map((node) => node.getAttribute('aria-label'));
  };
  const summary = place();
  assert.deepEqual(summary, [VIEW, 'Скачать Excel']);
  show(block, 'Отзывы');
  assert.deepEqual(place(), summary);
  show(block, 'Сводка');
  openProblem(block);
  assert.deepEqual(place(), summary);
  assert.ok(block.element.querySelector('.problem-toolbar').querySelector('[data-action="problem-clear"]'), 'чип проблемы — в строке поиска: в шапке длинный сдвинул бы переключатель');
  assert.equal(block.element.querySelector('.card__tools').querySelector('[data-action="problem-clear"]'), null);
  assert.equal(chip(block, 'reviews-expand'), null);
  for (const extra of [{ slice: [] }, { verbatim: { status: 'loading' } }]) assert.deepEqual(groups(render(extra).element.querySelector('.card__tools')), [VIEW]);
});

test('поиск, разрез и шаг — одной строкой; в «Отзывах» вместо настроек сводки строка называет, где фильтры', () => {
  const block = render();
  const toolbar = () => block.element.querySelector('.problem-toolbar');
  assert.deepEqual(groups(toolbar()), ['Разрез топа проблем', 'Шаг «Топ проблем»']);
  assert.ok(toolbar().firstElementChild.classList.contains('problem-search'));
  show(block, 'Отзывы');
  assert.ok(toolbar().firstElementChild.classList.contains('problem-search'), 'поиск — на том же месте');
  assert.deepEqual(groups(toolbar()), []);
  assert.equal(readableText(toolbar().lastElementChild), 'Фильтры и сортировка — в заголовках колонок');
});

test('пустой разрез: строка фильтров остаётся в карточке, «Отзывы» показывают отзывы без разметки', () => {
  const unmarked = rows.filter(({ voc_ccode }) => voc_ccode === 'N0');
  const block = render({ rows: unmarked, slice: unmarked });
  assert.match(readableText(block.element), /Нет\sразмеченной\sпрямой\sречи/);
  assert.deepEqual(groups(block.element.querySelector('.problem-toolbar')), ['Разрез топа проблем', 'Шаг «Топ проблем»']);
  show(block, 'Отзывы');
  assert.deepEqual(reviews(block), ['N0']);
});

test('«Открыть отзывы» — только отзывы проблемы, с чипом; снятый чип показывает все, «Сводка» сбрасывает выбор', () => {
  const block = render();
  openProblem(block);
  assert.deepEqual(reviews(block), ['A0', 'A1']);
  assert.match(readableText(chip(block, 'problem-clear')), /Тема 00/);
  assert.equal(document.activeElement, tab(block, 'Отзывы'), 'нажатой кнопки больше нет — фокус на переключателе вида');
  chip(block, 'problem-clear').click();
  assert.equal(chip(block, 'problem-clear'), null);
  assert.equal(reviews(block).length, 5);
  show(block, 'Сводка');
  openProblem(block);
  block.element.querySelector('.search-field__input').value = 'нет такого';
  block.element.querySelector('.search-field__input').dispatch('input');
  assert.deepEqual(reviews(block), []);
  show(block, 'Сводка');
  show(block, 'Отзывы');
  assert.equal(reviews(block).length, 5, 'переключатель открывает все отзывы, а не прошлую проблему');
});

test('в срезе нет ни одного текста: вместо таблицы отзывов — пояснение, переключатель вида на месте', () => {
  const block = render({ verbatim: { status: 'ready', data: { items: {} } } });
  show(block, 'Отзывы');
  assert.match(readableText(block.element), /Нет\sотзывов\sс\sтекстом/);
  show(block, 'Сводка');
  assert.match(readableText(block.element), /Нет\sразмеченной\sпрямой\sречи/);
});

test('фильтр по группе сужает оба вида и виден чипом в обоих', () => {
  const block = render();
  block.element.querySelectorAll('.problem-table__group-button').find((node) => node.dataset.group === 'ФО А').click();
  assert.ok(chip(block, 'group-clear'));
  show(block, 'Отзывы');
  assert.ok(chip(block, 'group-clear'));
  assert.deepEqual(reviews(block), ['A0', 'A1', 'B0']);
  chip(block, 'group-clear').click();
  assert.equal(reviews(block).length, 5);
  assert.equal(document.activeElement, tab(block, 'Отзывы'));
});

test('группа в «Отзывах» включает отзывы, где есть только экспертиза', () => {
  const items = { ...data.items, B0: { client_comment: null, oslk_expertise_name: 'Синтетическая экспертиза' } };
  const block = render({ verbatim: { status: 'ready', data: { items } } });
  block.element.querySelectorAll('.problem-table__group-button').find((node) => node.dataset.group === 'ФО А').click();
  show(block, 'Отзывы');
  assert.equal(block.element.querySelectorAll('.verbatim-table__text--comment').length, 3);
});

test('накал плитки сужает отзывы, виден чипом, переживает смену периода и снимается; плиток в «Отзывах» нет', () => {
  const labelled = rows.map((row) => ({ ...row, emotion: 'Злость', emotion_intensity: row.voc_ccode === 'A0' ? 3 : 1 }));
  const extra = { analyst: true, rows: labelled, slice: labelled, state: { ...context().state, page: 'analyst' } };
  const block = render(extra);
  block.element.querySelectorAll('.problem-tile__bar').find((node) => node.dataset.pick === 'zone-3').dispatch('click');
  show(block, 'Отзывы');
  assert.deepEqual(reviews(block), ['A0']);
  assert.equal(block.element.querySelector('.problem-tile'), null);
  renderVerbatimCards(block, context({ ...extra, period: { from: period.from, to: '2026-05-30' } }));
  assert.deepEqual(reviews(block), ['A0']);
  chip(block, 'pick-clear').click();
  assert.equal(reviews(block).length, 5);
});

test('смена периода оставляет группу в «Отзывах»', () => {
  const block = render();
  block.element.querySelectorAll('.problem-table__group-button').find((node) => node.dataset.group === 'ФО А').click();
  show(block, 'Отзывы');
  renderVerbatimCards(block, context({ period: { from: period.from, to: '2026-05-30' } }));
  assert.deepEqual(reviews(block), ['A0', 'A1', 'B0']);
});

test('без «Скачать» место кнопки сохраняется: переключатель вида не сдвигается', () => {
  const css = readFileSync(new URL('../site/css/blocks/verbatim.css', import.meta.url), 'utf8');
  assert.match(css, /\.problem-views:last-child \{\s*margin-inline-end: calc\(var\(--control-height\) \+ var\(--space-3\)\)/);
  assert.ok(render({ slice: [] }).element.querySelector('.card__tools').lastElementChild.classList.contains('problem-views'));
});

test('смена периода оставляет вид «Отзывы», проблему и поиск; проблемы нет в новом срезе — снимается чип, а не вид', () => {
  const block = render();
  openProblem(block);
  const search = () => block.element.querySelector('.search-field__input');
  search().value = 'цитата';
  search().dispatch('input');
  const next = { period: { from: period.from, to: '2026-05-30' } };
  renderVerbatimCards(block, context(next));
  assert.deepEqual([reviews(block), search().value], [['A0', 'A1'], 'цитата']);
  const rest = rows.filter(({ problem }) => problem !== 'Тема 00');
  renderVerbatimCards(block, context({ ...next, rows: rest, slice: rest, state: { ...context().state, filters: { segment: ['X'] } } }));
  assert.equal(chip(block, 'problem-clear'), null);
  assert.deepEqual(reviews(block), ['B0', 'C0', 'N0']);
});

/* Страница: карточка стоит в документе на `cardTop`, прокрутка прижимается к низу, как в браузере */
function page(block, { cardTop = 2000, scrollY = 1900, heights }) {
  const frames = [];
  const root = { style: { minHeight: '' } };
  const height = () => {
    if (block.element.classList.contains('is-expanded')) return cardTop;
    return cardTop + (block.element.querySelector('.problem-table') ? heights.summary : heights.reviews);
  };
  Object.defineProperty(root, 'scrollHeight', { get: () => Math.max(height(), Number.parseFloat(root.style.minHeight) || 0) });
  const view = {
    scrollY, document: { documentElement: root, body: { getBoundingClientRect: () => ({ bottom: height() - view.scrollY }) } },
    getComputedStyle: () => ({ scrollPaddingTop: '76px' }),
    clamp() { view.scrollY = Math.min(view.scrollY, root.scrollHeight - 900); },
    scrollBy(_, shift) { view.scrollY += shift; view.clamp(); },
    requestAnimationFrame: (action) => frames.push(action),
  };
  root.clientHeight = 900;
  block.element.ownerDocument = { defaultView: view };
  Object.defineProperty(block.element, 'isConnected', { value: true });
  block.element.getBoundingClientRect = () => {
    view.clamp();
    return { top: cardTop - view.scrollY };
  };
  block.element.scrollIntoView = () => view.scrollBy(0, cardTop - view.scrollY - 76);
  return { view, frame: () => { while (frames.length) frames.shift()(); view.clamp(); } };
}

test('смена вида не сбивает прокрутку страницы: карточка не уходит из потока, страница не прижимается к низу', () => {
  const block = render();
  const { view, frame } = page(block, { heights: { summary: 2000, reviews: 600 } });
  for (const label of ['Отзывы', 'Сводка']) {
    show(block, label);
    view.clamp();
    frame();
    assert.equal(view.scrollY, 1900, label);
    assert.equal(block.isExpanded(), false, label);
  }
  show(block, 'Отзывы');
  frame();
  view.document.documentElement.style.minHeight = '';
  view.clamp();
  assert.equal(view.scrollY, 1700, 'positive control: отзывы короче сводки, без удержания высоты страница прижимается');
});

test('«Открыть отзывы» из середины длинной таблицы доезжает до начала карточки, «Сводка» возвращает на прежнее место', () => {
  const block = render();
  const { view, frame } = page(block, { scrollY: 2500, heights: { summary: 2000, reviews: 1200 } });
  openProblem(block);
  frame();
  assert.equal(view.scrollY, 1924, 'начало карточки — под шапкой страницы');
  show(block, 'Сводка');
  frame();
  assert.equal(view.scrollY, 2500);
  assert.equal(document.activeElement, block.element.querySelector('.problem-spotlight__reviews'));
});

test('горизонтальная прокрутка сводки переживает переход к отзывам и обратно', () => {
  const block = render();
  block.element.querySelector('.problem-table-scroll').scrollLeft = 120;
  show(block, 'Отзывы');
  show(block, 'Сводка');
  assert.equal(block.element.querySelector('.problem-table-scroll').scrollLeft, 120);
});
