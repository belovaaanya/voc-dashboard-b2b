/**
 * J-68: тепловая карта антидрайверов без щелей между строками липкой колонки,
 * с затуханием на стыке подписей и плиток и у правого края, с растягиваемой
 * колонкой названий. Ширина хранится желаемой и показывается по ширине карты.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FakeElement, installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { createLabels } from '../site/js/core/labels.js';
import { customPeriod } from '../site/js/core/period.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { createSelector } from '../site/js/state/selection.js';

installFakeDocument();
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
globalThis.requestAnimationFrame = (callback) => callback();
const KEY = 'voc.antidrivers.titleWidth';
const { createBlock } = await import('../site/js/shell/block.js');
const antidrivers = await import('../site/js/blocks/antidrivers.js');
const { clampTitleWidth, markOverflow, TITLE_WIDTH_MAX, TITLE_WIDTH_MIN } = antidrivers;

/* Правила CSS сравниваются без пробелов: проверка не зависит от переносов и отступов */
const squash = (text) => text.replace(/\s+/g, '');
const css = squash(readFileSync(new URL('../site/css/blocks/antidrivers.css', import.meta.url), 'utf8'));
const tokens = squash(readFileSync(new URL('../site/css/tokens.css', import.meta.url), 'utf8'));
const body = (selector) => css.match(new RegExp(`(?:^|\\}|\\*/)${squash(selector).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`))?.[1] ?? '';

const reference = { operations: { АБМ: { 'Триггер': { product: 'Продукт', kp: 'КП' } } } };
function render(module = antidrivers, frameWidth = 1000) {
  const restore = FakeElement.prototype.getBoundingClientRect;
  FakeElement.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: frameWidth, bottom: 0, width: frameWidth, height: 0 });
  try {
    const rows = [rating({ appeal_date: '2026-05-01', operations: ['Триггер'] }), rating({ appeal_date: '2026-05-02', operations: ['Триггер'] })];
    const period = customPeriod('2026-05-01', '2026-05-02');
    const state = { channel: 'АБМ', filters: {}, focus: null };
    const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
    const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
    module.renderAntidrivers(block, { rows, state, period, reference, select, label: createLabels(reference), slice: select().rows,
      previousSlice: select().previous, previousPeriod: select().previousPeriod, setState() {} });
    const resizer = block.element.querySelector('.heatmap-resizer');
    const view = block.element.querySelector('.antidriver-heatmap');
    return { block, resizer, width: () => view.style['--heatmap-row-title-width'] ?? view.style.getPropertyValue?.('--heatmap-row-title-width') };
  } finally {
    FakeElement.prototype.getBoundingClientRect = restore;
  }
}

/* Модуль держит ширину между отрисовками: каждый тест начинает с исходной */
function reset() {
  render().resizer.dispatch('keydown', { key: 'Home', preventDefault() {} });
  store.clear();
}

test('J-68 строки без щелей: border-spacing 0, промежутки — полями ячеек', () => {
  assert.match(body('.heatmap'), /border-spacing:0/);
  assert.match(body('.heatmap th, .heatmap td'), /padding:1px/);
});

test('J-68 липкая колонка тяжелее `.heatmap th`: поле справа — зона затухания; в forced-colors — плотный фон', () => {
  const title = body('.heatmap th.heatmap__row-title');
  assert.match(title, /padding-inline-end:var\(--heatmap-fade\)/);
  assert.match(title, /background:linear-gradient\(toright,var\(--heatmap-sticky-fill\)calc\(100%-var\(--heatmap-fade\)\),transparent\)/);
  assert.match(css, /@media\(forced-colors:active\)\{\.heatmapth\.heatmap__row-title\{background:Canvas;\}\}/);
});

test('J-68 правый край затухает наложением, полоса прокрутки — нет; маски на прокрутке нет', () => {
  const fade = body('.heatmap-frame:has(> .heatmap-scroll[data-more-end])::after');
  assert.match(fade, /background:linear-gradient\(toright,transparent,var\(--heatmap-sticky-fill\)\)/);
  assert.match(fade, /inset-block:0calc\(var\(--scrollbar-size\)\+var\(--space-2\)\)/, 'наложение кончается над полосой прокрутки');
  assert.match(fade, /pointer-events:none/);
  assert.doesNotMatch(css, /mask-image/, 'маска на области прокрутки гасила всю карту в Chrome');
});

test('J-68 «справа есть колонки» — по положению прокрутки', () => {
  const scroll = new FakeElement('div');
  Object.assign(scroll, { scrollLeft: 0, clientWidth: 500, scrollWidth: 2000 });
  markOverflow(scroll);
  assert.equal(scroll.dataset.moreEnd, '');
  scroll.scrollLeft = 1500;
  markOverflow(scroll);
  assert.equal(scroll.dataset.moreEnd, undefined, 'конец прокрутки — без затухания');
  scroll.scrollWidth = 500;
  scroll.scrollLeft = 0;
  markOverflow(scroll);
  assert.equal(scroll.dataset.moreEnd, undefined, 'всё помещается — без затухания');
});

test('J-68 пределы ширины: не уже исходной, не шире половины карты и максимума', () => {
  assert.equal(clampTitleWidth(100, 1000), TITLE_WIDTH_MIN);
  assert.equal(clampTitleWidth(300, 1000), 300);
  assert.equal(clampTitleWidth(900, 2000), TITLE_WIDTH_MAX);
  assert.equal(clampTitleWidth(400, 600), 300, 'на узкой карте — не больше половины');
  assert.equal(clampTitleWidth(400, 0), 400, 'ширина рамки неизвестна — предел по максимуму');
});

test('J-68 клавиши ручки: стрелка, End по ширине карты, Home; aria-valuemax — реальный предел', () => {
  reset();
  const { resizer, width } = render(antidrivers, 600);
  assert.equal(resizer.getAttribute('role'), 'separator');
  assert.equal(resizer.getAttribute('aria-valuemax'), '300', 'карта 600 px — предел 300');
  resizer.dispatch('keydown', { key: 'ArrowRight', preventDefault() {} });
  assert.equal(resizer.getAttribute('aria-valuenow'), '176');
  assert.equal(width(), '176px');
  assert.equal(store.get(KEY), '176', 'желаемая ширина сохранена');
  resizer.dispatch('keydown', { key: 'Home', preventDefault() {} });
  assert.equal(resizer.getAttribute('aria-valuenow'), String(TITLE_WIDTH_MIN));
  assert.equal(width(), '', 'исходная — свойство снято, ширина из токена');
  assert.equal(store.has(KEY), false);
});

test('J-68 перетаскивание и двойной клик: ширина сохраняется по потере захвата, двойной клик — исходная', () => {
  reset();
  const { resizer, width } = render(antidrivers, 1000);
  resizer.dispatch('pointerdown', { button: 0, clientX: 100, pointerId: 1, preventDefault() {} });
  resizer.dispatch('pointermove', { clientX: 240 });
  assert.equal(width(), '300px');
  assert.equal(store.has(KEY), false, 'во время перетаскивания не пишем в хранилище');
  resizer.dispatch('lostpointercapture', {});
  assert.equal(store.get(KEY), '300', 'после отпускания — сохранена');
  resizer.dispatch('pointermove', { clientX: 400 });
  assert.equal(width(), '300px', 'после отпускания движение не меняет ширину');
  resizer.dispatch('dblclick', {});
  assert.equal(width(), '');
  assert.equal(store.has(KEY), false);
});

test('J-68 сохранённая ширина показывается по текущей карте; мусор в хранилище — исходная', async () => {
  store.set(KEY, '99999');
  const fresh = await import('../site/js/blocks/antidrivers.js?stored-huge');
  const narrow = render(fresh, 400);
  assert.equal(narrow.width(), '200px', 'на карте 400 px подписи не шире половины');
  assert.equal(render(fresh, 2000).width(), `${TITLE_WIDTH_MAX}px`, 'и не шире максимума');
  store.set(KEY, 'abc');
  const garbage = await import('../site/js/blocks/antidrivers.js?stored-garbage');
  assert.equal(render(garbage, 1000).width(), '');
  store.clear();
});

test('J-74 легенда и её пояснение — связанная пара с зазором 4, без слипания строк', () => {
  assert.match(body('.heatmap-legend'), /gap:var\(--space-1\)var\(--space-3\)/);
  assert.doesNotMatch(body('.heatmap-legend'), /gap:0/, 'нулевой зазор между строками легенды');
});
