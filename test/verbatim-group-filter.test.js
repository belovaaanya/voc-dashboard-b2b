/** Фильтр «Топ проблем» по группе строки (ФО или группа негатива): клик по группе, чип со сбросом, клавиатура, главная и «Для аналитика». */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderVerbatimCards, filterByGroup } = await import('../site/js/blocks/verbatim-cards.js');

const period = { from: '2026-05-01', to: '2026-05-31' };
const rows = [
  rating({ voc_ccode: 'A1', mark: 1, domain: 'ФО А', problem: 'Проблема 1', category: 'Кат 1', category_group: 'Группа X' }),
  rating({ voc_ccode: 'A2', mark: 2, domain: 'ФО А', problem: 'Проблема 1', category: 'Кат 1', category_group: 'Группа X' }),
  rating({ voc_ccode: 'A3', mark: 2, domain: 'ФО А', problem: 'Проблема 2', category: 'Кат 2', category_group: 'Группа X' }),
  rating({ voc_ccode: 'B1', mark: 1, domain: 'ФО Б', problem: 'Проблема 3', category: 'Кат 3', category_group: 'Группа Y' }),
];
const data = { items: Object.fromEntries(rows.map((row) => [row.voc_ccode, { client_comment: `Цитата ${row.voc_ccode}` }])) };
const contextFor = (analyst, channel = 'АБМ') => ({ analyst, rows, slice: rows, previousSlice: [], period, state: { channel, filters: {}, focus: null },
  verbatim: { status: 'ready', data }, label: (_, code) => code, requestVerbatim() {},
  select: ({ from, to }) => ({ rows: rows.filter((row) => row.appeal_date >= from && row.appeal_date <= to), period: { from, to } }) });

const names = (block) => block.element.querySelectorAll('.problem-table__name').map(readableText);
const groupButtons = (block) => block.element.querySelectorAll('.problem-table__group-button');
const buttonOf = (block, group) => groupButtons(block).find((node) => node.dataset.group === group);
const chip = (block) => block.element.querySelectorAll('.focus-chip').find((node) => node.dataset.action === 'group-clear') ?? null;
const tab = (block, label) => block.element.querySelectorAll('.segmented__tab').find((node) => node.dataset.label === label);

for (const [title, analyst, channel] of [['главная, АБМ', false, 'АБМ'], ['главная, НИБ', false, 'НИБ'], ['«Для аналитика», АБМ', true, 'АБМ'], ['«Для аналитика», НИБ', true, 'НИБ']]) {
  test(`клик по ФО строки оставляет в таблице и ленте только её, чип снимает фильтр: ${title}`, () => {
    const block = createBlock({ id: 'test', title: 'Топ проблем' });
    const context = contextFor(analyst, channel);
    renderVerbatimCards(block, context);
    assert.deepEqual(names(block), ['Проблема 1', 'Проблема 2', 'Проблема 3']);
    assert.equal(chip(block), null, 'без выбора чипа нет');

    buttonOf(block, 'ФО Б').dispatch('click');
    assert.deepEqual(names(block), ['Проблема 3'], 'остались строки одной ФО');
    assert.equal(block.element.querySelector('.problem-spotlight__quotes').getAttribute('aria-label'), 'Комментарии: Проблема 3', 'цитаты — выбранной видимой строки');
    assert.match(readableText(chip(block)), /Функ\.\s*область\s*ФО Б/);
    assert.match(chip(block).getAttribute('aria-label'), /^Снять фильтр по группе: .*ФО Б$/);
    assert.equal(buttonOf(block, 'ФО Б').getAttribute('aria-pressed'), 'true');
    assert.equal(document.activeElement, buttonOf(block, 'ФО Б'), 'фокус остался на группе');

    chip(block).dispatch('click');
    assert.deepEqual(names(block), ['Проблема 1', 'Проблема 2', 'Проблема 3'], 'сброс возвращает все строки');
    assert.equal(chip(block), null);
  });
}

test('группа — кнопка с aria-pressed: нативная кнопка, повторный клик по выбранной снимает фильтр', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor(true));
  const button = buttonOf(block, 'ФО А');
  assert.equal(button.tagName.toLowerCase(), 'button');
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  button.dispatch('click');
  assert.deepEqual(names(block), ['Проблема 1', 'Проблема 2']);
  buttonOf(block, 'ФО А').dispatch('click');
  assert.deepEqual(names(block), ['Проблема 1', 'Проблема 2', 'Проблема 3']);
  assert.equal(chip(block), null);
});

test('фильтр по группе не пересчитывает долю и «было» строк и держится при смене сортировки', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor(true));
  const counts = () => block.element.querySelectorAll('.problem-table__row').map((row) => [row.querySelector('.problem-table__total'), row.querySelector('.problem-table__share')].map(readableText).join('|'));
  const before = counts();
  buttonOf(block, 'ФО А').dispatch('click');
  assert.deepEqual(counts(), before.slice(0, 2), 'жалобы и доля строки те же, что без фильтра (база — весь срез)');
  const sortBy = (label) => block.element.querySelectorAll('.problem-table__head').find((node) => readableText(node).replace(/\s/g, ' ') === label).querySelector('.sort-button');
  sortBy('Функ. область').dispatch('click');
  try {
    assert.deepEqual(names(block), ['Проблема 1', 'Проблема 2'], 'сортировка держит фильтр');
    assert.ok(chip(block));
  } finally {
    sortBy('Проблематика').dispatch('click');
  }
});

test('смена разреза сбрасывает фильтр по группе; у ДКО фильтр — по группе негатива', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor(true));
  buttonOf(block, 'ФО А').dispatch('click');
  tab(block, 'Категория негатива').dispatch('click');
  assert.equal(chip(block), null, 'ФО не переходит в другой разрез');
  assert.deepEqual(names(block).sort(), ['Кат 1', 'Кат 2', 'Кат 3']);
  buttonOf(block, 'Группа Y').dispatch('click');
  assert.deepEqual(names(block), ['Кат 3']);
  assert.match(readableText(chip(block)), /Группа негатива\s*Группа Y/);
});

test('filterByGroup: без группы — все строки, с группой — только её; positive control на неизвестной группе', () => {
  const items = [{ group: 'А', key: 1 }, { group: 'Б', key: 2 }, { group: null, key: 3 }];
  assert.equal(filterByGroup(items, null), items);
  assert.deepEqual(filterByGroup(items, 'А').map(({ key }) => key), [1]);
  assert.deepEqual(filterByGroup(items, 'нет такой'), []);
});
