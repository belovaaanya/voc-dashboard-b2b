import test from 'node:test';
import assert from 'node:assert/strict';

test('VOC ролей: подсказка точки линии — шаг, VOC и число оценок', async () => {
  const { rolePointTitle } = await import('../site/js/blocks/digest.js');
  assert.equal(rolePointTitle({ month: '2026-09', voc: 4.83, count: 120 }, true), 'Сентябрь 2026: VOC 4,83, 120 оценок');
  assert.equal(rolePointTitle({ month: '2026-10', voc: null, count: 0 }, true), 'Октябрь 2026: нет оценок');
  assert.match(rolePointTitle({ from: '2026-11-03', to: '2026-11-09', voc: 4.9, count: 21 }, false), /^03\.11.*: VOC 4,9\d?, 21 оценка$/);
});
