/**
 * «Топ проблем» на страницах ролей и «Для продакта»: таблица слева, справа — сводка выбранной проблемы с динамикой и
 * под ней её цитаты со своей вертикальной прокруткой. У аналитика и в «Роли 2» — карточка над таблицей.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { LOADING, createBlock } = await import('../site/js/shell/block.js');
const { renderVerbatimCards, isSideBySide } = await import('../site/js/blocks/verbatim-cards.js');

const period = { from: '2026-05-01', to: '2026-05-31' };
const day = (index) => `2026-05-${String(1 + (index % 28)).padStart(2, '0')}`;
/* Тема 00 — частая: тридцать комментариев, больше одной порции цитат; остальные темы — по одному */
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
const sideQuotes = (block) => block.element.querySelector('.problem-side__quotes')?.querySelectorAll('.verbatim-feed__quote') ?? [];

test('таблица рядом со сводкой — на четырёх страницах ролей и «Для продакта»; «Для аналитика» и «Роли 2» — с карточкой над таблицей', () => {
  for (const page of ['role-owner', 'role-accountant', 'role-finexpert', 'role-boss', 'voc']) assert.equal(isSideBySide({ state: { page } }), true, page);
  for (const page of ['analyst', 'roles2', 'roles', undefined]) assert.equal(isSideBySide({ state: { page } }), false, String(page));
  assert.equal(isSideBySide({}), false, 'контекст без состояния — карточка над таблицей');
});

for (const page of ['role-accountant', 'voc']) test(`${page}: под строкой контролов таблица слева, справа — сводка и под графиком цитаты выбранной проблемы`, () => {
  const block = render(page);
  const column = block.element.querySelector('.verbatim-problems__list');
  const [toolbar, split, ...rest] = column.children;
  assert.ok(toolbar.classList.contains('problem-toolbar'));
  assert.ok(split.classList.contains('problem-view__split'));
  assert.deepEqual(rest, [], 'под таблицей и сводкой ничего нет: цитаты — в правой колонке');
  const [main, side] = split.children;
  assert.ok(main.querySelector('.problem-table-scroll'), 'слева — таблица');
  assert.ok(main.querySelector('.verbatim-problems__actions'), 'и её «Показать ещё» под ней');
  const panel = side.querySelector('.problem-spotlight');
  assert.ok(panel.classList.contains('problem-spotlight--side'));
  assert.equal(panel.getAttribute('aria-label'), 'Выбранная проблема: Тема 00');
  assert.equal(names(block)[0].getAttribute('aria-controls'), panel.getAttribute('id'), 'строка управляет правой колонкой');
  const [summary, quotes] = panel.children;
  assert.equal(summary.lastElementChild.getAttribute('aria-label'), 'Открыть отзывы: Тема 00', 'под графиком — переход к отзывам проблемы');
  assert.ok(summary.querySelector('.problem-spotlight__figures'), 'сверху — сводка');
  assert.equal(readableText(summary.querySelector('.problem-spotlight__caption')), 'Частотность по неделям', 'и динамика');
  assert.ok(quotes.classList.contains('problem-side__quotes'), 'под графиком — цитаты');
  assert.ok(quotes.classList.contains('scroll-area'), 'со своей полосой прокрутки из каркаса');
  assert.equal(quotes.getAttribute('role'), 'region', 'область прокрутки для клавиатуры');
  assert.equal(quotes.getAttribute('aria-label'), 'Комментарии: Тема 00');
  assert.equal(sideQuotes(block)[0].textContent, '«Синтетическая цитата A27»', 'свежие — первыми');
  assert.equal(block.element.querySelector('.problem-spotlight__quotes'), null, 'сетки цитат над таблицей нет');
  assert.equal(block.element.querySelector('.verbatim-feed__more'), null, 'вместо «Показать ещё» у цитат — прокрутка');
});

test('страница роли: цитаты дописываются порциями, когда до конца списка меньше его высоты', () => {
  const block = render('role-accountant');
  const list = block.element.querySelector('.problem-side__quotes');
  assert.equal(sideQuotes(block).length, 12, 'первая порция');
  /* Цитата — 200 px: высота списка растёт с каждой порцией */
  Object.defineProperty(list, 'scrollHeight', { get: () => list.children.length * 200 });
  Object.assign(list, { clientHeight: 500, scrollTop: 0 });
  list.dispatch('scroll');
  assert.equal(sideQuotes(block).length, 12, 'до конца далеко — не дописывает');
  list.scrollTop = 1500;
  list.dispatch('scroll');
  assert.equal(sideQuotes(block).length, 24, 'одна порция: после неё до конца снова больше высоты списка');
  list.scrollTop = 9000;
  list.dispatch('scroll');
  list.dispatch('scroll');
  assert.equal(sideQuotes(block).length, 30, 'не больше, чем есть комментариев');
});

test('страница роли: короткие цитаты без прокрутки дописываются, когда список меняет высоту', () => {
  const observers = [];
  globalThis.ResizeObserver = class { constructor(callback) { this.callback = callback; observers.push(this); } observe() {} disconnect() {} };
  try {
    const block = render('role-accountant');
    const list = block.element.querySelector('.problem-side__quotes');
    /* Двенадцать коротких цитат ниже видимой высоты: прокрутки нет, события scroll не будет */
    Object.assign(list, { clientHeight: 800, scrollHeight: 600, scrollTop: 0 });
    observers.at(-1).callback();
    assert.equal(sideQuotes(block).length, 30, 'дописаны все, пока список не переполнится');
  } finally {
    delete globalThis.ResizeObserver;
  }
});

test('страница роли: выбор строки меняет сводку и цитаты, фокус остаётся на строке', () => {
  const block = render('role-accountant');
  const target = names(block).find((node) => node.dataset.problemKey.endsWith('Тема 02'));
  target.focus();
  click(target);
  assert.equal(block.element.querySelector('.problem-spotlight--side').getAttribute('aria-label'), 'Выбранная проблема: Тема 02');
  assert.deepEqual(sideQuotes(block).map((node) => node.textContent), ['«Синтетическая цитата B1»']);
  assert.equal(document.activeElement, target);
});

test('«Для аналитика» и «Роли 2»: карточка выбранной проблемы с цитатами — над таблицей, правой колонки нет', () => {
  for (const [page, extra] of [['analyst', { analyst: true }], ['roles2', {}]]) {
    const block = render(page, extra);
    assert.equal(block.element.querySelector('.problem-view__split'), null, page);
    assert.equal(block.element.querySelector('.problem-side__quotes'), null, page);
    assert.ok(block.element.querySelector('.problem-spotlight__quotes')?.querySelector('.verbatim-feed__item'), `${page}: цитаты в карточке`);
  }
});

const coverageLine = (page, coverageRows, items) => {
  const block = render(page, { rows: coverageRows, slice: coverageRows, verbatim: { status: 'ready', data: { items } } });
  return readableText(block.element.querySelector('.problem-spotlight__title').querySelector('small'));
};
const complaintRows = (count, extra = {}) => Array.from({ length: count }, (_, index) => rating({ voc_ccode: `C${index}`, mark: 1, problem: 'Тема', domain: 'ФО', ...extra }));
const onlyExpertise = { client_comment: null, oslk_expertise_name: 'Синтетическая экспертиза' };

for (const [page, place] of [['voc', 'сбоку'], ['analyst', 'над таблицей']]) test(`карточка ${place}: комментариев меньше, чем жалоб, — строка называет базу; поровну — «N комментариев»`, () => {
  const comment = { client_comment: 'Синтетическая цитата' };
  assert.equal(coverageLine(page, complaintRows(3), { C0: comment, C1: onlyExpertise, C2: {} }), 'ФО · комментарий есть у 1 из 3 жалоб');
  assert.equal(coverageLine(page, complaintRows(3), { C0: comment, C1: comment, C2: comment }), 'ФО · 3 комментария');
});

test('база цитат в карточке: разрез категорий, склонение, похвала и фрагмент экспертизы', () => {
  const comment = { client_comment: 'Синтетическая цитата' };
  const category = complaintRows(3, { category: 'Категория', category_group: 'Группа' });
  const block = render('voc', { rows: category, slice: category, verbatim: { status: 'ready', data: { items: { C0: comment, C1: onlyExpertise, C2: onlyExpertise } } } });
  const tabs = () => block.element.querySelector('.problem-toolbar').querySelectorAll('.segmented__tab');
  const initial = tabs()[0].dataset.label;
  const pickCut = (label) => tabs().find((node) => node.dataset.label === label).dispatch('click');
  pickCut('Категория негатива');
  try {
    assert.equal(readableText(block.element.querySelector('.problem-spotlight__title').querySelector('small')), 'Группа · комментарий есть у 1 из 3 жалоб');
  } finally {
    pickCut(initial);
  }

  assert.equal(coverageLine('voc', complaintRows(21), { C0: comment }), 'ФО · комментарий есть у 1 из 21 жалобы');
  assert.equal(coverageLine('voc', complaintRows(2, { mark: 5, problem_type: 'Позитив' }), { C0: comment }), 'Позитив · комментарий есть у 1 из 2 отзывов');

  const fragment = { ...onlyExpertise, quotes: { P1: { text: 'Синтетический фрагмент', expertise: true } } };
  assert.equal(coverageLine('voc', complaintRows(3, { problem_id: 'P1' }), { C0: comment, C1: fragment }), 'ФО · цитата есть у 2 из 3 жалоб', 'экспертиза — не комментарий клиента (D-05)');
});

test('скелет страницы роли — той же раскладки: таблица слева, справа сводка и цитаты под ней', () => {
  const calls = [];
  const block = { setHead() {}, setState: (...args) => calls.push(args), setContent() {} };
  renderVerbatimCards(block, { slice: [{}], state: { page: 'role-owner' }, verbatim: { status: 'loading' }, requestVerbatim() {} });
  const [state, skeleton] = calls[0];
  assert.equal(state, LOADING);
  const [column] = skeleton.children;
  const [split, ...rest] = column.children;
  assert.deepEqual(rest, []);
  assert.ok(split.classList.contains('problem-view__split'));
  assert.ok(split.children[0].querySelector('.problem-table--skeleton'));
  assert.ok(split.children[1].classList.contains('problem-view__spotlight'), 'в той же обёртке, что после загрузки: узкий блок ставит её над таблицей');
  const panel = split.children[1].firstElementChild;
  assert.ok(panel.classList.contains('problem-spotlight--side'));
  assert.equal(panel.querySelector('.problem-side__quotes').querySelectorAll('.verbatim-feed__item').length, 4);
});

test('раскладка страницы роли: колонка сводки высотой с таблицу, цитаты прокручиваются внутри, на узком блоке — одной колонкой', () => {
  const css = readFileSync(new URL('../site/css/blocks/verbatim.css', import.meta.url), 'utf8');
  const rule = (selector) => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? '';
  assert.match(rule('.problem-view__split'), /grid-template-columns:\s*minmax\(0, max-content\)/, 'таблица своей шириной');
  assert.match(rule('.problem-view__split'), /align-items:\s*stretch/, 'правая колонка — на высоту ряда');
  assert.match(rule('.problem-view__split > .problem-view__spotlight'), /container:\s*problem-side \/ size/, 'своей высоты ряду не предлагает');
  assert.match(rule('.problem-side__quotes'), /overflow-y:\s*auto/);
  assert.match(css, /@container verbatim-problems \(max-width: 960px\)\s*\{[^@]*\.problem-view__split \{\s*grid-template-columns:\s*minmax\(0, 1fr\)/s);
});
