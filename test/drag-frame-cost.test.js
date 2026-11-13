/* Кадр drag таймлайна без лишних замеров layout и проходов по истории — docs/blocks-dynamics.md */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';

installFakeDocument();
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
const { showChartTooltip } = await import('../site/js/components/chart-tooltip.js');
const { observeStage } = await import('../site/js/components/stage-observer.js');
const { earliestDate, latestDate } = await import('../site/js/core/dates.js');

function measuredTip(width) {
  let reads = 0;
  const stage = { getBoundingClientRect: () => ({ left: 100, right: 400, width: 300 }) };
  const classes = new Set(['chart-tooltip']);
  const tip = {
    className: 'chart-tooltip', hidden: true, parentElement: stage, properties: {},
    style: { setProperty(name, value) { tip.properties[name] = value; } },
    classList: { contains: (name) => classes.has(name), remove: (name) => classes.delete(name), toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
    replaceChildren() {},
    getBoundingClientRect() {
      reads += 1;
      return { right: 100 + Number.parseFloat(tip.properties['--tooltip-x']) + 8 + width };
    },
  };
  return { tip, left: () => classes.has('chart-tooltip--left'), reads: () => reads };
}

test('подсказка drag мерится один раз на форму текста и уходит влево без места', () => {
  const { tip, left, reads } = measuredTip(80);
  showChartTooltip(tip, { x: 20, y: 0, content: '1 мая – 2 мая', shape: 'a' });
  assert.equal(left(), false);
  showChartTooltip(tip, { x: 250, y: 0, content: '1 мая – 3 мая', shape: 'a' });
  assert.equal(left(), true, 'справа нет места — влево');
  showChartTooltip(tip, { x: 212, y: 0, content: '1 мая – 4 мая', shape: 'a' });
  assert.equal(left(), false, 'на границе места хватает');
  assert.equal(reads(), 1, 'замер — один на форму');
});

test('positive control: подсказка без формы мерится на каждом показе', () => {
  const { tip, reads } = measuredTip(80);
  showChartTooltip(tip, { x: 20, y: 0, content: 'x' });
  showChartTooltip(tip, { x: 30, y: 0, content: 'x' });
  assert.equal(reads(), 2);
});

test('сцена с известным размером рисуется без замера, без него — по замеру', () => {
  let reads = 0;
  const stage = { isConnected: true, get clientWidth() { reads += 1; return 500; }, get clientHeight() { reads += 1; return 200; } };
  const sizes = [];
  observeStage(stage, (size) => sizes.push(size), { width: 480, height: 200 });
  assert.deepEqual(sizes, [{ width: 480, height: 200 }]);
  assert.equal(reads, 0);
  observeStage(stage, (size) => sizes.push(size));
  assert.deepEqual(sizes.at(-1), { width: 500, height: 200 });
  assert.equal(reads, 2, 'positive control: без размера сцена мерится');
});

test('границы истории считаются один раз на массив строк, новая длина — заново', () => {
  let passes = 0;
  const rows = [{ appeal_date: '2026-03-02' }, { appeal_date: '2026-01-05' }, { appeal_date: '2026-02-01' }];
  const reduce = rows.reduce.bind(rows);
  rows.reduce = (...args) => { passes += 1; return reduce(...args); };
  assert.equal(earliestDate(rows), '2026-01-05');
  assert.equal(earliestDate(rows), '2026-01-05');
  assert.equal(latestDate(rows), '2026-03-02');
  assert.equal(latestDate(rows), '2026-03-02');
  assert.equal(passes, 2);
  rows.push({ appeal_date: '2025-12-31' });
  assert.equal(earliestDate(rows), '2025-12-31', 'positive control: изменённый массив считается заново');
});
