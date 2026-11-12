/** J-182: одни табы масштаба на «Динамику VOC», антидрайверы и «Топ проблем» (components/scale-tabs.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './fake-dom.js';
import { periodScaleMemory, scaleTabs } from '../site/js/components/scale-tabs.js';

installFakeDocument();
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('ST-1 табы — segmented с подписью; по умолчанию все масштабы', () => {
  const group = scaleTabs({ label: 'Масштаб графика', selected: 'week', onSelect: () => {} });
  assert.ok(group.classList.contains('segmented'));
  assert.equal(group.getAttribute('aria-label'), 'Масштаб графика');
  assert.deepEqual([...group.children].map((tab) => tab.dataset.label), ['Дни', 'Недели', 'Месяцы', 'Кварталы']);
});

test('ST-2 память масштаба — для своего периода; у каждого блока своя', () => {
  const first = periodScaleMemory();
  const second = periodScaleMemory();
  const may = { from: '2026-05-01', to: '2026-05-31' };
  assert.equal(first.scaleFor(may, 'day'), 'day');
  first.choose('week', may);
  assert.equal(first.scaleFor(may, 'day'), 'week');
  assert.equal(first.scaleFor({ ...may, to: '2026-05-30' }, 'day'), 'day');
  assert.equal(second.scaleFor(may, 'day'), 'day');
});

test('ST-3 табы масштаба собираются в одном модуле: в блоках нет своего segmented с масштабом', () => {
  for (const path of ['site/js/blocks/dynamics.js', 'site/js/blocks/antidrivers.js', 'site/js/blocks/verbatim-cards.js']) {
    const source = read(path);
    assert.match(source, /scaleTabs\(\{/, path);
    assert.doesNotMatch(source, /segmented\(\{\s*label: '(Масштаб графика|Гранулярность антидрайверов|Шаг частотности проблем)'/, path);
  }
});
