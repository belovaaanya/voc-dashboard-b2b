/** Окно контрола (ui/popover.js popoverPanel): одна сборка на справку, меню, импорт, настройки, фильтр и период. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { popoverPanel } from '../site/js/ui/popover.js';

installFakeDocument();

test('PP-1 стекло, заголовок h2, имя для диктора — заголовок, если не задано другое', () => {
  const panel = popoverPanel({ id: 'method-popover', title: 'Как считается', className: 'method-popover' });
  assert.equal(panel.attributes.id, 'method-popover');
  assert.deepEqual(panel.attributes.class.split(' '), ['control-popover', 'glass', 'method-popover']);
  assert.equal(panel.getAttribute('aria-label'), 'Как считается');
  const [heading] = panel.children;
  assert.equal(heading.tag, 'h2');
  assert.equal(heading.attributes.class, 'control-popover__title');
  assert.equal(heading.textContent, 'Как считается');
});

test('PP-2 своё имя и правый край; без className лишнего класса нет', () => {
  const panel = popoverPanel({ id: 'f', title: 'Канал', label: 'Фильтр: Канал', align: 'end' });
  assert.equal(panel.getAttribute('aria-label'), 'Фильтр: Канал');
  assert.deepEqual(panel.attributes.class.split(' '), ['control-popover', 'glass', 'control-popover--end']);
});
