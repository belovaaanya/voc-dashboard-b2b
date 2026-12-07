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
const tabs = (block) => block.element.querySelectorAll('.segmented').find((group) => ['Масштаб графика', 'Шаг графика и антидрайверов'].includes(group.getAttribute('aria-label')));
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
  assert.equal(tabs(block).getAttribute('aria-label'), 'Шаг графика и антидрайверов', 'подпись называет, чем управляет шаг');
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

test('подпись оси X: у недели, месяца и квартала — «с дд.мм.гг», у дня — просто дата', () => {
  assert.equal(axisLabel({ from: '2026-09-28', to: '2026-10-04' }), 'с 28.09.26');
  assert.equal(axisLabel({ from: '2026-10-01', to: '2026-10-31' }), 'с 01.10.26');
  assert.equal(axisLabel({ from: '2026-10-05', to: '2026-10-05' }), '05.10.26');
});

test('подписи «с дд.мм.гг» на оси X не слипаются на 1280 и 1600', async () => {
  const { xLabelIndices } = await import('../site/js/core/chart-geometry.js');
  const LABEL = 58;
  for (const width of [1100, 1280, 1600]) {
    for (const length of [13, 26, 52, 92]) {
      const indices = xLabelIndices(width, length, LABEL);
      const spacing = width / (length - 1);
      const boxes = indices.map((index) => {
        const x = index * spacing;
        const left = index === 0 ? x : index === length - 1 ? x - LABEL : x - LABEL / 2;
        return [left, left + LABEL];
      });
      assert.equal(boxes.slice(1).some(([left], at) => left < boxes[at][1]), false, `${width}×${length}`);
    }
  }
});
