/** Чип выбора (components/focus-chip.js): одна сборка на дату, событие, антидрайвер и дни календаря. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { selectionChip } from '../site/js/components/focus-chip.js';

installFakeDocument();

test('SC-1 подпись, значение, иконка сброса; клик отдаёт чип в onClear', () => {
  const cleared = [];
  const chip = selectionChip({ caption: 'Дни', value: '2', label: 'Сбросить выбранные дни', title: '01.05.26, 02.05.26', action: 'days-clear', onClear: (node) => cleared.push(node) });
  assert.equal(chip.type, 'button');
  assert.equal(chip.dataset.action, 'days-clear');
  assert.equal(chip.querySelector('.focus-chip__caption').textContent, 'Дни');
  assert.equal(chip.querySelector('.focus-chip__value').textContent, '2');
  assert.ok(chip.querySelector('.focus-chip__icon'));
  assert.equal(chip.getAttribute('aria-label'), 'Сбросить выбранные дни');
  assert.equal(chip.title, '01.05.26, 02.05.26');
  chip.dispatch('click');
  assert.deepEqual(cleared, [chip]);
});

test('SC-2 без title подсказка — имя чипа, без action — нет data-action', () => {
  const chip = selectionChip({ caption: 'Дни', value: '2', label: 'Сбросить выбранные дни', onClear: () => {} });
  assert.equal(chip.title, 'Сбросить выбранные дни');
  assert.equal(chip.dataset.action, undefined);
});
