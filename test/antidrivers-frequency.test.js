import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { createLabels } from '../site/js/core/labels.js';
import { customPeriod } from '../site/js/core/period.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { createSelector } from '../site/js/state/selection.js';
installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderAntidrivers } = await import('../site/js/blocks/antidrivers.js');

const reference = { operations: { АБМ: Object.fromEntries(Array.from({ length: 25 }, (_, i) =>
  [`Триггер ${i}`, { product: `Продукт ${i}`, kp: `КП ${i}` }])) } };

/* Режимы цвета «Урон» и «Влияние» — только в разделе «Для аналитика»: по умолчанию тесты карты идут в нём */
function context(rows, { channel = 'АБМ', filters = {}, focus = null, from = '2026-05-01', to = '2026-05-02', analyst = true } = {}) {
  const period = customPeriod(from, to);
  const state = { channel, filters, focus };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  return { rows, state, period, reference, select, label: createLabels(reference), slice: select().rows,
    previousSlice: select().previous, previousPeriod: select().previousPeriod, analyst, setState() {} };
}
const rows = Array.from({ length: 25 }, (_, i) => Array.from({ length: 26 - i }, () => rating({
  mark: i === 24 ? 1 : 5, appeal_date: '2026-05-01', operations: [`Триггер ${i}`], category: `Категория ${i}`,
}))).flat();
const names = block => block.element.querySelectorAll('.heatmap__row-label').map(node => node.children[0].textContent);
const more = block => block.element.querySelector('.heatmap-more');
const selectTab = (block, label, name) => [...block.element.querySelectorAll('.segmented')
  .find(group => group.getAttribute('aria-label') === label).children].find(tab => tab.dataset.label === name).dispatch('click');
function render(ctx = context(rows)) {
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, ctx);
  selectTab(block, 'Разрез антидрайверов', 'Триггеры');
  return { block, ctx };
}

test('J-11 shows ten frequent elements without a previous period, independently of their marks', () => {
  const { block, ctx } = render();
  assert.equal(ctx.previousSlice.length, 0);
  assert.deepEqual(names(block), Array.from({ length: 10 }, (_, i) => `Триггер ${i}`));
  assert.ok(more(block));
  assert.match(block.element.querySelector('.heatmap-pagination__status').textContent, /10 из 25/);
  assert.doesNotMatch(block.element.textContent, /Нет данных предыдущего периода|Изменений нет/);
});

test('J-11 show more adds ten rows, retains ordering, restores focus and disappears after the last batch', () => {
  const { block } = render();
  more(block).dispatch('click');
  assert.equal(names(block).length, 20);
  assert.deepEqual(names(block), Array.from({ length: 20 }, (_, i) => `Триггер ${i}`));
  assert.equal(document.activeElement, more(block));
  more(block).dispatch('click');
  assert.equal(names(block).length, 25);
  assert.equal(more(block), null);
  assert.equal(document.activeElement, block.element.querySelector('.heatmap-pagination__status'));
});

test('J-11 highlighting keeps expanded rows; changing period, filter, cut or focused day resets the batch', () => {
  const { block, ctx } = render();
  more(block).dispatch('click');
  selectTab(block, 'Подсветка тепловой карты', 'Урон');
  assert.equal(names(block).length, 20);
  for (const cut of ['Продукты']) {
    selectTab(block, 'Разрез антидрайверов', cut);
    assert.equal(names(block).length, 10);
    more(block).dispatch('click');
    assert.equal(names(block).length, 20);
  }
  selectTab(block, 'Разрез антидрайверов', 'Триггеры');
  more(block).dispatch('click');
  for (const options of [{ from: '2026-05-01', to: '2026-05-03' }, { filters: { segment: ['ММБ'] } }, { focus: '2026-05-01' }]) {
    renderAntidrivers(block, context(rows, options));
    assert.equal(names(block).length, 10);
    more(block).dispatch('click');
  }
  renderAntidrivers(block, ctx);
  assert.equal(names(block).length, 10);
});

test('J-11 fewer than ten elements have no more button; excluded causes never occupy a slot', () => {
  const small = [rating({ operations: ['Не дозвонились', 'A', 'A', 'B'] }), rating({ operations: ['A'] })];
  const { block } = render(context(small));
  assert.deepEqual(names(block), ['A', 'B']);
  assert.equal(more(block), null);
  const allIgnored = render(context([rating({ operations: ['Не дозвонились'] })])).block;
  assert.deepEqual(names(allIgnored), []);
  assert.equal(more(allIgnored), null);
});

test('J-11 pagination resets after an empty channel and a new source, with row membership recalculated', () => {
  const { block, ctx } = render();
  more(block).dispatch('click');
  renderAntidrivers(block, context(rows, { channel: 'НИБ' }));
  assert.equal(more(block), null);
  renderAntidrivers(block, ctx);
  assert.equal(names(block).length, 10);
  more(block).dispatch('click');
  renderAntidrivers(block, context([...rows]));
  assert.equal(names(block).length, 10);
  const narrowed = rows.map(row => ({ ...row, segment: row.operations[0] === 'Триггер 24' ? 'КИБ' : 'ММБ' }));
  renderAntidrivers(block, context(narrowed, { filters: { segment: ['КИБ'] } }));
  assert.deepEqual(names(block), ['Триггер 24']);
  assert.equal(more(block), null);
});

test('J-11 changing block period while a focused day overrides it still resets pagination', () => {
  const { block } = render(context(rows, { focus: '2026-05-01' }));
  more(block).dispatch('click');
  assert.equal(names(block).length, 20);
  renderAntidrivers(block, context(rows, { focus: '2026-05-01', to: '2026-05-03' }));
  assert.equal(names(block).length, 10);
});

test('J-11 selecting a cut under focus keeps expansion on unrelated rerenders', () => {
  const ctx = context(rows, { focus: '2026-05-01' });
  const { block } = render(ctx);
  selectTab(block, 'Разрез антидрайверов', 'Продукты');
  more(block).dispatch('click');
  assert.equal(names(block).length, 20);
  renderAntidrivers(block, ctx);
  assert.equal(names(block).length, 20);
});

test('J-13 days, calendar weeks and months regroup columns while keeping expanded rows and highlight', () => {
  const {block}=render(context(rows,{to:'2026-06-03'}));
  more(block).dispatch('click');
  selectTab(block,'Подсветка тепловой карты','Урон');
  const columns=()=>block.element.querySelectorAll('.heatmap__date').length;
  assert.equal(columns(),34);
  selectTab(block,'Гранулярность антидрайверов','Недели');
  assert.equal(columns(),6);
  assert.equal(names(block).length,20);
  selectTab(block,'Гранулярность антидрайверов','Месяцы');
  assert.equal(columns(),2);
  assert.equal(names(block).length,20);
  selectTab(block,'Гранулярность антидрайверов','Дни');
  assert.equal(columns(),34);
});


test('J-13 renderer keeps the same visible colours when more rows are added', () => {
  const coloured=rows.map(row=>({...row,mark:4}));
  const {block}=render(context(coloured));
  selectTab(block,'Подсветка тепловой карты','Урон');
  const appearance=()=>[...block.element.querySelector('.heatmap').children[1].children].slice(0,10)
    .map(row=>row.querySelectorAll('.heatmap-cell').map(cell=>[cell.getAttribute('class'),cell.style.getPropertyValue('--heat-strength')]));
  const before=appearance();
  more(block).dispatch('click');
  assert.deepEqual(appearance(),before);
  assert.equal(names(block).length,20);
});

test('J-19 collapse returns to ten rows after partial or complete expansion and preserves horizontal position', () => {
 const {block}=render();
 const hide=()=>block.element.querySelector('.heatmap-collapse');
 assert.equal(hide(),null);
 more(block).dispatch('click');
 assert.ok(hide());
 block.element.querySelector('.heatmap-scroll').scrollLeft=73;
 hide().dispatch('click',{detail:0});
 assert.equal(names(block).length,10);
 assert.equal(hide(),null);
 assert.equal(block.element.querySelector('.heatmap-scroll').scrollLeft,73);
 assert.equal(document.activeElement,more(block));
 more(block).dispatch('click');more(block).dispatch('click');
 assert.equal(more(block),null);assert.ok(hide());
 hide().dispatch('click');assert.equal(names(block).length,10);assert.ok(more(block));
});

test('J-19 technical scale paragraphs are absent in both highlighted modes',()=>{
 const {block}=render();
 for(const mode of ['Урон','План']) {
  selectTab(block,'Подсветка тепловой карты',mode);
  assert.doesNotMatch(block.element.textContent,/Заливка от Q75|Интенсивность по распределению|Менее 4 значений/);
 }
});

test('J-181 ручной масштаб помнится для своего периода: выбранный день его не сбрасывает, новый период снова автоматический', () => {
  const columns = (block) => block.element.querySelectorAll('.heatmap__date').length;
  const pressed = (block) => [...block.element.querySelectorAll('.segmented')
    .find((group) => group.getAttribute('aria-label') === 'Гранулярность антидрайверов').children].find((tab) => tab.getAttribute('aria-checked') === 'true' || tab.getAttribute('aria-pressed') === 'true' || tab.getAttribute('aria-selected') === 'true')?.dataset.label;
  const { block } = render(context(rows, { to: '2026-06-03' }));
  selectTab(block, 'Гранулярность антидрайверов', 'Недели');
  assert.equal(columns(block), 6);
  renderAntidrivers(block, context(rows, { to: '2026-06-03', focus: '2026-05-01' }));
  assert.equal(pressed(block), 'Недели', 'выбранный день периода блока не меняет');
  renderAntidrivers(block, context(rows, { to: '2026-06-03' }));
  assert.equal(columns(block), 6, 'positive control: тот же период — ручной масштаб');
  renderAntidrivers(block, context(rows, { to: '2026-06-10' }));
  assert.equal(pressed(block), 'Дни');
  assert.equal(columns(block), 41, 'новый период — автоматический масштаб по его длине');
});

test('J-202 смена режима цвета и разреза сохраняет горизонтальную прокрутку карты', () => {
  const { block } = render();
  const scroll = () => block.element.querySelector('.heatmap-scroll');
  scroll().scrollLeft = 120;
  for (const mode of ['Урон', 'Влияние', 'План']) {
    selectTab(block, 'Подсветка тепловой карты', mode);
    assert.equal(scroll().scrollLeft, 120, `режим ${mode}`);
  }
  selectTab(block, 'Разрез антидрайверов', 'Продукты');
  assert.equal(scroll().scrollLeft, 120, 'разрез');
  selectTab(block, 'Разрез антидрайверов', 'Триггеры');
  assert.equal(scroll().scrollLeft, 120);
});

test('главная: цвет карты только «План», переключателя «Цвет:» нет; «Урон» и «Влияние» — в разделе «Для аналитика»', () => {
  const group = (block) => block.element.querySelectorAll('.segmented').find((node) => node.getAttribute('aria-label') === 'Подсветка тепловой карты');
  const cellLabels = (block) => block.element.querySelectorAll('.heatmap-cell').map((node) => node.getAttribute('aria-label')).join(' | ');
  const { block } = render(context(rows, { analyst: false }));
  assert.equal(group(block), undefined, 'на главной переключателя цвета нет');
  assert.equal(block.element.querySelector('.segmented-field'), null, 'и подписи «Цвет:»');
  assert.ok(block.element.querySelector('.heatmap-legend'), 'легенда «Плана» остаётся');
  assert.deepEqual(block.element.querySelectorAll('.segmented').map((node) => node.getAttribute('aria-label')), ['Гранулярность антидрайверов', 'Разрез антидрайверов'], 'гранулярность и разрезы — на главной');
  assert.match(cellLabels(block), /плана нет/, 'ячейки — по «Плану»');

  /* Выбор аналитика не протекает на главную и помнится до возврата в раздел */
  renderAntidrivers(block, context(rows, { analyst: true }));
  assert.deepEqual([...group(block).children].map((tab) => tab.dataset.label), ['План', 'Урон', 'Влияние'], 'positive control: в разделе аналитика режимы есть');
  selectTab(block, 'Подсветка тепловой карты', 'Урон');
  assert.match(cellLabels(block), /урон/);
  renderAntidrivers(block, context(rows, { analyst: false }));
  assert.doesNotMatch(cellLabels(block), /урон/, 'на главной «Урон» не применяется');
  assert.match(cellLabels(block), /плана нет/);
  assert.match(block.element.querySelector('.heatmap-legend').textContent, /нет планового коридора/, 'легенда — «Плана»');
  renderAntidrivers(block, context(rows, { analyst: true }));
  assert.equal([...group(block).children].find((tab) => tab.getAttribute('aria-selected') === 'true').dataset.label, 'Урон', 'выбор аналитика помнится');
  selectTab(block, 'Подсветка тепловой карты', 'План');
});

test('аудит 13.11: интервал без оценок — общий прочерк emptyValue, прокрутка — общий hScroll', () => {
  const { block } = render();
  const empty = block.element.querySelectorAll('.heatmap-cell--empty');
  assert.ok(empty.length > 0, 'positive control: 02.05 без оценок');
  assert.ok(empty.every((cell) => cell.querySelector('.value-empty')?.textContent === '—'), 'прочерк — emptyValue');
  const filled = block.element.querySelectorAll('.heatmap-cell').filter((cell) => !cell.classList.contains('heatmap-cell--empty'));
  assert.ok(filled.length > 0 && filled.every((cell) => cell.querySelector('.value-empty') === null), 'у плиток с VOC прочерка нет');
  const scroll = block.element.querySelector('.heatmap-scroll');
  assert.ok(scroll.classList.contains('h-scroll') && scroll.classList.contains('scroll-area'));
});

test('колонка «Упоминаний»: числа — те же, что у порядка «По частотности», доля — от всех оценок среза', () => {
  const { block } = render();
  const freq = block.element.querySelectorAll('.heatmap__freq');
  const head = freq.filter((node) => node.tag === 'th');
  assert.equal(head.length, 1);
  assert.equal(head[0].textContent, 'Упоминаний');
  const cells = freq.filter((node) => node.tag === 'td').map((node) => node.textContent);
  assert.equal(cells.length, 10, 'у каждой показанной строки');
  /* 25 триггеров по 26 − i оценок: всего 350, первый — 26 */
  assert.equal(cells[0], '26 · 7,4 %');
  assert.equal(cells[1], '25 · 7,1 %');
  const counts = cells.map((text) => Number(text.split(' · ')[0]));
  assert.deepEqual(counts, [...counts].sort((a, b) => b - a), 'по убыванию — как порядок строк');
  assert.equal(names(block)[0], 'Триггер 0', 'positive control: строка с 26 оценками — первая');
});
