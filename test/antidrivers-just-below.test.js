import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { createLabels } from '../site/js/core/labels.js';
import { customPeriod } from '../site/js/core/period.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { createSelector } from '../site/js/state/selection.js';
installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderAntidrivers } = await import('../site/js/blocks/antidrivers.js');

/*
  «Чуть ниже плана» — красная слабее отсечки L: мягкий градиент тона, а не одна рамка. План 4,60–4,80, anchor 0,60:
  отклонения 0,1…0,5 дают Q75 = 0,4 и L = min(0,4; 0,3) = 0,3 — 4,50 и 4,40 под отсечкой, 4,30 и ниже залиты
*/
const plan = { channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4.6, max: 4.8 };
const VOC_BY_TRIGGER = { A: 4.5, B: 4.4, C: 4.3, D: 4.2, E: 4.1, F: 5 };
const operations = Object.fromEntries(Object.keys(VOC_BY_TRIGGER).map((key) => [key, { product: 'П', kp: 'КП' }]));
const reference = { plan: [plan], operations: { АБМ: operations } };
/* Десять оценок 4 и 5 дают VOC с шагом 0,1 */
const rows = Object.entries(VOC_BY_TRIGGER).flatMap(([key, voc]) => Array.from({ length: 10 }, (_, i) =>
  rating({ appeal_date: '2026-05-01', mark: i < Math.round((voc - 4) * 10) ? 5 : 4, operations: [key] })));

function context() {
  const period = customPeriod('2026-05-01', '2026-05-01');
  const state = { channel: 'АБМ', filters: {}, focus: null, driver: null };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  return { rows, state, period, reference, select, label: createLabels(reference), slice: select().rows,
    previousSlice: select().previous, previousPeriod: select().previousPeriod, analyst: true, setState() {} };
}

const selectTab = (block, label, name) => [...block.element.querySelectorAll('.segmented')
  .find((group) => group.getAttribute('aria-label') === label).children].find((tab) => tab.dataset.label === name).dispatch('click');
const cellOf = (block, key) => block.element.querySelectorAll('.heatmap-cell').find((cell) => cell.dataset.pickKey === key);
const justBelow = (block) => Object.keys(VOC_BY_TRIGGER).filter((key) => cellOf(block, key).classList.contains('antidriver-cell--just-below'));

test('«План»: красная под отсечкой — мягкий градиент; залитые, зелёная и режим «Урон» его не получают', () => {
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, context());
  selectTab(block, 'Ключевые срезы: разрез', 'Триггеры');
  assert.ok(cellOf(block, 'A').classList.contains('heatmap-cell--muted'), 'positive control: 4,50 ниже отсечки');
  assert.ok(!cellOf(block, 'C').classList.contains('heatmap-cell--muted'), 'positive control: 4,30 залита');
  assert.deepEqual(justBelow(block), ['A', 'B']);
  assert.equal(cellOf(block, 'A').style.getPropertyValue('--heat-strength'), '0%', 'самый широкий эллипс — шире слабой залитой');
  for (const mode of ['Урон', 'Влияние']) {
    selectTab(block, 'Подсветка тепловой карты', mode);
    assert.deepEqual(justBelow(block), [], `в «${mode}» слабые значения — шум: только рамка`);
  }
  selectTab(block, 'Подсветка тепловой карты', 'План');
  assert.deepEqual(justBelow(block), ['A', 'B']);
});

const CSS = readFileSync(new URL('../site/css/blocks/antidrivers.css', import.meta.url), 'utf8');
const rule = (selector) => CSS.match(new RegExp(`${selector.replace(/[.[\]()'-]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

test('«Чуть ниже плана» тише самой слабой залитой: в тёмной — край тона приглушён, в светлой — ядро бледнее', () => {
  const tokens = readFileSync(new URL('../site/css/tokens.css', import.meta.url), 'utf8');
  const percent = (name) => Number(tokens.match(new RegExp(`${name}:\\s*(\\d+)%`))?.[1]);
  assert.match(rule('.antidriver-heatmap .heatmap-cell--bad.antidriver-cell--just-below'), /--pill-edge:\s*var\(--heatmap-just-below-edge\)[^]*background:\s*var\(--tone-pill\)/);
  assert.match(rule(":root[data-theme='light'] .antidriver-heatmap .heatmap-cell--bad.antidriver-cell--just-below"), /var\(--heatmap-bad-core\) var\(--heatmap-just-below-share\)/);
  assert.ok(percent('--heatmap-just-below-edge') > 0 && percent('--heatmap-just-below-edge') < 100, 'тёмная: край тише полного тона слабой красной');
  assert.ok(percent('--heatmap-just-below-share') > 0 && percent('--heatmap-just-below-share') < percent('--heatmap-bad-share-min'), 'светлая: ядро бледнее самой слабой залитой');
});
