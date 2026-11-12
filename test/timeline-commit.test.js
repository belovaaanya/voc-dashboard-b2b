/** J-181: таймлайн пишет период в URL только при изменении и один раз на отпущенную клавишу. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, FakeElement } from './fake-dom.js';
import { chartTimeline } from '../site/js/components/chart-timeline.js';

installFakeDocument();
globalThis.Node = FakeElement;
globalThis.ResizeObserver = class { observe() {} disconnect() {} };

const dates = Array.from({ length: 31 }, (_, i) => `2026-05-${String(i + 1).padStart(2, '0')}`);
const rows = dates.map((appeal_date) => ({ appeal_date, mark: 4 }));
const STATE = { channel: 'АБМ', from: dates[0], to: dates.at(-1), focus: '2026-05-10', days: ['2026-05-10'], detailEvent: { date: '2026-05-10' }, local: {} };

function drawn(period = { preset: 'custom', from: '2026-05-05', to: '2026-05-20' }, { onCommit } = {}) {
  const changes = [];
  const previews = [];
  const context = {
    rows, period, state: STATE, select: () => ({ rows }), periodControl: { local: true },
    setState: (next) => { changes.push(next); onCommit?.(next); },
  };
  const timeline = chartTimeline(context, { onPreview: (range) => previews.push(range) });
  document.body.append(timeline.node);
  const stage = timeline.node.querySelector('.chart-timeline__stage');
  Object.assign(stage, { clientWidth: 500, clientHeight: 64 });
  timeline.draw();
  const svg = stage.querySelector('.chart-timeline__svg');
  svg.setPointerCapture = () => {};
  const handle = (edge) => svg.querySelector(`.chart-timeline__handle[data-edge="${edge}"]`);
  const press = (edge, key, times = 1) => {
    for (let i = 0; i < times; i += 1) handle(edge).dispatch('keydown', { key });
    handle(edge).dispatch('keyup', { key });
  };
  return { timeline, svg, handle, press, changes, previews, period };
}

test('J-181 клик по окну без перетаскивания — без записи в историю, выбранный день, дни и детализация остаются', () => {
  const { svg, changes, previews, period } = drawn();
  const selection = svg.querySelector('.chart-timeline__window');
  svg.dispatch('pointerdown', { button: 0, target: selection, clientX: 200, pointerId: 1 });
  svg.dispatch('pointerup', { clientX: 200 });
  assert.equal(changes.length, 0, 'тот же период не пишется в URL и не сбрасывает focus, days, detailEvent');
  assert.deepEqual(previews.at(-1), period, 'подпись периода возвращается к периоду расчёта');
});

test('J-181 стрелка в упор к границе истории — без записи в историю', () => {
  const { press, changes } = drawn({ preset: 'custom', from: dates[0], to: '2026-05-20' });
  press('from', 'ArrowLeft');
  press('from', 'Home');
  assert.equal(changes.length, 0);
});

test('J-181 удержанная стрелка двигает ручку и пишет одну запись, когда клавишу отпустили', () => {
  const { handle, press, changes, previews } = drawn();
  handle('from').dispatch('keydown', { key: 'ArrowRight' });
  handle('from').dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(changes.length, 0, 'повторы keydown только показывают выбор');
  assert.deepEqual(previews.at(-1), { preset: 'custom', from: '2026-05-07', to: '2026-05-20' });
  assert.equal(handle('from').getAttribute('aria-valuetext'), '07.05.26');
  press('from', 'ArrowRight');
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0].local.dynamics, { preset: 'custom', from: '2026-05-08', to: '2026-05-20' });
  assert.equal(changes[0].focus, null, 'positive control: новый период сбрасывает выбранный день');
});

const settled = () => new Promise((resolve) => { queueMicrotask(resolve); });

test('J-181 уход с ручки фиксирует шаги стрелками один раз', async () => {
  const { handle, changes } = drawn();
  handle('to').dispatch('keydown', { key: 'ArrowLeft', shiftKey: true });
  handle('to').dispatch('blur');
  handle('to').dispatch('blur');
  await settled();
  assert.equal(changes.length, 1, 'после commit шкала заменена — второй blur не пишет');
  assert.deepEqual(changes[0].local.dynamics, { preset: 'custom', from: '2026-05-05', to: '2026-05-13' });
});

test('J-181 после commit фокус — на той же ручке новой шкалы', () => {
  let redrawn = null;
  const { press } = drawn(undefined, { onCommit: (next) => { redrawn = drawn(next.local.dynamics); } });
  press('to', 'ArrowLeft');
  assert.ok(redrawn, 'commit перерисовал таймлайн');
  assert.equal(document.activeElement, redrawn.handle('to'));
});

test('J-181 commit без перерисовки шкалы не уводит фокус с другого контрола при следующей отрисовке', () => {
  const { press } = drawn();
  press('to', 'ArrowLeft');
  const tab = document.createElement('button');
  document.body.append(tab);
  tab.focus();
  const later = drawn({ preset: 'custom', from: '2026-05-05', to: '2026-05-19' });
  assert.equal(document.activeElement, tab, 'фокус остаётся на контроле, куда ушёл пользователь');
  assert.notEqual(later.handle('to'), document.activeElement);
});

test('J-181 refocus после commit достаётся только шкале того же периода', () => {
  const { press } = drawn();
  press('to', 'ArrowLeft');
  document.activeElement = document.body;
  drawn({ preset: 'custom', from: '2026-05-01', to: '2026-05-31' });
  assert.equal(document.activeElement, document.body);
  drawn().press('to', 'ArrowLeft');
  document.activeElement = document.body;
  const same = drawn({ preset: 'custom', from: '2026-05-05', to: '2026-05-19' });
  assert.equal(document.activeElement, same.handle('to'), 'positive control: шкала периода из commit получает фокус');
});

test('J-182 blur при удалении шкалы перерисовкой не пишет незафиксированный шаг стрелкой', async () => {
  const { timeline, handle, changes } = drawn();
  handle('to').dispatch('keydown', { key: 'ArrowLeft', shiftKey: true });
  /* Chromium шлёт blur до удаления узла: в момент события ручка ещё в DOM */
  handle('to').dispatch('blur');
  timeline.node.remove();
  await settled();
  assert.deepEqual(changes, [], 'чужая перерисовка не фиксирует выбор');
});

test('J-182 своя перерисовка шкалы (resize) не фиксирует удержанную стрелку: commit — по keyup на новой ручке', async () => {
  const { timeline, handle, changes } = drawn();
  const stage = timeline.node.querySelector('.chart-timeline__stage');
  const current = () => stage.querySelector('.chart-timeline__handle[data-edge="to"]');
  handle('to').focus();
  handle('to').dispatch('keydown', { key: 'ArrowLeft', shiftKey: true });
  handle('to').dispatch('blur');
  Object.assign(stage, { clientWidth: 600 });
  timeline.draw();
  await settled();
  assert.notEqual(current(), handle('to'), 'positive control: SVG заменён, stage остался');
  assert.deepEqual(changes, [], 'blur заменённой ручки выбор не пишет');
  assert.equal(document.activeElement, current());
  current().dispatch('keyup', { key: 'ArrowLeft' });
  assert.deepEqual(changes.map((next) => next.local.dynamics), [{ preset: 'custom', from: '2026-05-05', to: '2026-05-13' }]);
});

test('J-182 refocus после commit — у своего блока: шкала другого блока фокус не забирает', () => {
  const owner = {};
  const other = {};
  const draw = (period, who) => {
    const context = { rows, period, state: STATE, select: () => ({ rows }), periodControl: { local: true }, setState: () => {} };
    const timeline = chartTimeline(context, { owner: who });
    document.body.append(timeline.node);
    const stage = timeline.node.querySelector('.chart-timeline__stage');
    Object.assign(stage, { clientWidth: 500, clientHeight: 64 });
    timeline.draw();
    return (edge) => stage.querySelector(`.chart-timeline__handle[data-edge="${edge}"]`);
  };
  const first = draw({ preset: 'custom', from: '2026-05-05', to: '2026-05-20' }, owner);
  first('to').dispatch('keydown', { key: 'ArrowLeft' });
  first('to').dispatch('keyup', { key: 'ArrowLeft' });
  document.activeElement = document.body;
  draw({ preset: 'custom', from: '2026-05-05', to: '2026-05-19' }, other);
  assert.equal(document.activeElement, document.body, 'шкала другого блока');
  const mine = draw({ preset: 'custom', from: '2026-05-05', to: '2026-05-19' }, owner);
  assert.equal(document.activeElement, mine('to'), 'positive control: шкала своего блока получает фокус');
});
