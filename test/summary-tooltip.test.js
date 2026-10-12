import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeElement, installFakeDocument } from './fake-dom.js';
import { hoverTooltip, closeHoverTooltip } from '../site/js/components/hover-tooltip.js';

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
