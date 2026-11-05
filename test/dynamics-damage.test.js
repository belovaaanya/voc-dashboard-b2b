import { test } from 'node:test';
import assert from 'node:assert/strict';
import { damageAxis } from '../site/js/chart-geometry.js';
import { withDamage } from '../site/js/timeseries.js';

const series = [
  { from: 'a', to: 'a', voc: 3, count: 2 },
  { from: 'b', to: 'b', voc: 5, count: 2 },
  { from: 'c', to: 'c', voc: null, count: 0 },
];

test('J-86 урон — VOC периода минус VOC с пятёрками в этом интервале', () => {
  const [low, top, empty] = withDamage(series);
  /* VOC периода 4; с пятёрками вместо первого интервала все оценки — 5 */
  assert.equal(low.vocWithFives, 5);
  assert.equal(low.damage, -1);
  assert.equal(top.damage, 0, 'интервал из одних пятёрок урона не несёт');
  assert.equal(top.vocWithFives, 4);
  assert.deepEqual([empty.damage, empty.vocWithFives], [null, null], 'пустой интервал — нет урона, а не ноль');
});

test('J-86 шкала урона покрывает максимум и не мельче сотой', () => {
  for (const peak of [0.001, 0.01, 0.033, 0.27, 1.4]) {
    const { max, ticks } = damageAxis(peak);
    assert.ok(max >= peak, `шкала ${max} покрывает ${peak}`);
    assert.equal(ticks.length, 3);
    assert.ok(ticks[1] >= 0.01);
  }
});
