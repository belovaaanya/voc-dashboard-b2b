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
const { clampTitleWidth, contentTitleWidth, TITLE_WIDTH_MAX, TITLE_WIDTH_MIN } = antidrivers;
const { markEdges } = await import('../site/js/components/h-scroll.js');

/* Правила CSS сравниваются без пробелов: проверка не зависит от переносов и отступов */
const squash = (text) => text.replace(/\s+/g, '');
const css = squash(readFileSync(new URL('../site/css/blocks/antidrivers.css', import.meta.url), 'utf8'));
const tokens = squash(readFileSync(new URL('../site/css/tokens.css', import.meta.url), 'utf8'));
const source = readFileSync(new URL('../site/js/blocks/antidrivers.js', import.meta.url), 'utf8');
const body = (selector) => css.match(new RegExp(`(?:^|\\}|\\*/)${squash(selector).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`))?.[1] ?? '';

const reference = { operations: { АБМ: { 'Триггер': { product: 'Продукт', kp: 'КП' } } } };
/* По умолчанию — раздел «Для аналитика»: там у карты есть переключатель «Цвет:» */
function render(module = antidrivers, frameWidth = 1000, analyst = true) {
  const restore = FakeElement.prototype.getBoundingClientRect;
  FakeElement.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: frameWidth, bottom: 0, width: frameWidth, height: 0 });
  try {
    const rows = [rating({ appeal_date: '2026-05-01', operations: ['Триггер'] }), rating({ appeal_date: '2026-05-02', operations: ['Триггер'] })];
    const period = customPeriod('2026-05-01', '2026-05-02');
    const state = { channel: 'АБМ', filters: {}, focus: null };
    const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
    const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
    module.renderAntidrivers(block, { rows, state, period, reference, select, label: createLabels(reference), slice: select().rows,
      previousSlice: select().previous, previousPeriod: select().previousPeriod, analyst, setState() {} });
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
  assert.match(body('.heatmap th, .heatmap td'), /padding:1px/, 'между плитками 2 px');
});

test('J-68 липкая колонка тяжелее `.heatmap th`: поле справа — зона затухания; в forced-colors — плотный фон', () => {
  const title = body('.heatmap th.heatmap__row-title');
  assert.match(title, /padding-inline-end:var\(--heatmap-fade\)/);
  assert.match(title, /background:linear-gradient\(toright,var\(--heatmap-sticky-fill\)calc\(100%-var\(--heatmap-fade\)\),transparent\)/);
  assert.match(css, /@media\(forced-colors:active\)\{\.heatmapth\.heatmap__row-title\{background:Canvas;\}\}/);
});

test('J-68 правый край затухает наложением, полоса прокрутки — нет; маска общего h-scroll снята', () => {
  const fade = body(".heatmap-frame:has(> .heatmap-scroll[data-fade-end='true'])::after");
  assert.match(fade, /background:linear-gradient\(toright,transparent,var\(--heatmap-sticky-fill\)\)/);
  assert.match(fade, /inset-block:0calc\(var\(--scrollbar-size\)\+var\(--space-2\)\)/, 'наложение кончается над полосой прокрутки');
  assert.match(fade, /pointer-events:none/);
  /* Маска на области прокрутки с липкой колонкой гасила всю карту в Chrome: карта берёт hScroll без маски, края — те же data-fade-* */
  assert.match(source, /hScroll\(table, \{ className: 'heatmap-scroll', fade: 'none' \}\)/);
  assert.equal(css.match(/mask-image/g), null, 'своей маски у карты нет');
});

test('J-68 «справа есть колонки» — по положению прокрутки', () => {
  const scroll = new FakeElement('div');
  Object.assign(scroll, { scrollLeft: 0, clientWidth: 500, scrollWidth: 2000 });
  markEdges(scroll);
  assert.equal(scroll.dataset.fadeEnd, 'true');
  scroll.scrollLeft = 1500;
  markEdges(scroll);
  assert.equal(scroll.dataset.fadeEnd, 'false', 'конец прокрутки — без затухания');
  scroll.scrollWidth = 500;
  scroll.scrollLeft = 0;
  markEdges(scroll);
  assert.equal(scroll.dataset.fadeEnd, 'false', 'всё помещается — без затухания');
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
  assert.equal(resizer.getAttribute('aria-valuenow'), '216');
  assert.equal(width(), '216px');
  assert.equal(store.get(KEY), '216', 'желаемая ширина сохранена');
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
  assert.equal(width(), '340px');
  assert.equal(store.has(KEY), false, 'во время перетаскивания не пишем в хранилище');
  resizer.dispatch('lostpointercapture', {});
  assert.equal(store.get(KEY), '340', 'после отпускания — сохранена');
  resizer.dispatch('pointermove', { clientX: 400 });
  assert.equal(width(), '340px', 'после отпускания движение не меняет ширину');
  resizer.dispatch('dblclick', {});
  assert.equal(width(), '');
  assert.equal(store.has(KEY), false);
});

test('J-68 сохранённая ширина показывается по текущей карте; мусор в хранилище — исходная', async () => {
  store.set(KEY, '99999');
  const fresh = await import('../site/js/blocks/antidrivers.js?stored-huge');
  const narrow = render(fresh, 440);
  assert.equal(narrow.width(), '220px', 'на карте 440 px подписи не шире половины');
  assert.equal(render(fresh, 2000).width(), `${TITLE_WIDTH_MAX}px`, 'и не шире максимума');
  store.set(KEY, 'abc');
  const garbage = await import('../site/js/blocks/antidrivers.js?stored-garbage');
  assert.equal(render(garbage, 1000).width(), '');
  store.clear();
});

const selectTab = (block, label, name) => [...block.element.querySelectorAll('.segmented')
  .find((group) => group.getAttribute('aria-label') === label).children].find((tab) => tab.dataset.label === name).dispatch('click');

test('легенда: пункты цвета и значок «i», пояснение — в подсказке; без плана — строка состояния; перед режимами «Цвет:»', () => {
  reset();
  const { block } = render();
  const legend = () => block.element.querySelector('.heatmap-legend');
  assert.equal(legend().querySelector('.heatmap-legend__hint'), null, 'без плана пунктов и значка нет');
  assert.match(legend().querySelector('.heatmap-legend__note').textContent, /нет планового коридора/);
  assert.equal(block.element.querySelector('.segmented-field__caption').textContent, 'Цвет:');
  for (const [mode, text] of [['Урон', /теряет из-за элемента/], ['Влияние', /тянет средний VOC/]]) {
    selectTab(block, 'Подсветка тепловой карты', mode);
    const hint = legend().querySelector('.heatmap-legend__hint');
    assert.equal(hint.getAttribute('aria-label'), `Что значит цвет: ${mode}`);
    assert.equal(hint.getAttribute('tabindex'), '0');
    assert.match(hint.getAttribute('aria-description'), text, 'пояснение доступно и без открытой подсказки');
    assert.equal(legend().querySelector('.heatmap-legend__note'), null, 'текста пояснения в строке нет');
  }
  selectTab(block, 'Подсветка тепловой карты', 'План');
  assert.match(body('.heatmap-legend'), /gap:var\(--space-1\)var\(--space-3\)/, 'J-74: зазор между пунктами не нулевой');
});

/* Подписи с заданной шириной текста: scrollWidth не меньше clientWidth, а clientWidth — от показанной ширины колонки */
function stubLabels(block, textWidths) {
  const view = block.element.querySelector('.antidriver-heatmap');
  const shown = () => parseFloat(view.style['--heatmap-row-title-width'] ?? view.style.getPropertyValue?.('--heatmap-row-title-width')) || TITLE_WIDTH_MIN;
  block.element.querySelectorAll('.heatmap__row-label').forEach((label, index) => {
    Object.defineProperty(label, 'clientWidth', { configurable: true, get: () => Math.min(textWidths[index], shown() - 41) });
    Object.defineProperty(label, 'scrollWidth', { configurable: true, get: () => textWidths[index] });
  });
}
function withFrame(width, action) {
  const restore = FakeElement.prototype.getBoundingClientRect;
  FakeElement.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: 0, width, height: 0 });
  try {
    return action();
  } finally {
    FakeElement.prototype.getBoundingClientRect = restore;
  }
}

test('ширина по названиям: длинное название расширяет колонку, Home после ручной ширины возвращает её, предел — половина карты', () => {
  reset();
  const { block, resizer, width } = render();
  stubLabels(block, [200]);
  withFrame(1000, () => resizer.fit());
  assert.equal(width(), `${200 + 41 + 2}px`, 'под название с запасом 2 px');
  withFrame(1000, () => resizer.dispatch('keydown', { key: 'End', preventDefault() {} }));
  assert.equal(width(), '480px');
  withFrame(1000, () => resizer.dispatch('keydown', { key: 'Home', preventDefault() {} }));
  assert.equal(width(), '243px', 'Home — снова по названию, а не прежняя ручная ширина');
  assert.equal(store.has(KEY), false);
  withFrame(440, () => resizer.fit());
  assert.equal(width(), '220px', 'на узкой карте — не шире половины');
  stubLabels(block, [100]);
  withFrame(1000, () => resizer.fit());
  assert.equal(width(), '', 'короткие названия — исходная ширина');
});

test('клик по ручке с дрожью указателя не фиксирует ручную ширину', () => {
  reset();
  const { block, resizer, width } = render();
  stubLabels(block, [200]);
  withFrame(1000, () => {
    resizer.fit();
    resizer.dispatch('pointerdown', { button: 0, clientX: 100, pointerId: 1, preventDefault() {} });
    resizer.dispatch('pointermove', { clientX: 101 });
    resizer.dispatch('lostpointercapture', {});
  });
  assert.equal(store.has(KEY), false, 'positive control ниже: движение дальше порога сохраняет');
  stubLabels(block, [100]);
  withFrame(1000, () => resizer.fit());
  assert.equal(width(), '', 'ширина осталась по названиям');
  withFrame(1000, () => {
    resizer.dispatch('pointerdown', { button: 0, clientX: 100, pointerId: 1, preventDefault() {} });
    resizer.dispatch('pointermove', { clientX: 140 });
    resizer.dispatch('lostpointercapture', {});
  });
  assert.equal(store.get(KEY), '240');
  reset();
});

test('ширина колонки по умолчанию — под самое длинное название, с запасом на дробные пиксели', () => {
  const label = (scrollWidth, clientWidth) => ({ scrollWidth, clientWidth });
  assert.equal(contentTitleWidth([label(100, 100), label(120, 120)], TITLE_WIDTH_MIN), TITLE_WIDTH_MIN, 'всё влезает — исходная');
  assert.equal(contentTitleWidth([label(163, 119), label(140, 119)], TITLE_WIDTH_MIN), TITLE_WIDTH_MIN + 44 + 2);
  assert.equal(contentTitleWidth([], TITLE_WIDTH_MIN), TITLE_WIDTH_MIN, 'подписей нет — исходная');
  assert.equal(clampTitleWidth(contentTitleWidth([label(900, 119)], TITLE_WIDTH_MIN), 2000), TITLE_WIDTH_MAX, 'не шире максимума ручки');
});

test('названия с одинаковым видимым началом — обрезка посередине, остальные — многоточием справа', () => {
  const { middleCut, sameStartCuts } = antidrivers;
  assert.equal(middleCut('Отправка рублевого платежа', 30), 'Отправка рублевого платежа', 'влезает — как есть');
  assert.equal(middleCut('Отправка рублевого платежа', 13), 'Отправ…латежа');
  const cuts = sameStartCuts([
    { text: 'Отправка рублевого платежа', visible: 13 },
    { text: 'Отправка рублевого перевода', visible: 13 },
    { text: 'Заявка на кредит в мобильном', visible: 13 },
    { text: 'Валютный контроль', visible: 40 },
  ]);
  assert.deepEqual(cuts, ['Отправ…латежа', 'Отправ…ревода', null, null]);
  assert.notEqual(cuts[0], cuts[1], 'positive control: похожие названия различимы');
});
