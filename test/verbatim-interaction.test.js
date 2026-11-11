import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { createBlock } = await import('../site/js/block.js');
const { renderVerbatimCards } = await import('../site/js/blocks/verbatim-cards.js');
const period = { from: '2026-05-01', to: '2026-05-31' };
const rows = Array.from({ length: 12 }, (_, index) => rating({ voc_ccode: `P${index}`, mark: 1, problem: `Тема ${String(index).padStart(2, '0')}`, domain: `ФО ${String(index).padStart(2, '0')}`, category: `ДКО ${index}`, category_group: `Группа ${String(index).padStart(2, '0')}` }));
rows.push(rating({ voc_ccode: 'other', appeal_date: '2026-05-03', problem: 'Тема 00', domain: 'ФО 00', category: 'ДКО 0', category_group: 'Группа 00', segment: 'КИБ', mark: 3 }));
const data = { items: Object.fromEntries(rows.map((row) => [row.voc_ccode, { client_comment: `Синтетическая цитата ${row.voc_ccode}` }])) };
function context() {
  return { rows, slice: rows, previousSlice: [], period, state: { channel: 'АБМ', filters: {}, focus: null },
    verbatim: { status: 'ready', data }, label: (_, code) => code, requestVerbatim() {},
    select: ({ from, to }) => ({ rows: rows.filter((row) => row.appeal_date >= from && row.appeal_date <= to), period: { from, to } }) };
}
/* Название проблемы в строке таблицы — кнопка выбора (J-114) */
const cards = (block) => block.element.querySelectorAll('.problem-table__name');
const rowsOf = (block) => block.element.querySelectorAll('.problem-table__row');
/* В fake DOM событие не всплывает: клик по названию доходит до строки, как в браузере */
const click = (node) => { for (let current = node; current; current = current.parentElement) current.dispatch('click'); };
const more = (block) => block.element.querySelector('.verbatim-problems__more');
const tab = (block, label) => block.element.querySelectorAll('.segmented__tab').find((node) => node.dataset.label === label);

const feedTexts = (block) => block.element.querySelectorAll('.verbatim-feed__quote').map((node) => node.textContent);
/* J-119: ключ строки «ФО и проблематика» — пара; в проверках — название проблемы */
const problemOf = (key) => key.split('\u001f').pop();
const pressed = (block) => cards(block).filter((card) => card.getAttribute('aria-pressed') === 'true').map((card) => problemOf(card.dataset.problemKey));
const selectedRows = (block) => rowsOf(block).filter((row) => row.classList.contains('is-selected')).map((row) => problemOf(row.dataset.problemKey));

test('J-113 первая проблема выбрана сразу, лента — её комментарии от свежих к старым со звёздами, датой и сегментом', () => {
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, context());
  assert.equal(cards(block).length, 5, 'слева топ-5');
  assert.equal(rowsOf(block).length, 5);
  assert.deepEqual(pressed(block), ['Тема 00']);
  assert.deepEqual(selectedRows(block), ['Тема 00'], 'выбранная строка — с подложкой');
  assert.deepEqual(feedTexts(block), ['«Синтетическая цитата other»', '«Синтетическая цитата P0»']);
  const [first] = block.element.querySelectorAll('.verbatim-feed__item');
  assert.equal(first.querySelectorAll('.verbatim-card__star--filled').length, 3);
  assert.match(readableText(first.querySelector('.verbatim-feed__source')), /^03\.05\.26 · КИБ · .*Отправка платежа/);
  assert.equal(block.element.querySelector('.verbatim-feed').getAttribute('aria-label'), 'Комментарии: Тема 00');
  assert.equal(cards(block)[0].getAttribute('aria-controls'), block.element.querySelector('.verbatim-feed').getAttribute('id'));
});

test('J-113 клик по строке выбирает проблему: лента меняется, фокус остаётся на строке, выбор — aria-pressed', () => {
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, context());
  cards(block)[2].focus();
  click(cards(block)[2]);
  assert.deepEqual(pressed(block), ['Тема 02']);
  assert.deepEqual(selectedRows(block), ['Тема 02']);
  assert.deepEqual(feedTexts(block), ['«Синтетическая цитата P2»']);
  assert.equal(document.activeElement, cards(block)[2]);
  assert.equal((cards(block)[2].tagName ?? cards(block)[2].tag).toLowerCase(), 'button', 'название — кнопка: Enter и Space работают без своих обработчиков');
  rowsOf(block)[4].dispatch('click');
  assert.deepEqual(pressed(block), ['Тема 04'], 'клик по любой ячейке строки тоже выбирает');
});

test('J-113 «Показать ещё» добавляет пять, «Скрыть» возвращает пять; скрытая выбранная проблема уступает выбор первой', () => {
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, context());
  const hide = () => block.element.querySelector('.verbatim-problems__collapse');
  assert.equal(hide(), null);
  more(block).dispatch('click');
  assert.equal(cards(block).length, 10);
  assert.equal(document.activeElement, cards(block)[5]);
  click(cards(block)[7]);
  assert.deepEqual(pressed(block), ['Тема 07']);
  more(block).dispatch('click');
  assert.equal(cards(block).length, 12);
  assert.equal(more(block), null);
  hide().dispatch('click');
  assert.equal(cards(block).length, 5);
  assert.deepEqual(pressed(block), ['Тема 00']);
  assert.deepEqual(feedTexts(block), ['«Синтетическая цитата other»', '«Синтетическая цитата P0»']);
  assert.equal(document.activeElement, more(block));
});

test('J-113 лента показывает 20 комментариев и добавляет по 20, фокус — на первом новом; «Скрыть» возвращает 20', () => {
  const many = Array.from({ length: 45 }, (_, index) => rating({ voc_ccode: `F${index}`, mark: 2, problem: 'Тема F', appeal_date: `2026-05-${String(1 + (index % 28)).padStart(2, '0')}` }));
  const texts = { items: Object.fromEntries(many.map((row) => [row.voc_ccode, { client_comment: `Отзыв ${row.voc_ccode}` }])) };
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, { ...context(), rows: many, slice: many, verbatim: { status: 'ready', data: texts } });
  const entries = () => block.element.querySelectorAll('.verbatim-feed__item');
  const feedMore = () => block.element.querySelector('.verbatim-feed__more');
  assert.equal(entries().length, 20);
  const dates = entries().map((node) => node.querySelector('time').getAttribute('datetime'));
  assert.deepEqual(dates, [...dates].sort().reverse(), 'свежие сверху');
  feedMore().dispatch('click');
  assert.equal(entries().length, 40);
  assert.equal(document.activeElement, entries()[20]);
  feedMore().dispatch('click');
  assert.equal(entries().length, 45);
  assert.equal(feedMore(), null);
  const feedHide = () => block.element.querySelector('.verbatim-feed__collapse');
  feedHide().dispatch('click');
  assert.equal(entries().length, 20, '«Скрыть» возвращает 20');
  assert.equal(feedHide(), null, 'при 20 показанных «Скрыть» нет');
  assert.equal(document.activeElement, feedMore());
});

test('смена среза, разреза и вида сбрасывает раскрытие и выбор; день графика их не трогает (J-49)', () => {
  const block = createBlock({ title: 'Топ проблем' });
  let ctx = context();
  const expanded = () => { more(block).dispatch('click'); assert.equal(cards(block).length, 10); };
  renderVerbatimCards(block, ctx);
  expanded();
  click(cards(block)[6]);
  tab(block, 'ДКО').dispatch('click');
  assert.equal(cards(block).length, 5);
  assert.deepEqual(pressed(block), [problemOf(cards(block)[0].dataset.problemKey)]);
  expanded();
  tab(block, 'Новые').dispatch('click');
  assert.equal(cards(block).length, 5);
  tab(block, 'ФО и проблематика').dispatch('click');
  tab(block, 'Частотные').dispatch('click');
  for (const state of [{ channel: 'НИБ' }, { filters: { segment: ['ММБ'] } }]) {
    expanded();
    ctx = { ...ctx, state: { ...ctx.state, ...state } };
    renderVerbatimCards(block, ctx);
    assert.equal(cards(block).length, 5);
  }
  expanded();
  click(cards(block)[6]);
  renderVerbatimCards(block, { ...ctx, state: { ...ctx.state, focus: '2026-05-01' } });
  assert.equal(cards(block).length, 10, 'J-49: день графика блок не меняет и раскрытие не сбрасывает');
  assert.deepEqual(pressed(block), ['Тема 06'], 'и выбор проблемы тоже');
});

test('перерисовка того же среза сохраняет выбор; проблема, которой больше нет, уступает выбор первой', () => {
  const block = createBlock({ title: 'Топ проблем' });
  const ctx = context();
  renderVerbatimCards(block, ctx);
  click(cards(block)[3]);
  renderVerbatimCards(block, ctx);
  assert.deepEqual(pressed(block), ['Тема 03']);
  const narrowed = rows.filter((row) => row.voc_ccode !== 'P3');
  renderVerbatimCards(block, { ...ctx, rows: narrowed, slice: narrowed });
  assert.deepEqual(pressed(block), ['Тема 00']);
});

test('J-120 частотность — мини-график столбиками в одной ячейке: высота — доля от максимума видимых строк, пустой шаг без столбика; плашек тепловой карты нет', () => {
  const heat = [
    ...Array.from({ length: 4 }, (_, index) => rating({ voc_ccode: `H${index}`, mark: 1, problem: 'Тема H', appeal_date: '2026-05-01' })),
    rating({ voc_ccode: 'H4', mark: 1, problem: 'Тема H', appeal_date: '2026-05-20' }),
    rating({ voc_ccode: 'L0', mark: 2, problem: 'Тема L', appeal_date: '2026-05-20' }),
  ];
  const texts = { items: Object.fromEntries(heat.map((row) => [row.voc_ccode, { client_comment: `Отзыв ${row.voc_ccode}` }])) };
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, { ...context(), rows: heat, slice: heat, verbatim: { status: 'ready', data: texts } });
  const table = block.element.querySelector('.problem-table');
  const head = table.querySelector('thead').children[0].children.map((cell) => cell.textContent);
  assert.equal(head[head.indexOf('Жалоб') + 1], 'Частотность', 'J-120: одна колонка частотности — сразу за жалобами');
  assert.equal(head.filter((text) => text === 'Частотность').length, 1);
  const charts = rowsOf(block).map((row) => row.querySelectorAll('.mini-bars'));
  const afterTotal = (row) => row.children[row.children.findIndex((cell) => cell.classList.contains('problem-table__total')) + 1];
  assert.ok(rowsOf(block).every((row) => afterTotal(row).classList.contains('problem-table__spark')), 'ячейка графика — сразу за жалобами');
  assert.ok(charts.every((found) => found.length === 1), 'график в каждой строке');
  const bars = charts.map(([chart]) => chart.querySelectorAll('.mini-bars__bar'));
  assert.ok(bars.every((row) => row.length === bars[0].length && row.length > 1), 'столбик на каждый шаг периода');
  const values = bars.flat().map((bar) => Number(/^[^:]+: (\d+)/.exec(bar.title)[1]));
  const max = Math.max(...values);
  assert.equal(max, 4, 'positive control: четыре жалобы в первом шаге');
  for (const [index, bar] of bars.flat().entries()) {
    const value = values[index];
    if (value) assert.equal(bar.style.getPropertyValue('--bar-height'), `${Math.max(8, Math.round((value / max) * 100))}%`);
    else {
      assert.match(bar.attributes.class, /mini-bars__bar--empty/);
      assert.equal(bar.style.getPropertyValue('--bar-height'), '', 'пустой шаг без высоты');
    }
  }
  assert.ok(values.includes(1) && values.includes(0), 'positive control: есть слабый и пустой шаги');
  assert.match(charts[0][0].getAttribute('aria-label'), /^Жалобы по неделям: .+ — 4/, 'весь ряд — в подписи графика');
  assert.equal(table.querySelectorAll('.heatmap-cell').length, 0, 'плашек тепловой карты в таблице нет');
});

test('J-120 частая версия — номер и сектор её доли, процент в подсказке', () => {
  const versioned = [
    rating({ voc_ccode: 'V1', mark: 1, problem: 'Тема V', device_os: 'ios' }),
    rating({ voc_ccode: 'V2', mark: 1, problem: 'Тема V', device_os: 'ios' }),
    rating({ voc_ccode: 'V3', mark: 1, problem: 'Тема V', device_os: 'ios' }),
    rating({ voc_ccode: 'V4', mark: 1, problem: 'Тема V', device_os: 'ios' }),
  ];
  const versions = { V1: '5.12.0', V2: '5.12.0', V3: '5.12.0', V4: '5.11.2' };
  const texts = { items: Object.fromEntries(versioned.map((row) => [row.voc_ccode, { client_comment: `Отзыв ${row.voc_ccode}`, app_version: versions[row.voc_ccode] }])) };
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, { ...context(), rows: versioned, slice: versioned, verbatim: { status: 'ready', data: texts } });
  const cell = block.element.querySelector('.problem-table__version');
  assert.equal(cell.querySelector('.problem-table__version-body').children[0].textContent, '5.12.0');
  const pie = cell.querySelector('.share-pie');
  assert.equal(pie.style.getPropertyValue('--share'), '75%');
  assert.match(pie.getAttribute('aria-label'), /^Версия 5\.12\.0: 75,0\s%/);
  assert.doesNotMatch(cell.textContent, /%/, 'процента текстом в ячейке нет');
});

test('J-114 у комментария ленты — ОС и версия приложения, когда они есть', () => {
  const device = [
    rating({ voc_ccode: 'D1', mark: 1, problem: 'Тема D', appeal_date: '2026-05-02', device_os: 'ios' }),
    rating({ voc_ccode: 'D2', mark: 1, problem: 'Тема D', appeal_date: '2026-05-01' }),
  ];
  const texts = { items: { D1: { client_comment: 'Отзыв D1', app_version: '5.12.0' }, D2: { client_comment: 'Отзыв D2' } } };
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, { ...context(), rows: device, slice: device, verbatim: { status: 'ready', data: texts } });
  const sources = block.element.querySelectorAll('.verbatim-feed__source').map((node) => node.textContent);
  assert.deepEqual(sources, ['02.05.26 · ММБ · iOS версия 5.12.0 · Отправка платежа', '01.05.26 · ММБ · Отправка платежа']);
});
