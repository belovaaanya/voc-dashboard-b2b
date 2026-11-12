import { test } from 'node:test';
import assert from 'node:assert/strict';
import { damageAxis } from '../site/js/core/chart-geometry.js';
import { withDamage } from '../site/js/core/timeseries.js';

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

test('J-86, J-97 шкала урона: верх — сам максимум, отметки круглые, не мельче сотой и не выше верха', () => {
  for (const peak of [0.01, 0.014, 0.033, 0.27, 1.4]) {
    const { max, ticks } = damageAxis(peak);
    assert.equal(max, peak, `верх шкалы — максимум ${peak}: самый высокий столбик занимает всю высоту`);
    assert.equal(ticks[0], 0, 'основание — ноль');
    assert.ok(ticks.length >= 2);
    assert.ok(ticks[1] >= 0.01);
    assert.ok(ticks.at(-1) <= max + 1e-9, `отметка ${ticks.at(-1)} не выше верха ${max}`);
  }
  assert.equal(damageAxis(0.001).max, 0.01, 'меньше сотой шкала не становится: иначе пустяк выглядел бы как большой урон');
});
