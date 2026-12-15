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

/* Горячие ячейки карты по макету: красная — от HOT_LEVEL силы; зелёная горячей не бывает: белое число на ней не читается */
const plan = { channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4.6, max: 4.8 };
const reference = { plan: [plan], operations: { АБМ: { X: { product: 'П', kp: 'КП' }, Y: { product: 'П', kp: 'КП' } } } };
const on = (date, mark, operations) => rating({ appeal_date: date, mark, operations });
/* X — 5,00 все три дня (выше плана, сила 100 %); Y — 4,00 (ниже плана) */
const rows = ['2026-05-01', '2026-05-02', '2026-05-03'].flatMap((date) => [on(date, 5, ['X']), on(date, 4, ['Y'])]);

function context({ driver = null, focus = null } = {}) {
  const period = customPeriod('2026-05-01', '2026-05-03');
  const state = { channel: 'АБМ', filters: {}, focus, driver };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  return { rows, state, period, reference, select, label: createLabels(reference), slice: select().rows,
    previousSlice: select().previous, previousPeriod: select().previousPeriod, analyst: true, setState() {} };
}

const hot = (block, tone) => block.element.querySelectorAll(`.heatmap-cell--${tone}`)
  .filter((cell) => cell.classList.contains('antidriver-cell--hot')).map((cell) => cell.dataset.pickColumn);

test('горячие — только красные, по силе; выбранный день отдельно не подсвечивается', () => {
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, context());
  const all = ['2026-05-01', '2026-05-02', '2026-05-03'];
  assert.deepEqual(hot(block, 'good'), [], 'зелёные силы 100 % — с тёмным числом');
  assert.equal(block.element.querySelectorAll('.heatmap-cell--good').length, 3, 'positive control: зелёные ячейки есть');
  assert.deepEqual(hot(block, 'bad'), all, 'красная — по силе');
  renderAntidrivers(block, context({ driver: { cut: 'trigger', key: 'Y', from: '2026-05-02', to: '2026-05-02' } }));
  assert.deepEqual(hot(block, 'bad'), all, 'выбор ячейки не меняет вид остальных колонок');
  renderAntidrivers(block, context({ focus: '2026-05-03' }));
  assert.deepEqual(hot(block, 'bad'), ['2026-05-03'], 'выбранный на графике день — одна колонка, вид тот же');
});
