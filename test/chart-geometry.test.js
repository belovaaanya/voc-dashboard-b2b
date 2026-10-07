import { test } from 'node:test';
import assert from 'node:assert/strict';

import { areaPaths, chartDomain, gapPaths, labelOrder, linePaths, plotPoints } from '../site/js/chart-geometry.js';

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
