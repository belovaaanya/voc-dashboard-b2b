/** J-181 / J-182: табы масштаба «Динамики VOC» — собранный блок, а не текст модуля. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { createLabels } from '../site/js/core/labels.js';
import { customPeriod } from '../site/js/core/period.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { createSelector } from '../site/js/state/selection.js';

installFakeDocument();
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
globalThis.requestAnimationFrame ??= () => 0;
globalThis.cancelAnimationFrame ??= () => {};
const { createBlock } = await import('../site/js/shell/block.js');
const { renderDynamics, axisLabel } = await import('../site/js/blocks/dynamics.js');

const reference = { operations: { АБМ: { A: { kp: 'D1' } } } };
const rows = Array.from({ length: 60 }, (_, day) => rating({ appeal_date: `2026-${day < 31 ? '04' : '05'}-${String((day % 31) + 1).padStart(2, '0')}`, operations: ['A'] }));

function context(from, to) {
  const period = customPeriod(from, to);
  const state = { channel: 'АБМ', filters: {} };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  return { rows, state, period, reference, select, label: createLabels(reference), slice: select().rows,
    previousSlice: select().previous, previousPeriod: select().previousPeriod, setState() {}, plans: null };
}
const tabs = (block) => block.element.querySelectorAll('.segmented').find((group) => ['Масштаб графика', 'Шаг графика и ключевых срезов'].includes(group.getAttribute('aria-label')));
const pressed = (block) => [...tabs(block).children].find((tab) => ['aria-checked', 'aria-pressed', 'aria-selected'].some((name) => tab.getAttribute(name) === 'true'))?.dataset.label;
const select = (block, name) => [...tabs(block).children].find((tab) => tab.dataset.label === name).dispatch('click');

test('DYN-7 табы масштаба: все подписи макета, выбранный отмечен', () => {
  const block = createBlock({ id: 'dynamics', title: 'Динамика VOC' });
  renderDynamics(block, { ...context('2026-04-01', '2026-05-30'), analyst: true });
  assert.deepEqual([...tabs(block).children].map((tab) => tab.dataset.label), ['Дни', 'Недели', 'Месяцы', 'Кварталы'], 'в разделе аналитика — все');
  assert.ok(pressed(block));
  renderDynamics(block, context('2026-04-01', '2026-05-30'));
  assert.deepEqual([...tabs(block).children].map((tab) => tab.dataset.label), ['Дни', 'Недели', 'Месяцы'], 'на главной «Кварталов» нет');
});

test('J-181 ручной масштаб графика помнится вместе с периодом и уступает автоматическому на новом', () => {
  const block = createBlock({ id: 'dynamics', title: 'Динамика VOC' });
  renderDynamics(block, context('2026-04-01', '2026-05-30'));
  const automatic = pressed(block);
  const manual = automatic === 'Месяцы' ? 'Недели' : 'Месяцы';
  select(block, manual);
  assert.equal(pressed(block), manual);
  renderDynamics(block, context('2026-04-01', '2026-05-30'));
  assert.equal(pressed(block), manual, 'тот же период — ручной масштаб');
  renderDynamics(block, context('2026-04-01', '2026-05-29'));
  assert.equal(pressed(block), automatic, 'новый период — снова автоматический');
});

test('J-?: шаг графика и антидрайверов — переключатель в шапке «Динамики VOC», график берёт context.step', () => {
  const chosen = [];
  const group = { ...context('2026-04-01', '2026-05-30'), step: 'week', setStep: (step) => chosen.push(step) };
  const block = createBlock({ id: 'dynamics', title: 'Динамика VOC' });
  renderDynamics(block, group);
  assert.equal(tabs(block).getAttribute('aria-label'), 'Шаг графика и ключевых срезов', 'подпись называет, чем управляет шаг');
  assert.equal(pressed(block), 'Недели', 'выбран шаг карточки');
  select(block, 'Месяцы');
  assert.deepEqual(chosen, ['month'], 'выбор пишет шаг карточки');
  /* Автоматический шаг группы: график принимает любой шаг страницы — замены и подписи о ней у него нет */
  const auto = createBlock({ id: 'dynamics', title: 'Динамика VOC' });
  const autoExpanded = { ...auto, isExpanded: () => true, setExpanded() {} };
  renderDynamics(autoExpanded, { ...group, step: 'day', stepIsAuto: true, analyst: true });
  assert.equal(pressed(auto), 'Дни', 'развёрнутый переключатель показывает шаг графика');
  assert.doesNotMatch(auto.element.textContent ?? '', /слишком мелкие|слишком крупные/, 'подписи замены шага у графика нет');
});

test('подпись оси X без года (ПД-252): у недели и квартала — «с дд.мм», у дня — просто дата; шаг «Месяцы» — месяц буквами', () => {
  assert.equal(axisLabel({ from: '2026-10-01', to: '2026-10-31' }, false, 'month'), 'окт');
  assert.equal(axisLabel({ from: '2026-10-05', to: '2026-10-05' }, false, 'month'), '05.10', 'период в один день — датой');
  assert.equal(axisLabel({ from: '2026-09-28', to: '2026-10-04' }), 'с 28.09');
  assert.equal(axisLabel({ from: '2026-10-01', to: '2026-10-31' }), 'с 01.10');
  assert.equal(axisLabel({ from: '2026-10-05', to: '2026-10-05' }), '05.10');
});

test('подпись оси X с годом, если шаги лежат в разных годах: «с 01.01.25» и «с 01.01.26» не совпадают', async () => {
  const { spansYears } = await import('../site/js/core/timeseries.js');
  const months = [{ from: '2025-12-01', to: '2025-12-31' }, { from: '2026-01-01', to: '2026-01-31' }];
  assert.equal(spansYears(months), true);
  assert.equal(spansYears(months.slice(1)), false);
  assert.equal(axisLabel(months[0], true), 'с 01.12.25');
  assert.deepEqual(months.map((bucket) => axisLabel(bucket, true, 'month')), ['дек 25', 'янв 26']);
  assert.equal(axisLabel({ from: '2026-01-05', to: '2026-01-05' }, true), '05.01.26');
});
