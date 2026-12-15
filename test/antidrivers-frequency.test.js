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
const { columnLabels, renderAntidrivers } = await import('../site/js/blocks/antidrivers.js');

const reference = { operations: { АБМ: Object.fromEntries(Array.from({ length: 25 }, (_, i) =>
  [`Триггер ${i}`, { product: `Продукт ${i}`, kp: `КП ${i}` }])) } };

/* Режимы цвета «Урон» и «Влияние» — только в разделе «Для аналитика»: по умолчанию тесты карты идут в нём */
function context(rows, { channel = 'АБМ', filters = {}, focus = null, from = '2026-05-01', to = '2026-05-02', analyst = true, step } = {}) {
  const period = customPeriod(from, to);
  const state = { channel, filters, focus };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  return { rows, state, period, reference, select, label: createLabels(reference), slice: select().rows,
    previousSlice: select().previous, previousPeriod: select().previousPeriod, analyst, setState() {}, ...(step ? { step } : {}) };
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
  selectTab(block, 'Ключевые срезы: разрез', 'Триггеры');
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
    selectTab(block, 'Ключевые срезы: разрез', cut);
    assert.equal(names(block).length, 10);
    more(block).dispatch('click');
    assert.equal(names(block).length, 20);
  }
  selectTab(block, 'Ключевые срезы: разрез', 'Триггеры');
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
  selectTab(block, 'Ключевые срезы: разрез', 'Продукты');
  more(block).dispatch('click');
  assert.equal(names(block).length, 20);
  renderAntidrivers(block, ctx);
  assert.equal(names(block).length, 20);
});

test('J-13 шаг группы перестраивает колонки, раскрытые строки и подсветка остаются', () => {
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  const at = (step) => {
    renderAntidrivers(block, context(rows, { to: '2026-06-03', step }));
    return block.element.querySelectorAll('.heatmap__date').length;
  };
  assert.equal(at('day'), 34);
  selectTab(block, 'Ключевые срезы: разрез', 'Триггеры');
  more(block).dispatch('click');
  selectTab(block, 'Подсветка тепловой карты', 'Урон');
  assert.equal(at('week'), 6);
  assert.equal(names(block).length, 20);
  assert.equal(at('month'), 2);
  assert.equal(names(block).length, 20);
  assert.equal(at('day'), 34);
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

test('месяцы карты: через границу года — с годом, выбранный день — датой', () => {
  const month = (from, to) => ({ from, to });
  const year = [month('2025-12-01', '2025-12-31'), month('2026-01-01', '2026-01-31')];
  assert.deepEqual(columnLabels(year, 'month'), ['дек 25', 'янв 26']);
  const long = [month('2025-05-01', '2025-05-31'), month('2026-05-01', '2026-05-31')];
  assert.notEqual(...columnLabels(long, 'month'), 'одинаковые месяцы разных лет различимы');
  assert.deepEqual(columnLabels(year.slice(1), 'month'), ['янв']);
  assert.deepEqual(columnLabels([month('2026-05-12', '2026-05-12')], 'month'), ['12.05.26']);
});

test('шаг — общий шаг группы: своего переключателя у карты нет, «Кварталы» — кварталами даже при двух колонках', () => {
  const dates = (block) => block.element.querySelectorAll('.heatmap__date').map((node) => node.textContent);
  const { block } = render(context(rows, { to: '2026-08-10', step: 'quarter' }));
  assert.equal(block.element.querySelectorAll('.segmented').find((node) => /Гранулярность/.test(node.getAttribute('aria-label'))), undefined, 'своего переключателя шага нет');
  assert.deepEqual(dates(block), ['II кв. 26', 'III кв. 26'], 'кварталы не заменяются месяцами');
  renderAntidrivers(block, context(rows, { to: '2026-08-10', step: 'month' }));
  assert.equal(dates(block).length, 4, 'positive control: месяцы того же периода — четыре колонки');
  assert.deepEqual(dates(block), ['май', 'июн', 'июл', 'авг'], 'месяцы — буквами, год один и не повторяется');
  assert.deepEqual(block.element.querySelectorAll('.heatmap__freq-date').map((node) => node.textContent), dates(block), 'те же подписи у частотности');
  renderAntidrivers(block, context(rows, { to: '2026-08-10', step: 'week' }));
  assert.match(dates(block)[0], /^\d\d\.\d\d\.26$/, 'недели — по-прежнему датой начала');
  renderAntidrivers(block, context(rows, { to: '2026-06-03' }));
  assert.equal(dates(block).length, 34, 'без группы — автоматический шаг по длине периода');
});

test('J-202 смена режима цвета и разреза сохраняет горизонтальную прокрутку карты', () => {
  const { block } = render();
  const scroll = () => block.element.querySelector('.heatmap-scroll');
  scroll().scrollLeft = 120;
  for (const mode of ['Урон', 'Влияние', 'План']) {
    selectTab(block, 'Подсветка тепловой карты', mode);
    assert.equal(scroll().scrollLeft, 120, `режим ${mode}`);
  }
  selectTab(block, 'Ключевые срезы: разрез', 'Продукты');
  assert.equal(scroll().scrollLeft, 120, 'разрез');
  selectTab(block, 'Ключевые срезы: разрез', 'Триггеры');
  assert.equal(scroll().scrollLeft, 120);
});

test('главная: цвет карты только «План», переключателя «Цвет:» нет; «Урон» и «Влияние» — в разделе «Для аналитика»', () => {
  const group = (block) => block.element.querySelectorAll('.segmented').find((node) => node.getAttribute('aria-label') === 'Подсветка тепловой карты');
  const cellLabels = (block) => block.element.querySelectorAll('.heatmap-cell').map((node) => node.getAttribute('aria-label')).join(' | ');
  const { block } = render(context(rows, { analyst: false }));
  assert.equal(group(block), undefined, 'на главной переключателя цвета нет');
  assert.equal(block.element.querySelector('.segmented-field'), null, 'и подписи «Цвет:»');
  assert.ok(block.element.querySelector('.heatmap-legend'), 'легенда «Плана» остаётся');
  assert.deepEqual(block.element.querySelectorAll('.segmented').map((node) => node.getAttribute('aria-label')), ['Ключевые срезы: разрез', 'Ключевые срезы: порядок строк'], 'на главной — разрезы и порядок строк; шаг — общий в строке периода группы');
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

test('частотность — справа в тех же строках: после зазора те же интервалы, оценки с упоминанием ячейки карты', () => {
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  const spread = rows.map((row, index) => ({ ...row, appeal_date: index % 3 ? '2026-05-01' : '2026-05-02' }));
  renderAntidrivers(block, context(spread, { to: '2026-05-02' }));
  selectTab(block, 'Ключевые срезы: разрез', 'Триггеры');
  const dates = block.element.querySelectorAll('.heatmap__date').length;
  assert.equal(block.element.querySelectorAll('.heatmap__freq-date').length, dates, 'те же интервалы');
  assert.equal(block.element.querySelector('.heatmap__freq-group').textContent, 'Упоминаний');
  assert.equal(block.element.querySelectorAll('.heatmap__freq-body').length, 0, 'второй таблицы под картой нет');
  const firstRow = block.element.querySelector('.heatmap__row-pick').parentElement.parentElement;
  const kinds = [...firstRow.children].map((cell) => cell.getAttribute('class') ?? 'voc');
  assert.equal(kinds.indexOf('heatmap__freq-gap'), dates + 1, 'сначала VOC, потом зазор, потом частотность');
  const freq = [...firstRow.children].filter((cell) => cell.getAttribute('class') === 'heatmap__freq').map((cell) => cell.textContent);
  const vocCells = block.element.querySelectorAll('.heatmap-cell').filter((cell) => cell.dataset.pickKey === 'Триггер 0');
  const expected = vocCells.map((cell) => (cell.getAttribute('aria-label').match(/(\d[\d\s\u00a0]*) оцен/)?.[1] ?? '').replace(/\s/g, ''));
  assert.deepEqual(freq.map((text) => text.replace(/\s/g, '')), expected, 'числа — оценки с упоминанием той же ячейки');
  assert.equal(freq.reduce((sum, text) => sum + Number(text.replace(/\s/g, '') || 0), 0), 26, 'сумма — частотность строки');
  assert.equal(block.element.querySelectorAll('.heatmap__row-label').length, names(block).length, 'названия — один раз');
});
