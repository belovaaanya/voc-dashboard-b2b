/** Ячейка тепловой карты (components/heat-cell.js): антидрайверы, дайджест и шаг «Топ проблем». */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { heatCell } from '../site/js/components/heat-cell.js';

installFakeDocument();

test('HC-1 pill тона: сила — свечением в процентах, содержимое внутри', () => {
  const value = document.createElement('span');
  const cell = heatCell({ tone: 'bad', strength: 0.426, className: 'digest-pill', content: value });
  assert.deepEqual(cell.attributes.class.split(' '), ['heatmap-cell', 'tone-pill', 'heatmap-cell--bad', 'digest-pill']);
  assert.equal(cell.style.getPropertyValue('--heat-strength'), '43%');
  assert.equal(cell.tag, 'span');
  assert.deepEqual([...cell.children], [value]);
});

test('HC-2 ниже порога — только рамка, без силы; без тона — базовая ячейка', () => {
  const muted = heatCell({ tone: 'bad', muted: true });
  assert.ok(muted.classList.contains('heatmap-cell--muted'));
  assert.equal(muted.style.getPropertyValue('--heat-strength'), '');
  assert.deepEqual(heatCell().attributes.class.split(' '), ['heatmap-cell', 'tone-pill']);
});

test('HC-3 выбираемая ячейка — кнопка type=button, без флага — span', () => {
  const cell = heatCell({ clickable: true, tone: 'good', strength: 1 });
  assert.equal(cell.tag, 'button');
  assert.equal(cell.type, 'button');
  assert.equal(heatCell({ tone: 'bad' }).tag, 'span');
});
