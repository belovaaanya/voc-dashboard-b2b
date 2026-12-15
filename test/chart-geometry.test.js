import { test } from 'node:test';
import assert from 'node:assert/strict';

import { areaPaths, chartDomain, curveSamples, gapPaths, hitColumns, keyPoints, labelOrder, linePaths, pillStart, placeLabels, plotPoints } from '../site/js/core/chart-geometry.js';

test('DYN-8 chart domain SHOULD include current, previous and plan values', () => {
  assert.deepEqual(
    chartDomain(
      [{ voc: 4.72 }, { voc: 4.91 }],
      [{ voc: 4.65 }, { voc: 4.8 }],
      { min: 4.7, max: 4.85 },
    ),
    { min: 4.65, max: 4.95, ticks: [4.65, 4.7, 4.75, 4.8, 4.85, 4.9, 4.95] },
  );
});

function assertReadableAxis(domain) {
  assert.ok(domain.ticks.length >= 2 && domain.ticks.length <= 7, `подписей ${domain.ticks.length}`);
  const steps = domain.ticks.slice(1).map((tick, index) => Math.round((tick - domain.ticks[index]) * 100));
  assert.equal(new Set(steps).size, 1, 'шаг шкалы постоянный');
  assert.ok([5, 10, 20, 25, 50, 100].includes(steps[0]), `шаг ${steps[0] / 100} не из круглого ряда`);
  for (const tick of domain.ticks) assert.equal(tick, Math.round(tick * 100) / 100, `подпись ${tick} без шума плавающей точки`);
  assert.equal(domain.ticks[0], domain.min);
  assert.equal(domain.ticks.at(-1), domain.max);
}

test('B-01 wide range SHOULD keep at most seven round Y ticks', () => {
  const domain = chartDomain([{ voc: 2.95 }, { voc: 5 }, { voc: 4.4 }]);
  assertReadableAxis(domain);
  assert.deepEqual(domain, { min: 2.5, max: 5, ticks: [2.5, 3, 3.5, 4, 4.5, 5] });
});

test('B-01 a value on a round tick SHOULD become the boundary, not cost an extra step', () => {
  assert.deepEqual(chartDomain([{ voc: 3 }, { voc: 5 }]), { min: 3, max: 5, ticks: [3, 3.5, 4, 4.5, 5] });
});

test('B-01 positive control: a fixed 0.05 step on a wide range MUST fail the axis guard', () => {
  const ticks = Array.from({ length: 42 }, (_, index) => Math.round((2.95 + index * 0.05) * 100) / 100);
  assert.throws(() => assertReadableAxis({ min: ticks[0], max: ticks.at(-1), ticks }));
});

test('B-01 narrow range SHOULD widen to a readable span and stay on the 0.05 grid', () => {
  const domain = chartDomain([{ voc: 4.9 }]);
  assertReadableAxis(domain);
  assert.deepEqual(domain, { min: 4.8, max: 5, ticks: [4.8, 4.85, 4.9, 4.95, 5] });
});

const HEIGHT = 184;

function pathYs(path) {
  const numbers = path.match(/-?\d+(\.\d+)?/g).map(Number);
  return numbers.filter((_, index) => index % 2 === 1);
}

function curveOffences(values) {
  const series = values.map((voc) => ({ voc }));
  const points = plotPoints(series, { width: 946, height: HEIGHT, ...chartDomain(series) });
  return [...linePaths(points), ...areaPaths(points, HEIGHT)]
    .flatMap(pathYs)
    .filter((y) => y < 0 || y > HEIGHT);
}

test('B-02 smoothed line and area SHOULD stay inside the plot when values sit on the domain edge', () => {
  for (const values of [[5, 4.8, 5, 5, 4.8], [4.85, 4.8, 5, 4.95], [4.9, 4.7, 4.9, 4.9, 4.7], [1, 1.2, 1, 1.1]]) {
    assert.deepEqual(curveOffences(values), [], values.join(' '));
  }
});

test('B-02 smoothed segment SHOULD NOT invent an extremum between two points', () => {
  const points = plotPoints([4.8, 5, 4.9, 4.95].map((voc) => ({ voc })), { width: 300, height: HEIGHT, min: 4.8, max: 5 });
  const [path] = linePaths(points);
  const segments = path.split(' C ').slice(1).map((segment) => segment.split(' ').map(Number));
  segments.forEach(([, y1, , y2, , y], index) => {
    const low = Math.min(points[index].y, y);
    const high = Math.max(points[index].y, y);
    for (const control of [y1, y2]) assert.ok(control >= low && control <= high, `сегмент ${index}: ${control} вне [${low}, ${high}]`);
  });
});

test('B-01 every domain SHOULD stay inside the 1–5 rating scale', () => {
  for (const values of [[1, 1.02], [4.99, 5], [1, 5], [3.33, 3.34]]) {
    const domain = chartDomain(values.map((voc) => ({ voc })));
    assertReadableAxis(domain);
    assert.ok(domain.min >= 1 && domain.max <= 5, JSON.stringify(domain));
    assert.ok(domain.min <= Math.min(...values) && domain.max >= Math.max(...values), JSON.stringify(domain));
  }
});

test('DYN-9 line path SHOULD break at an empty bucket', () => {
  const series = [{ voc: 4.7 }, { voc: null }, { voc: 4.8 }, { voc: 4.9 }];
  const points = plotPoints(series, { width: 300, height: 100, min: 4.6, max: 5 });
  const paths = linePaths(points);

  assert.equal(paths.length, 2);
  assert.match(paths[0], /^M /);
  assert.equal(paths[0].includes('C'), false);
  assert.match(paths[1], /^M .* C /);
  assert.equal(areaPaths(points, 100).length, 2);
  assert.match(areaPaths(points, 100)[1], / L 300 100 L 200 100 Z$/);
});

test('DYN-8 point coordinates SHOULD use the full plot area and keep missing values null', () => {
  assert.deepEqual(
    plotPoints([{ voc: 4 }, { voc: null }, { voc: 5 }], { width: 200, height: 100, min: 4, max: 5 }),
    [
      { index: 0, x: 0, y: 100, value: 4 },
      { index: 1, x: 100, y: null, value: null },
      { index: 2, x: 200, y: 0, value: 5 },
    ],
  );
});

test('D-54 пропуск интервала SHOULD bridge neighbouring runs with one straight segment each', () => {
  const points = plotPoints([{ voc: 4.8 }, { voc: null }, { voc: 4.7 }, { voc: 4.9 }, { voc: null }, { voc: null }, { voc: 4.6 }], { width: 60, height: 100, min: 4.5, max: 5 });
  assert.deepEqual(gapPaths(points), ['M 0 40 L 20 60', 'M 30 20 L 60 80']);
  assert.deepEqual(gapPaths(plotPoints([{ voc: 4.8 }, { voc: 4.7 }], { width: 10, height: 100, min: 4.5, max: 5 })), []);
  assert.deepEqual(gapPaths(plotPoints([{ voc: null }, { voc: 4.7 }, { voc: null }], { width: 10, height: 100, min: 4.5, max: 5 })), []);
});

test('E-07 подписи значений SHOULD go extremes first, then turning points by prominence', () => {
  assert.deepEqual(labelOrder([4.8, 4.9, 4.85, 4.86, 4.7, 4.75]), [4, 1, 3, 0, 2, 5]);
  assert.deepEqual(labelOrder([4.8, null, 4.8]), [0, 2]);
  assert.deepEqual(labelOrder([]), []);
});

const box = (x, y, width = 10, height = 6) => ({ x, y, width, height });
const gapBetween = (samples) => Math.max(...samples.slice(1).map((point, index) => Math.hypot(point.x - samples[index].x, point.y - samples[index].y)));

test('E-07 линия как препятствие SHOULD be sampled no farther than step apart and end on every data point', () => {
  const points = plotPoints([{ voc: 4.6 }, { voc: 4.95 }, { voc: 4.55 }, { voc: 4.9 }], { width: 90, height: 100, min: 4.5, max: 5 });
  const samples = curveSamples(points, 3);
  assert.ok(gapBetween(samples) <= 3, `шаг ${gapBetween(samples)}`);
  for (const point of points) assert.ok(samples.some(({ x, y }) => x === point.x && y === point.y), `${point.x}:${point.y}`);
  assert.ok(samples.every(({ y }) => y >= 10 && y <= 90), 'кривая не выходит за значения соседних точек');
});

test('D-54 мост через пропуск SHOULD be an obstacle too', () => {
  const points = plotPoints([{ voc: 4.6 }, { voc: null }, { voc: 4.9 }], { width: 60, height: 100, min: 4.5, max: 5 });
  const samples = curveSamples(points, 3);
  assert.ok(samples.some(({ x, y }) => Math.abs(x - 30) < 2 && Math.abs(y - 50) < 2), 'середина моста');
  assert.deepEqual(curveSamples(plotPoints([{ voc: 4.6 }], { width: 60, height: 100, min: 4.5, max: 5 }), 3), [{ x: 30, y: 80 }]);
});

test('E-07 подпись SHOULD take the first free box, skip taken, out-of-bounds and line-crossing ones', () => {
  const bounds = box(0, 0, 100, 100);
  const line = [{ x: 55, y: 13 }];
  const labels = [
    { boxes: [box(10, 10), box(10, 30)] },
    { boxes: [box(12, 12), box(-5, 30), box(30, 30)] },
    { boxes: [box(50, 10), box(50, 40)] },
    { boxes: [box(50, 10)] },
  ];
  assert.deepEqual(placeLabels(labels, { marks: [box(48, 38, 4, 4)], line, bounds, gap: 2 }), [0, 2, -1, -1]);
});

test('E-07 экстремуму без места SHOULD be allowed onto the line, but never onto a mark or another label', () => {
  const bounds = box(0, 0, 100, 100);
  const line = [{ x: 15, y: 13 }];
  assert.deepEqual(placeLabels([{ boxes: [box(10, 10)], extreme: true }], { marks: [], line, bounds }), [0]);
  assert.deepEqual(placeLabels([{ boxes: [box(10, 10)] }], { marks: [], line, bounds }), [-1]);
  assert.deepEqual(placeLabels([{ boxes: [box(10, 10)], extreme: true }], { marks: [box(12, 12, 2, 2)], line, bounds }), [-1]);
});

test('экстремум на линии SHOULD take the box the line crosses least', () => {
  const bounds = box(0, 0, 100, 100);
  const steep = [{ x: 12, y: 12 }, { x: 14, y: 14 }, { x: 16, y: 16 }, { x: 52, y: 52 }];
  assert.deepEqual(placeLabels([{ boxes: [box(10, 10), box(50, 50)], extreme: true }], { marks: [], line: steep, bounds }), [1]);
});


test('столбцы наведения стыкуются посередине шага и закрывают всю ширину области', () => {
  const columns = hitColumns([{ x: 0 }, { x: 20 }, { x: 60 }], 70);
  assert.deepEqual(columns, [{ left: 0, right: 10 }, { left: 10, right: 40 }, { left: 40, right: 70 }]);
  assert.deepEqual(hitColumns([{ x: 30 }], 70), [{ left: 0, right: 70 }]);
});

test('R-28 шкала оценок: верх — круглое целое не ниже максимума, два шага', async () => {
  const { countAxis } = await import('../site/js/core/chart-geometry.js');
  for (const [max, expected] of [[445, [0, 250, 500]], [980, [0, 500, 1000]], [10459, [0, 10000, 20000]], [3, [0, 2, 4]], [5, [0, 5, 10]], [0, [0, 1, 2]]]) {
    const axis = countAxis(max);
    assert.deepEqual(axis.ticks, expected, `max ${max}`);
    assert.ok(axis.max >= max && axis.ticks.every(Number.isInteger));
  }
  assert.notDeepEqual(countAxis(501).ticks, [0, 250, 500], 'positive control: столбик выше верха шкалы не помещается');
});

const DATE_WIDTH = 44;
/* Рамки подписей с прижатыми краями — как их ставит renderer: первая от x, последняя до x, остальные по центру */
function dateBoxes(width, length, indices) {
  const spacing = width / Math.max(1, length - 1);
  return indices.map((index) => {
    const x = index * spacing;
    const left = index === 0 ? x : index === length - 1 ? x - DATE_WIDTH : x - DATE_WIDTH / 2;
    return [left, left + DATE_WIDTH];
  });
}
const overlaps = (boxes) => boxes.slice(1).some(([left], at) => left < boxes[at][1]);

test('R-28 подписи дат не слипаются ни на одной ширине и длине ряда, последняя точка подписана', async () => {
  const { xLabelIndices } = await import('../site/js/core/chart-geometry.js');
  for (let width = 300; width <= 1400; width += 7) {
    for (let length = 2; length <= 92; length += 1) {
      const indices = xLabelIndices(width, length, DATE_WIDTH);
      assert.equal(overlaps(dateBoxes(width, length, indices)), false, `${width}×${length}: ${indices}`);
      assert.equal(indices[0], 0);
      assert.equal(indices.at(-1), length - 1, `${width}×${length}`);
    }
  }
  assert.ok(xLabelIndices(940, 31, DATE_WIDTH).length >= 10, 'на всю ширину подписей много, как в макете');
});

test('R-28 positive control: равномерные индексы с округлением слипаются у прижатого края', () => {
  const rounded = Array.from({ length: 9 }, (_, index) => Math.round((index * 12) / 8));
  assert.equal(overlaps(dateBoxes(672, 13, rounded)), true);
});

test('R-50 плашка перекрестья стоит по центру отметки и не выходит за свой отрезок', () => {
  assert.equal(pillStart(100, 18, 0, 200), 91);
  assert.equal(pillStart(4, 18, 0, 200), 0);
  assert.equal(pillStart(198, 18, 0, 200), 182);
  assert.equal(pillStart(-30, 56, -44, 900), -44);
});

test('подписи значений: короткий ряд — все точки, длинный — минимум, максимум и крайние', () => {
  const long = [4.8, 4.9, 4.6, 4.7, 5, 4.85, 4.75];
  assert.deepEqual(keyPoints(long, 5), [2, 4, 0, 6], 'экстремумы — первыми: при тесноте остаются они');
  assert.deepEqual([...keyPoints(long, 7)].sort(), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(keyPoints([null, null, 4.8, 5, 4.9, 4.7, null], 3), [5, 3, 2], 'крайние — с оценками; совпавшая с экстремумом не повторяется');
  assert.deepEqual(keyPoints([null, null, null, null], 3), []);
  assert.deepEqual(keyPoints([null, null, null, 4.8, 4.9, 4.7, 4.85], 5), [5, 4, 3, 6], 'порог — по шагам, а не по оценкам: поздняя раскатка на длинном графике');
  assert.equal(keyPoints([5, 5, 5, 5, 5], 3).length, 2, 'ровный ряд — только крайние');
});
