import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { buildHeatmap, HIGHLIGHT_PLAN, highlightHeatmap, quarterPlan } from '../site/js/core/antidrivers.js';
import { createLabels } from '../site/js/core/labels.js';
import { customPeriod } from '../site/js/core/period.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { createSelector } from '../site/js/state/selection.js';
installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderAntidrivers } = await import('../site/js/blocks/antidrivers.js');

/* План квартала тепловой карты: среднее месячных коридоров, взвешенное по оценкам строки в каждом месяце */

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} ≠ ${expected}`);
const corridor = (from, to, min, max) => ({ channel: 'АБМ', segment: null, period_from: from, period_to: to, min, max });
const MAY = corridor('2026-05-01', '2026-05-31', 4.0, 4.4);
const JUNE = corridor('2026-06-01', '2026-06-30', 4.8, 5.0);
const plans = [MAY, JUNE];
const planOfMonth = ({ from, to }) => plans.find((plan) => plan.period_from <= from && to <= plan.period_to) ?? null;
const month = (from, to, mentions) => ({ from, to, mentions });

test('quarterPlan: разные веса — коридор тянется к месяцу, где у строки больше оценок', () => {
  const plan = quarterPlan([month('2026-05-01', '2026-05-31', 1), month('2026-06-01', '2026-06-30', 3)], planOfMonth);
  close(plan.min, (4.0 * 1 + 4.8 * 3) / 4);
  close(plan.max, (4.4 * 1 + 5.0 * 3) / 4);
  assert.equal(plan.weighted, true);
  const flipped = quarterPlan([month('2026-05-01', '2026-05-31', 3), month('2026-06-01', '2026-06-30', 1)], planOfMonth);
  close(flipped.min, (4.0 * 3 + 4.8 * 1) / 4);
  assert.notEqual(flipped.min, plan.min, 'positive control: другие веса — другой коридор');
});

test('quarterPlan: месяц без коридора и месяц без оценок строки не участвуют; ни одного — плана нет', () => {
  const withGap = quarterPlan([
    month('2026-04-01', '2026-04-30', 10),
    month('2026-05-01', '2026-05-31', 2),
    month('2026-06-01', '2026-06-30', 0),
  ], planOfMonth);
  assert.equal(withGap.min, 4.0, 'апрель без коридора и июнь без оценок не размывают май');
  assert.equal(withGap.max, 4.4);
  assert.equal(quarterPlan([month('2026-04-01', '2026-04-30', 5)], planOfMonth), null, 'коридора нет ни в одном месяце');
  assert.equal(quarterPlan([month('2026-05-01', '2026-05-31', 0)], planOfMonth), null, 'оценок строки нет в месяцах с коридором');
  assert.equal(quarterPlan(undefined, planOfMonth), null, 'не квартал — месяцев нет');
});

const on = (date, mark, operations) => rating({ appeal_date: date, mark, operations });
const byOperations = (row) => row.operations;

test('buildHeatmap: у ячейки квартала — оценки строки по месяцам, неполный квартал — только месяцы периода', () => {
  const rows = [on('2026-05-12', 5, ['X']), on('2026-06-03', 4, ['X']), on('2026-06-04', 4, ['X', 'Y']), on('2026-07-02', 3, ['Y'])];
  const heatmap = buildHeatmap(rows, { from: '2026-05-10', to: '2026-07-20' }, 'quarter', byOperations, ['X', 'Y']);
  assert.deepEqual(heatmap.columns, [{ from: '2026-05-10', to: '2026-06-30' }, { from: '2026-07-01', to: '2026-07-20' }]);
  const [x, y] = heatmap.rows;
  assert.deepEqual(x.cells[0].months, [month('2026-05-10', '2026-05-31', 1), month('2026-06-01', '2026-06-30', 2)]);
  assert.deepEqual(y.cells[1].months, [month('2026-07-01', '2026-07-20', 1)]);
  const monthly = buildHeatmap(rows, { from: '2026-05-10', to: '2026-07-20' }, 'month', byOperations, ['X']);
  assert.equal(monthly.rows[0].cells[0].months, undefined, 'месяцы и дни — без своих месячных весов');
});

test('highlightHeatmap: план ячейки квартала заменяет коридор колонки, у колонок без него — как раньше', () => {
  const heatmap = {
    columns: [{ from: '2026-04-01', to: '2026-06-30' }],
    rows: [
      { key: 'A', cells: [{ voc: 4.7, mentions: 4, plan: { min: 4.6, max: 4.85, weighted: true } }] },
      { key: 'B', cells: [{ voc: 4.7, mentions: 4, plan: { min: 4.2, max: 4.6, weighted: true } }] },
      { key: 'C', cells: [{ voc: 4.7, mentions: 4, plan: null }] },
    ],
  };
  const [[a], [b], [c]] = highlightHeatmap(heatmap, HIGHLIGHT_PLAN, [null]);
  assert.equal(a.tone, 'neutral', 'одно VOC — в плане по своему коридору строки');
  assert.equal(b.tone, 'good', 'и выше плана по коридору другой строки');
  close(b.value, 0.1);
  assert.equal(c.value, null, 'ячейка без плана квартала не подсвечена');
  const [[column]] = highlightHeatmap({ ...heatmap, rows: [{ key: 'D', cells: [{ voc: 4.7, mentions: 4 }] }] }, HIGHLIGHT_PLAN, [{ min: 4.8, max: 4.9 }]);
  assert.equal(column.tone, 'bad', 'positive control: без плана ячейки — коридор колонки');
});

/* Карта на шаге «Кварталы»: подсказка и легенда называют, как получен план */
const reference = { plan: plans, operations: { АБМ: { X: { product: 'П', kp: 'КП' }, Y: { product: 'П', kp: 'КП' } } } };
function context(rows, { from = '2026-05-01', to = '2026-06-30', focus = null } = {}) {
  const period = customPeriod(from, to);
  const state = { channel: 'АБМ', filters: {}, focus };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  return { rows, state, period, reference, select, label: createLabels(reference), slice: select().rows,
    previousSlice: select().previous, previousPeriod: select().previousPeriod, analyst: true, step: 'quarter', setState() {} };
}

test('карта на кварталах: ячейка красится по плану квартала строки, подсказка и легенда говорят, как он посчитан', () => {
  /* X: 1 оценка в мае (коридор 4,0–4,4) и 3 в июне (4,8–5,0) → план 4,60–4,85; VOC 4,75 — в плане */
  const rows = [on('2026-05-05', 5, ['X']), on('2026-06-05', 5, ['X']), on('2026-06-06', 5, ['X']), on('2026-06-07', 4, ['X']),
    /* Y: 3 в мае, 1 в июне → план 4,20–4,55; VOC 4,75 — выше */
    on('2026-05-06', 5, ['Y']), on('2026-05-07', 5, ['Y']), on('2026-05-08', 4, ['Y']), on('2026-06-08', 5, ['Y'])];
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, context(rows));
  const cells = block.element.querySelectorAll('.heatmap-cell');
  const label = (key) => cells.find((cell) => cell.dataset.pickKey === key).getAttribute('aria-label');
  assert.match(label('X'), /в плане/);
  assert.match(label('X'), /в плане, план квартала 4,60–4,85: среднее месячных, взвешено по оценкам\./);
  assert.match(label('Y'), /выше плана/);
  assert.match(label('Y'), /план квартала 4,20–4,55/);
  const legend = block.element.querySelector('.heatmap-legend__hint').getAttribute('aria-description');
  assert.match(legend, /плана квартала — среднего месячных коридоров, взвешенного по оценкам строки/);
  assert.doesNotMatch(block.element.textContent, /нет планового коридора/);
});

test('buildHeatmap: код, повторённый в другом месяце, даёт вес один раз — сумма весов равна оценкам ячейки', () => {
  const rows = [rating({ voc_ccode: 'DUP', appeal_date: '2026-05-31', operations: ['X'] }),
    rating({ voc_ccode: 'DUP', appeal_date: '2026-06-01', operations: ['X'] }), on('2026-06-02', 5, ['X'])];
  const [x] = buildHeatmap(rows, { from: '2026-04-01', to: '2026-06-30' }, 'quarter', byOperations, ['X']).rows;
  assert.equal(x.cells[0].mentions, 2);
  assert.deepEqual(x.cells[0].months.map(({ mentions }) => mentions), [0, 1, 1], 'DUP — май, месяц первой встречи');
});

test('шаг «Кварталы» в пределах одного месяца — обычный коридор колонки, без «плана квартала»', () => {
  const rows = [on('2026-06-05', 5, ['X']), on('2026-06-06', 4, ['X'])];
  for (const options of [{ focus: '2026-06-05' }, { from: '2026-06-01', to: '2026-06-30' }]) {
    const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
    renderAntidrivers(block, context(rows, options));
    const cell = block.element.querySelectorAll('.heatmap-cell').find((node) => node.dataset.pickKey === 'X');
    assert.doesNotMatch(cell.getAttribute('aria-label'), /план квартала/i, JSON.stringify(options));
    const legend = block.element.querySelector('.heatmap-legend__hint').getAttribute('aria-description');
    assert.match(legend, /коридора плана 4,80–5,00/, 'легенда — с числом коридора месяца, как на шаге «Месяцы»');
  }
});

test('легенда квартала предупреждает о строках без плана; «Урон» — VOC квартала', () => {
  /* Z: все оценки в апреле — коридора нет, плана квартала нет; X — с планом */
  const rows = [on('2026-04-10', 5, ['Z']), on('2026-05-05', 5, ['X']), on('2026-06-05', 4, ['X'])];
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, context(rows, { from: '2026-04-01' }));
  const legend = () => block.element.querySelector('.heatmap-legend__hint').getAttribute('aria-description');
  assert.match(legend(), /плана квартала.*интервалы без плана не подсвечены/s);
  assert.match(block.element.querySelectorAll('.heatmap-cell').find((node) => node.dataset.pickKey === 'Z').getAttribute('aria-label'), /плана нет/);
  const highlight = (name) => [...block.element.querySelectorAll('.segmented').find((group) => group.getAttribute('aria-label') === 'Подсветка тепловой карты').children]
    .find((tab) => tab.dataset.label === name).dispatch('click');
  highlight('Урон');
  assert.match(legend(), /Сколько VOC квартала теряет/);
  assert.doesNotMatch(block.element.querySelectorAll('.heatmap-cell').map((node) => node.getAttribute('aria-label')).join(' '), /план квартала/i, 'строки плана нет вне «Плана»');
  highlight('План');
});
