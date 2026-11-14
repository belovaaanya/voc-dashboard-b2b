/** J-57: подсказка дат шкалы периода под графиком — дата при наведении, диапазон при перетаскивании. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument, FakeElement } from './fake-dom.js';
import { chartTimeline } from '../site/js/components/chart-timeline.js';
import { formatDate, formatDateRange } from '../site/js/core/format.js';

installFakeDocument();
globalThis.Node = FakeElement;
globalThis.ResizeObserver = class { observe() {} disconnect() {} };

const period = { preset: 'custom', from: '2026-05-05', to: '2026-05-20' };
const dates = Array.from({ length: 31 }, (_, i) => `2026-05-${String(i + 1).padStart(2, '0')}`);
const rows = dates.map((appeal_date) => ({ appeal_date, mark: 4 }));

function drawn() {
  const changes = [];
  const context = { rows, period, state: { channel: 'АБМ', from: dates[0], to: dates.at(-1), local: {} }, select: () => ({ rows }), setState: (p) => changes.push(p), periodControl: { local: true } };
  const timeline = chartTimeline(context);
  const stage = timeline.node.querySelector('.chart-timeline__stage');
  stage.clientWidth = 500;
  stage.clientHeight = 64;
  timeline.draw();
  const svg = stage.querySelector('.chart-timeline__svg');
  svg.setPointerCapture = () => {};
  return { stage, svg, changes, tip: () => stage.querySelector('.chart-timeline__tip') };
}

test('J-57 hover SHOULD show the date under the cursor and hide it on leave', () => {
  const { svg, tip } = drawn();
  assert.equal(tip().hidden, true, 'без наведения подсказки нет');
  svg.dispatch('pointermove', { clientX: 170 });
  assert.equal(tip().hidden, false);
  assert.equal(tip().textContent, formatDate('2026-05-11'));
  assert.equal(tip().style.getPropertyValue('--tooltip-x'), '170px', 'подсказка стоит у курсора');
  svg.dispatch('pointerleave');
  assert.equal(tip().hidden, true);
});

test('J-57 dragging SHOULD show the range being selected and hide it on release', () => {
  const { svg, tip, changes } = drawn();
  const handle = svg.querySelectorAll('.chart-timeline__handle')[0];
  svg.dispatch('pointerdown', { button: 0, target: handle, clientX: 74, pointerId: 1 });
  document.dispatch('pointermove', { clientX: 170 });
  assert.equal(tip().textContent, formatDateRange('2026-05-11', '2026-05-20'));
  svg.dispatch('pointerleave');
  assert.equal(tip().hidden, false, 'при перетаскивании подсказка не пропадает, даже если курсор ушёл со шкалы');
  document.dispatch('pointerup', { clientX: 170 });
  assert.equal(tip().hidden, true);
  assert.equal(changes.length, 1);
});

test('J-57 the tip SHOULD survive a repaint and stay out of the accessible name', () => {
  const { stage, tip } = drawn();
  assert.equal(tip().getAttribute('aria-hidden'), 'true', 'даты читают слайдеры через aria-valuetext');
  assert.match(tip().attributes.class, /chart-tooltip/);
  assert.ok([...stage.children].includes(tip()));
});

test('selected event chip and row are the header channel plaque (week 16–22.11, cancels J-98 in part); block titles are tighter (J-59)', () => {
  const insights = readFileSync('site/css/blocks/insights.css', 'utf8');
  const pressed = insights.match(/\.insight-kind\[aria-pressed='true'\][^{]*\{([^}]*)\}/)[1];
  assert.match(pressed, /background:\s*var\(--channel-selected\)/, 'чип — плашка выбранного канала');
  assert.match(pressed, /color:\s*var\(--channel-selected-text\)/);
  const row = insights.match(/\.insight-row\[aria-pressed='true'\][^{]*\{([^}]*)\}/)[1];
  assert.match(row, /background:\s*var\(--channel-selected\)/, 'строка события — та же плашка');
  const tracking = readFileSync('site/css/tokens.css', 'utf8').match(/--tracking-title:\s*([^;]+);/)[1];
  assert.ok(parseFloat(tracking) < 0.02, `разрядка заголовков ${tracking}`);
});
