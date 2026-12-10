/**
 * «Топ проблем» на странице роли: таблица слева, сводка выбранной проблемы с динамикой справа,
 * цитаты — лентой с горизонтальной прокруткой под ними. На главной и у аналитика — карточка над таблицей.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { LOADING, createBlock } = await import('../site/js/shell/block.js');
const { renderVerbatimCards, isRolePage } = await import('../site/js/blocks/verbatim-cards.js');

const period = { from: '2026-05-01', to: '2026-05-31' };
const day = (index) => `2026-05-${String(1 + (index % 28)).padStart(2, '0')}`;
/* Тема 00 — частая: тридцать комментариев, больше одной порции ленты; остальные темы — по одному */
const rows = [
  ...Array.from({ length: 30 }, (_, index) => rating({ voc_ccode: `A${index}`, appeal_date: day(index), mark: 1, problem: 'Тема 00', domain: 'ФО 00' })),
  ...Array.from({ length: 4 }, (_, index) => rating({ voc_ccode: `B${index}`, mark: 2, problem: `Тема 0${index + 1}`, domain: `ФО 0${index + 1}` })),
];
const data = { items: Object.fromEntries(rows.map((row) => [row.voc_ccode, { client_comment: `Синтетическая цитата ${row.voc_ccode}` }])) };
const context = (page, extra = {}) => ({ rows, slice: rows, previousSlice: [], period, state: { channel: 'АБМ', filters: {}, focus: null, page },
  verbatim: { status: 'ready', data }, label: (_, code) => code, requestVerbatim() {}, ...extra });
const render = (page, extra) => {
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, context(page, extra));
  return block;
};
const click = (node) => { for (let current = node; current; current = current.parentElement) current.dispatch('click'); };
const names = (block) => block.element.querySelectorAll('.problem-table__name');
const stripQuotes = (block) => block.element.querySelector('.problem-strip')?.querySelectorAll('.verbatim-feed__quote') ?? [];

test('страницы ролей — только четыре пункта меню ролей: главная, «Для аналитика» и «Роли 2» остаются с карточкой над таблицей', () => {
  for (const page of ['role-owner', 'role-accountant', 'role-finexpert', 'role-boss']) assert.equal(isRolePage({ state: { page } }), true, page);
  for (const page of ['voc', 'analyst', 'roles2', 'roles', undefined]) assert.equal(isRolePage({ state: { page } }), false, String(page));
  assert.equal(isRolePage({}), false, 'контекст без состояния — не страница роли');
});

test('страница роли: под строкой контролов таблица слева и сводка справа, ниже — лента цитат выбранной проблемы', () => {
  const block = render('role-accountant');
  const column = block.element.querySelector('.verbatim-problems__list');
  const [toolbar, split, strip] = column.children;
  assert.ok(toolbar.classList.contains('problem-toolbar'));
  assert.ok(split.classList.contains('problem-view__split'));
  assert.ok(strip.classList.contains('problem-view__strip'));
  const [main, side] = split.children;
  assert.ok(main.querySelector('.problem-table-scroll'), 'слева — таблица');
  assert.ok(main.querySelector('.verbatim-problems__actions'), 'и её «Показать ещё» под ней');
  const panel = side.querySelector('.problem-spotlight');
  assert.ok(panel.classList.contains('problem-spotlight--side'));
  assert.equal(panel.getAttribute('aria-label'), 'Выбранная проблема: Тема 00');
  assert.equal(names(block)[0].getAttribute('aria-controls'), `${panel.getAttribute('id')} ${strip.getAttribute('id')}`, 'строка управляет сводкой и лентой');
  assert.ok(panel.querySelector('.problem-spotlight__figures'), 'справа — сводка');
  assert.equal(readableText(panel.querySelector('.problem-spotlight__caption')), 'Частотность по неделям', 'и динамика');
  assert.equal(panel.querySelector('.verbatim-feed__item'), null, 'цитат в сводке нет');
  assert.equal(block.element.querySelector('.problem-spotlight__quotes'), null, 'сетки цитат над таблицей нет');
  const track = strip.querySelector('.problem-strip');
  assert.equal(track.getAttribute('role'), 'region', 'лента — область прокрутки для клавиатуры');
  assert.equal(track.getAttribute('aria-label'), 'Комментарии: Тема 00');
  assert.equal(stripQuotes(block)[0].textContent, '«Синтетическая цитата A27»', 'свежие — первыми');
  assert.equal(block.element.querySelector('.verbatim-feed__more'), null, 'вместо «Показать ещё» у цитат — прокрутка');
});

test('страница роли: лента дописывает цитаты порциями, когда до её конца меньше экрана', () => {
  const block = render('role-accountant');
  const track = block.element.querySelector('.problem-strip');
  assert.equal(stripQuotes(block).length, 12, 'первая порция');
  Object.assign(track, { clientWidth: 1000, scrollWidth: 3840, scrollLeft: 0 });
  track.dispatch('scroll');
  assert.equal(stripQuotes(block).length, 12, 'до конца далеко — не дописывает');
  track.scrollLeft = 2000;
  track.dispatch('scroll');
  assert.equal(stripQuotes(block).length, 24);
  track.scrollLeft = 9000;
  track.dispatch('scroll');
  track.dispatch('scroll');
  assert.equal(stripQuotes(block).length, 30, 'не больше, чем есть комментариев');
});

test('страница роли: выбор строки меняет сводку и ленту, фокус остаётся на строке', () => {
  const block = render('role-accountant');
  const target = names(block).find((node) => node.dataset.problemKey.endsWith('Тема 02'));
  target.focus();
  click(target);
  assert.equal(block.element.querySelector('.problem-spotlight--side').getAttribute('aria-label'), 'Выбранная проблема: Тема 02');
  assert.deepEqual(stripQuotes(block).map((node) => node.textContent), ['«Синтетическая цитата B1»']);
  assert.equal(document.activeElement, target);
});

test('главная, «Для аналитика» и «Роли 2»: карточка выбранной проблемы с цитатами — над таблицей, ленты нет', () => {
  for (const [page, extra] of [['voc', {}], ['analyst', { analyst: true }], ['roles2', {}]]) {
    const block = render(page, extra);
    assert.equal(block.element.querySelector('.problem-view__split'), null, page);
    assert.equal(block.element.querySelector('.problem-strip'), null, page);
    assert.ok(block.element.querySelector('.problem-spotlight__quotes')?.querySelector('.verbatim-feed__item'), `${page}: цитаты в карточке`);
  }
});

test('скелет страницы роли — той же раскладки: таблица и сводка рядом, лента ниже', () => {
  const calls = [];
  const block = { setHead() {}, setState: (...args) => calls.push(args), setContent() {} };
  renderVerbatimCards(block, { slice: [{}], state: { page: 'role-owner' }, verbatim: { status: 'loading' }, requestVerbatim() {} });
  const [state, skeleton] = calls[0];
  assert.equal(state, LOADING);
  const [column] = skeleton.children;
  const [split, strip] = column.children;
  assert.ok(split.classList.contains('problem-view__split'));
  assert.ok(split.children[0].querySelector('.problem-table--skeleton'));
  assert.ok(split.children[1].classList.contains('problem-view__spotlight'), 'в той же обёртке, что после загрузки: узкий блок ставит её над таблицей');
  assert.ok(split.children[1].firstElementChild.classList.contains('problem-spotlight--side'));
  assert.ok(strip.classList.contains('problem-view__strip'), 'с той же линией и отступом над лентой');
  assert.ok(strip.firstElementChild.classList.contains('problem-strip--skeleton'));
  assert.equal(strip.querySelectorAll('.verbatim-feed__item').length, 4);
});

test('раскладка страницы роли: таблица своей шириной, сводка держится в виду, на узком блоке — одной колонкой', () => {
  const css = readFileSync(new URL('../site/css/blocks/verbatim.css', import.meta.url), 'utf8');
  const rule = (selector) => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? '';
  assert.match(rule('.problem-view__split'), /grid-template-columns:\s*minmax\(0, max-content\) minmax\(calc\(var\(--space-10\) \* 7\), 1fr\)/);
  assert.match(rule('.problem-view__split > .problem-view__spotlight'), /position:\s*sticky/);
  assert.match(rule('.problem-strip .problem-strip__list'), /flex-direction:\s*row/);
  assert.match(css, /@container verbatim-problems \(max-width: 960px\)\s*\{[^@]*\.problem-view__split \{\s*grid-template-columns:\s*minmax\(0, 1fr\)/s);
});
