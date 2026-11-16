/* Горячие ячейки: общий порог «Топ проблем» и карты антидрайверов — верхняя треть шкалы, пять ступеней */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOT_LEVEL, HOT_STEP_COUNT, hotStep } from '../site/js/core/heat-scale.js';

test('горячая — верхняя половина шкалы; ступени 5…1 равными долями от порога к вершине', () => {
  assert.equal(HOT_LEVEL, 0.5);
  assert.equal(HOT_STEP_COUNT, 5);
  assert.equal(hotStep(0), null);
  assert.equal(hotStep(0.49), null, 'ниже порога — обычная ячейка');
  assert.equal(hotStep(HOT_LEVEL), 5, 'у порога — самая мягкая');
  assert.equal(hotStep(0.58), 5, 'ячейка 58 %, которую пользователь отметила горячей, — горячая');
  assert.equal(hotStep(0.65), 4);
  assert.equal(hotStep(0.75), 3);
  assert.equal(hotStep(0.85), 2);
  assert.equal(hotStep(1), 1, 'вершина — самая яркая');
  assert.equal(hotStep(null), null);
  assert.equal(hotStep(Number.NaN), null);
});
