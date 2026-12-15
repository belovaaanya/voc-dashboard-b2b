import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeElement, installFakeDocument } from './fake-dom.js';
import { hoverTooltip, closeHoverTooltip, titleTooltips, tooltipPosition } from '../site/js/components/hover-tooltip.js';

installFakeDocument();

test('J-14 native popover keeps viewport bounds and closes on Escape, scroll and rerender', () => {
  FakeElement.prototype.showPopover = function () { this.open = true; };
  FakeElement.prototype.hidePopover = function () { this.open = false; };
  FakeElement.prototype.matches = function (selector) { return selector === ':popover-open' && this.open === true; };
  globalThis.innerWidth = 320;
  globalThis.innerHeight = 240;
  try {
    const row = document.createElement('div');
    row.setAttribute('aria-label', 'Рост');
    row.getBoundingClientRect = () => ({ left: 290, top: 205, bottom: 237 });
    hoverTooltip(row, ['Операция', 'VOC параметра: 4,00']);
    const panel = row.children[0];
    panel.offsetWidth = 300;
    panel.offsetHeight = 96;
    assert.equal(panel.getAttribute('role'), 'tooltip');
    assert.match(row.getAttribute('aria-description'), /VOC параметра: 4,00/);
    row.dispatch('focus');
    assert.equal(panel.open, true);
    assert.equal(panel.style.getPropertyValue('left'), '12px');
    assert.equal(panel.style.getPropertyValue('top'), '101px');
    document.dispatch('keydown', { key: 'Escape' });
    assert.equal(panel.open, false);
    row.dispatch('pointerenter');
    document.dispatch('scroll');
    assert.equal(panel.open, false);
    row.dispatch('focus');
    closeHoverTooltip();
    assert.equal(panel.open, false);
    assert.equal(document.listeners.keydown.length, 0);
    assert.equal(document.listeners.scroll.length, 0);
  } finally {
    closeHoverTooltip();
    delete FakeElement.prototype.showPopover;
    delete FakeElement.prototype.hidePopover;
    delete FakeElement.prototype.matches;
    delete globalThis.innerWidth;
    delete globalThis.innerHeight;
  }
});

test('J-14 unsupported Popover API uses a body portal, removes it on close and preserves description', async () => {
  globalThis.innerWidth = 320;
  globalThis.innerHeight = 240;
  const row = document.createElement('div');
  hoverTooltip(row, ['Операция', 'Оценок: 10']);
  assert.equal(row.getAttribute('aria-description'), 'Операция\nОценок: 10');
  try {
    row.dispatch('focus');
    const panel = document.body.querySelector('.summary-tooltip');
    assert.equal(panel.hidden, false);
    assert.equal(row.children.length, 0, 'scrolling card does not own the fallback panel');
    closeHoverTooltip();
    assert.equal(panel.hidden, true);
    assert.equal(document.body.querySelector('.summary-tooltip'), null);
    row.dispatch('pointerenter');
    assert.equal(document.body.querySelector('.summary-tooltip'), panel, 'reopen the same panel');
    row.focus();
    row.dispatch('pointerleave');
    await new Promise(resolve => setTimeout(resolve, 180));
    assert.equal(document.body.querySelector('.summary-tooltip'), panel, 'pointerleave cannot dismiss keyboard focus');
    row.dispatch('blur');
    assert.equal(document.body.querySelector('.summary-tooltip'), null);
  } finally {
    closeHoverTooltip();
    delete globalThis.innerWidth;
    delete globalThis.innerHeight;
  }
});

function withTitleTooltips(run) {
  const observers = [];
  globalThis.MutationObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(node) { this.node = node; observers.push(this); }
    disconnect() { observers.splice(observers.indexOf(this) >>> 0, 1); }
  };
  globalThis.innerWidth = 800;
  globalThis.innerHeight = 600;
  const root = new FakeElement('main');
  document.body.append(root);
  titleTooltips(root);
  const flush = () => [...observers].forEach((observer) => observer.callback());
  const panel = () => document.body.querySelector('.summary-tooltip');
  try {
    run({ root, flush, panel });
  } finally {
    closeHoverTooltip();
    root.remove();
    delete globalThis.MutationObserver;
    delete globalThis.innerWidth;
    delete globalThis.innerHeight;
  }
}

test('title shows at once as the project tooltip and comes back when the pointer leaves', () => withTitleTooltips(({ root, panel }) => {
  const note = document.createElement('p');
  note.setAttribute('title', 'Подключаем MAU и рассылки опроса');
  const word = document.createElement('span');
  note.append(word);
  const other = document.createElement('div');
  root.append(note, other);

  root.dispatch('pointerover', { target: word, pointerType: 'mouse', clientX: 40 });
  assert.equal(panel().hidden, false);
  assert.equal(panel().textContent, 'Подключаем MAU и рассылки опроса');
  assert.equal(note.getAttribute('title'), '', 'an empty title keeps the browser from showing its own late tooltip');
  assert.equal(note.getAttribute('aria-description'), 'Подключаем MAU и рассылки опроса', 'screen reader keeps the hint');

  root.dispatch('pointerover', { target: note, pointerType: 'mouse', clientX: 60 });
  assert.equal(panel().hidden, false, 'moving inside the target keeps it open');

  root.dispatch('pointerover', { target: other, pointerType: 'mouse' });
  assert.equal(panel(), null);
  assert.equal(note.getAttribute('title'), 'Подключаем MAU и рассылки опроса');
  assert.equal(note.hasAttribute('aria-description'), false);

  root.dispatch('pointerover', { target: note, pointerType: 'mouse' });
  root.dispatch('keydown', { key: 'Escape' });
  assert.equal(panel(), null);
  assert.equal(note.getAttribute('title'), '', 'Escape hides, the native tooltip stays off while the pointer is over');
  root.dispatch('pointerout', { target: note, relatedTarget: null });
  assert.equal(note.getAttribute('title'), 'Подключаем MAU и рассылки опроса');
}));

test('title changed or removed by code while the tooltip is open is not restored stale', () => withTitleTooltips(({ root, flush, panel }) => {
  const button = document.createElement('button');
  button.setAttribute('title', 'Развернуть меню');
  root.append(button);

  root.dispatch('pointerover', { target: button, pointerType: 'mouse' });
  button.setAttribute('title', 'Скрыть: меню');
  flush();
  assert.equal(panel().textContent, 'Скрыть: меню');
  assert.equal(button.getAttribute('title'), '');

  button.removeAttribute('title');
  flush();
  assert.equal(panel(), null);
  root.dispatch('pointerout', { target: button, relatedTarget: null });
  assert.equal(button.hasAttribute('title'), false);
  assert.equal(button.hasAttribute('aria-description'), false);
}));

test('touch and focus without focus-visible keep the title untouched', () => withTitleTooltips(({ root, panel }) => {
  const cell = document.createElement('td');
  cell.setAttribute('title', 'Полный текст');
  root.append(cell);

  root.dispatch('pointerover', { target: cell, pointerType: 'touch' });
  root.dispatch('focusin', { target: cell });
  assert.equal(panel(), null);
  assert.equal(cell.getAttribute('title'), 'Полный текст');

  cell.matches = (selector) => selector === ':focus-visible';
  root.dispatch('focusin', { target: cell });
  assert.equal(panel().textContent, 'Полный текст');
  root.dispatch('focusout', { target: cell });
  assert.equal(panel(), null);
  assert.equal(cell.getAttribute('title'), 'Полный текст');
}));

test('tooltip opens by the point, never over it and never outside the window', () => {
  const view = { width: 1000, height: 600 };
  const size = { width: 300, height: 150 };
  const place = (x, top, rest = {}) => tooltipPosition({ box: { top, bottom: top + 40 }, at: { left: x, right: x }, size, view, ...rest });
  assert.deepEqual(place(400, 100), { x: 400, y: 148 }, 'под строкой, от курсора');
  assert.deepEqual(place(400, 500), { x: 400, y: 342 }, 'у нижнего края — над строкой');
  assert.deepEqual(place(950, 100), { x: 692, y: 148 }, 'у правого края — внутри окна');
  assert.deepEqual(place(-20, 100), { x: 8, y: 148 }, 'точка за левым краем');
  const low = { view: { width: 1000, height: 260 } };
  assert.equal(place(400, 110, low).x, 416, 'тесно и сверху и снизу — справа от точки');
  assert.equal(place(900, 110, low).x, 584, 'справа места нет — слева от точки');
  for (let x = 0; x <= 1000; x += 50) {
    for (let top = 0; top <= 560; top += 40) {
      const at = place(x, top);
      assert.ok(at.x >= 8 && at.x + size.width <= 992 && at.y >= 8 && at.y + size.height <= 592, `${x}, ${top}: в окне`);
      assert.ok(at.y >= top + 40 || at.y + size.height <= top || at.x > x || at.x + size.width < x, `${x}, ${top}: точка открыта`);
    }
  }
});

test('long target: tooltip follows the pointer, keyboard focus puts it by the anchor', () => {
  globalThis.innerWidth = 1400;
  globalThis.innerHeight = 800;
  const lane = document.createElement('div');
  const dot = document.createElement('span');
  lane.append(dot);
  lane.getBoundingClientRect = () => ({ left: 100, right: 1300, top: 200, bottom: 240 });
  dot.getBoundingClientRect = () => ({ left: 700, right: 708, top: 220, bottom: 228 });
  const plain = document.createElement('div');
  plain.getBoundingClientRect = lane.getBoundingClientRect;
  hoverTooltip(lane, ['Фича'], { follow: true, anchor: () => dot });
  hoverTooltip(plain, ['Причина']);
  const panel = () => document.body.querySelector('.summary-tooltip');
  const left = () => panel().style.getPropertyValue('left');
  Object.defineProperties(FakeElement.prototype, { offsetWidth: { value: 200, configurable: true, writable: true }, offsetHeight: { value: 100, configurable: true, writable: true } });
  try {
    lane.dispatch('pointerenter', { clientX: 300 });
    assert.equal(left(), '300px');
    assert.ok(panel().classList.contains('summary-tooltip--follow'), 'не перехватывает мышь на пути к строке ниже');
    lane.dispatch('pointermove', { target: lane, clientX: 900 });
    assert.equal(left(), '900px');
    assert.equal(panel().style.getPropertyValue('top'), '248px', 'под строкой: точка открыта');
    lane.dispatch('focus');
    assert.equal(left(), '900px', 'щелчок по строке подсказку не переставляет');
    document.dispatch('keydown', { key: 'Escape' });
    lane.dispatch('pointermove', { target: lane, clientX: 950 });
    assert.equal(panel(), null, 'закрытую движение не открывает');
    lane.dispatch('focus');
    assert.equal(left(), '700px', 'с клавиатуры — у точки');
    lane.getBoundingClientRect = () => ({ left: 100, right: 1300, top: 400, bottom: 440 });
    document.dispatch('scroll');
    assert.equal(panel().style.getPropertyValue('top'), '448px', 'Tab прокрутил страницу — подсказка осталась у строки');
    lane.getBoundingClientRect = () => ({ left: 100, right: 1300, top: -80, bottom: -40 });
    document.dispatch('scroll');
    assert.equal(panel(), null, 'строка ушла из окна — подсказка закрыта');
    lane.dispatch('focus');
    closeHoverTooltip();

    plain.dispatch('pointerenter', { clientX: 600 });
    plain.dispatch('pointermove', { target: plain, clientX: 900 });
    assert.equal(left(), '600px', 'без follow стоит, где открылась');
    closeHoverTooltip();
    plain.dispatch('pointerenter', {});
    assert.equal(left(), '100px', 'наведение без координат (hoverThrough) — у цели');
  } finally {
    closeHoverTooltip();
    delete FakeElement.prototype.offsetWidth;
    delete FakeElement.prototype.offsetHeight;
    delete globalThis.innerWidth;
    delete globalThis.innerHeight;
  }
});
