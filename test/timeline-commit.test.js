/** J-181: таймлайн пишет период только при изменении; жест применяется на каждом кадре, а запись в истории — одна на отпущенную клавишу или указатель. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, FakeElement } from './fake-dom.js';
import { chartTimeline } from '../site/js/components/chart-timeline.js';

installFakeDocument();
globalThis.Node = FakeElement;
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
/* Кадры по команде: жест применяется не чаще кадра */
let frames = [];
globalThis.requestAnimationFrame = (callback) => frames.push(callback);
globalThis.cancelAnimationFrame = (id) => { frames[id - 1] = null; };
const flush = () => {
  const due = frames;
  frames = [];
  due.forEach((callback) => callback?.());
};

const dates = Array.from({ length: 31 }, (_, i) => `2026-05-${String(i + 1).padStart(2, '0')}`);
const rows = dates.map((appeal_date) => ({ appeal_date, mark: 4 }));
const STATE = { channel: 'АБМ', from: dates[0], to: dates.at(-1), focus: '2026-05-10', days: ['2026-05-10'], detailEvent: { date: '2026-05-10' }, local: {} };

function drawn(period = { preset: 'custom', from: '2026-05-05', to: '2026-05-20' }, { onCommit } = {}) {
  const changes = [];
  const gestures = [];
  const previews = [];
  frames = [];
  const context = {
    rows, period, state: STATE, select: () => ({ rows }), periodControl: { local: true },
    setState: (next, { gesture = null } = {}) => {
      gestures.push(gesture);
      if (gesture === 'move') return;
      changes.push(next);
      onCommit?.(next);
    },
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
  return { timeline, svg, handle, press, changes, gestures, previews, period };
}

test('J-181 клик по окну без перетаскивания — без записи в историю, выбранный день, дни и детализация остаются', () => {
  const { svg, changes, previews, period } = drawn();
  const selection = svg.querySelector('.chart-timeline__window');
  svg.dispatch('pointerdown', { button: 0, target: selection, clientX: 200, pointerId: 1 });
  document.dispatch('pointerup', { clientX: 200 });
  flush();
  assert.equal(changes.length, 0, 'тот же период не пишется в URL и не сбрасывает focus, days, detailEvent');
  assert.deepEqual(previews.at(-1), period, 'подпись периода возвращается к периоду расчёта');
});

test('J-181 стрелка в упор к границе истории — без записи в историю', () => {
  const { press, changes } = drawn({ preset: 'custom', from: dates[0], to: '2026-05-20' });
  press('from', 'ArrowLeft');
  press('from', 'Home');
  assert.equal(changes.length, 0);
});

test('J-181 удержанная стрелка применяет период на каждом кадре и пишет одну запись, когда клавишу отпустили', () => {
  const { handle, press, changes, gestures, previews } = drawn();
  handle('from').dispatch('keydown', { key: 'ArrowRight' });
  handle('from').dispatch('keydown', { key: 'ArrowRight' });
  assert.deepEqual(gestures, [], 'до кадра период не применяется');
  flush();
  assert.deepEqual(gestures, ['move'], 'два шага за кадр — одно применение');
  assert.equal(changes.length, 0, 'повторы keydown не пишут запись в историю');
  assert.deepEqual(previews.at(-1), { preset: 'custom', from: '2026-05-07', to: '2026-05-20' });
  assert.equal(handle('from').getAttribute('aria-valuetext'), '07.05.26');
  press('from', 'ArrowRight');
  flush();
  assert.deepEqual(gestures, ['move', 'end'], 'отпущенная клавиша закрывает жест, отложенный кадр отменён');
  assert.equal(changes.length, 1);
  assert.deepEqual(changes[0].local.dynamics, { preset: 'custom', from: '2026-05-08', to: '2026-05-20' });
  assert.equal(changes[0].focus, null, 'positive control: новый период сбрасывает выбранный день');
});

test('жест таймлайна: период применяется на кадрах drag, отпускание — одна запись', () => {
  const { svg, handle, changes, gestures } = drawn();
  svg.dispatch('pointerdown', { button: 0, target: handle('to'), clientX: 320, pointerId: 1 });
  for (const clientX of [300, 280]) document.dispatch('pointermove', { clientX });
  flush();
  document.dispatch('pointermove', { clientX: 260 });
  flush();
  flush();
  assert.deepEqual(gestures, ['move', 'move'], 'кадр без нового диапазона не применяет его повторно');
  document.dispatch('pointerup', { clientX: 240 });
  flush();
  assert.deepEqual(gestures, ['move', 'move', 'end']);
  assert.equal(changes.length, 1);
  document.dispatch('pointermove', { clientX: 100 });
  flush();
  assert.equal(gestures.length, 3, 'после отпускания документ не ведёт шкалу');
});

test('жест таймлайна: возврат к прежнему диапазону восстанавливает состояние до жеста', () => {
  const { svg, handle, changes, gestures } = drawn();
  const from = handle('to').getAttribute('x');
  const startX = Number(from) + 5;
  svg.dispatch('pointerdown', { button: 0, target: handle('to'), clientX: startX, pointerId: 1 });
  document.dispatch('pointermove', { clientX: startX - 60 });
  flush();
  document.dispatch('pointerup', { clientX: startX });
  assert.deepEqual(gestures, ['move', 'end']);
  assert.deepEqual(changes[0], STATE, 'восстановлено состояние до жеста — с выбранным днём, днями и детализацией');
});

test('жест таймлайна: pointercancel возвращает состояние до жеста', () => {
  const { svg, handle, changes, gestures, previews, period } = drawn();
  svg.dispatch('pointerdown', { button: 0, target: handle('to'), clientX: 320, pointerId: 1 });
  document.dispatch('pointermove', { clientX: 200 });
  flush();
  document.dispatch('pointercancel');
  assert.deepEqual(gestures, ['move', 'end']);
  assert.deepEqual(changes[0], STATE);
  assert.deepEqual(previews.at(-1), period);
});

test('жест таймлайна: перерисовка блока во время жеста отдаёт ту же шкалу', () => {
  const owner = {};
  const context = { rows, period: { preset: 'custom', from: '2026-05-05', to: '2026-05-20' }, state: STATE, select: () => ({ rows }), periodControl: { local: true }, setState: () => {} };
  const first = chartTimeline(context, { owner });
  document.body.append(first.node);
  const stage = first.node.querySelector('.chart-timeline__stage');
  Object.assign(stage, { clientWidth: 500, clientHeight: 64 });
  first.draw();
  const handle = stage.querySelector('.chart-timeline__handle[data-edge="to"]');
  handle.dispatch('keydown', { key: 'ArrowLeft' });
  const during = chartTimeline(context, { owner });
  assert.equal(during.node, first.node, 'шкала, ручка и её фокус переживают перерисовку блока');
  handle.dispatch('keyup', { key: 'ArrowLeft' });
  assert.notEqual(chartTimeline(context, { owner }).node, first.node, 'positive control: после жеста — новая шкала');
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

test('жест таймлайна: возврат к прежнему диапазону после применённого кадра всё равно закрывает жест', () => {
  const { svg, handle, changes, gestures } = drawn();
  const startX = Number(handle('to').getAttribute('x')) + 5;
  svg.dispatch('pointerdown', { button: 0, target: handle('to'), clientX: startX, pointerId: 1 });
  document.dispatch('pointermove', { clientX: startX - 60, pointerId: 1, buttons: 1 });
  flush();
  document.dispatch('pointermove', { clientX: startX, pointerId: 1, buttons: 1 });
  flush();
  document.dispatch('pointerup', { clientX: startX, pointerId: 1 });
  assert.deepEqual(gestures, ['move', 'move', 'end'], 'кадр, вернувший прежний диапазон, не отменяет запись жеста');
  assert.deepEqual(changes[0], STATE);
});

test('жест таймлайна: другой указатель не ведёт шкалу, кнопка, отпущенная за окном, кончает drag', () => {
  const { svg, handle, changes, gestures } = drawn();
  svg.dispatch('pointerdown', { button: 0, target: handle('to'), clientX: 320, pointerId: 1 });
  document.dispatch('pointermove', { clientX: 200, pointerId: 2, buttons: 1 });
  document.dispatch('pointerup', { clientX: 200, pointerId: 2 });
  flush();
  assert.deepEqual(gestures, [], 'второй палец не меняет и не фиксирует диапазон');
  document.dispatch('pointermove', { clientX: 280, pointerId: 1, buttons: 1 });
  flush();
  document.dispatch('pointermove', { clientX: 200, pointerId: 1, buttons: 0 });
  assert.deepEqual(gestures, ['move', 'end'], 'движение без нажатой кнопки — отпускание');
  document.dispatch('pointermove', { clientX: 100, pointerId: 1, buttons: 0 });
  flush();
  assert.equal(changes.length, 1);
});

test('жест таймлайна: уход из окна браузера с удержанной стрелкой фиксирует выбор', async () => {
  const { handle, changes } = drawn();
  handle('to').focus();
  handle('to').dispatch('keydown', { key: 'ArrowLeft' });
  document.hasFocus = () => false;
  handle('to').dispatch('blur');
  await settled();
  delete document.hasFocus;
  assert.equal(changes.length, 1, 'фокус остался на ручке, но окно его потеряло');
});

test('жест таймлайна: период, сменённый не жестом (Back), даёт новую шкалу и снимает drag старой', () => {
  const owner = {};
  const states = [];
  const context = { rows, period: { preset: 'custom', from: '2026-05-05', to: '2026-05-20' }, state: STATE, select: () => ({ rows }), periodControl: { local: true }, setState: (next, options) => states.push(options?.gesture) };
  const first = chartTimeline(context, { owner });
  document.body.append(first.node);
  const stage = first.node.querySelector('.chart-timeline__stage');
  Object.assign(stage, { clientWidth: 500, clientHeight: 64 });
  first.draw();
  const svg = stage.querySelector('.chart-timeline__svg');
  svg.setPointerCapture = () => {};
  svg.dispatch('pointerdown', { button: 0, target: svg.querySelector('[data-edge="to"]'), clientX: 320, pointerId: 1 });
  document.dispatch('pointermove', { clientX: 280, pointerId: 1, buttons: 1 });
  assert.equal(chartTimeline(context, { owner }).node, first.node, 'positive control: до кадра период тот же — та же шкала');
  const popped = chartTimeline({ ...context, period: { preset: 'custom', from: '2026-05-01', to: '2026-05-10' } }, { owner });
  assert.notEqual(popped.node, first.node, 'Back во время жеста — новая шкала');
  flush();
  document.dispatch('pointermove', { clientX: 200, pointerId: 1, buttons: 1 });
  document.dispatch('pointerup', { clientX: 200, pointerId: 1 });
  flush();
  assert.deepEqual(states, [], 'брошенная шкала больше не пишет состояние');
});
