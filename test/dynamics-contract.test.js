import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const MAIN = read('site/js/main.js');
const DYNAMICS = read('site/js/blocks/dynamics.js');
const CSS = read('site/css/blocks/dynamics.css');
const HTML = read('site/index.html');
/* J-15: линия с планом — один путь с вертикальным градиентом красный → серый → зелёный, а не участки со сменой тона скачком */
function zonedLine(source, css) {
  assert.match(source, /'chart-line chart-line--zones', stroked\(ids\.zones\)/);
  assert.match(source, /gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0, y1: 0, y2: plot\.height/);
  assert.doesNotMatch(source, /chart-line--(above|in-plan|below)/);
  /* J-71: коридор — свой токен линии, в тёмной теме это `--color-neutral`, в светлой почти чёрный */
  for (const [zone, tone] of [['above', 'color-positive'], ['in-plan', 'chart-line-neutral'], ['below', 'color-negative']]) {
    assert.match(css, new RegExp(`\\.chart-zones__stop--${zone}\\s*\\{[^}]*stop-color:\\s*var\\(--${tone}\\)`, 's'));
  }
}

test('J-15 positive control: линия участками с clip-масками или без серого в коридоре ловится', () => {
  assert.throws(() => zonedLine(DYNAMICS.replace("'chart-line chart-line--zones', stroked(ids.zones)", "'chart-line chart-line--above', clipped(ids.above)"), CSS));
  assert.throws(() => zonedLine(DYNAMICS, CSS.replace(/(\.chart-zones__stop--in-plan \{[^}]*?)var\(--chart-line-neutral\)/, '$1var(--color-positive)')));
});

const previousLineIsDotted = (css) => assert.match(css, /\.chart-line--previous\s*\{[^}]*stroke-dasharray/s);

test('DYN-1 Dynamics VOC SHOULD be a registered block renderer', () => {
  assert.match(MAIN, /import \{ renderDynamics \} from '\.\/blocks\/dynamics\.js';/);
  assert.match(MAIN, /id: 'dynamics'.*modifier: 'card--dynamics\b.*render: renderDynamics/);
});

test('DYN-3 renderer SHOULD consume core series and plan functions instead of rating marks', () => {
  assert.match(DYNAMICS, /from '\.\.\/core\/timeseries\.js'/);
  assert.match(DYNAMICS, /from '\.\.\/core\/chart-geometry\.js'/);
  assert.match(DYNAMICS, /planFor/);
  assert.doesNotMatch(DYNAMICS, /\.mark\b|toFixed|Intl\.|toLocaleString/);
});

test('DYN-4/DYN-5 chart SHOULD use clipped own-SVG paths and a dotted previous line', () => {
  assert.match(DYNAMICS, /import \{ element, svgNode \} from '\.\.\/ui\/dom\.js'/);
  assert.match(DYNAMICS, /clipPath/);
  assert.match(DYNAMICS, /'chart-series', \{ 'clip-path'/);
  assert.match(DYNAMICS, /'chart-marks', \{ 'clip-path'/);
  zonedLine(DYNAMICS, CSS);
  previousLineIsDotted(CSS);
  assert.equal(/chart\.js|d3|highcharts|echarts/i.test(HTML), false);
});

test('DYN-5 positive control: a solid previous line MUST fail the visual contract', () => {
  const broken = CSS.replace(/(\.chart-line--previous \{[^}]*?)\s*stroke-dasharray:\s*[^;]+;/, '$1');
  assert.notEqual(broken, CSS);
  assert.throws(() => previousLineIsDotted(broken));
});

test('DYN-6 count layer SHOULD always be shown, without a toggle (J-86)', () => {
  assert.doesNotMatch(DYNAMICS, /showCounts/);
  assert.match(DYNAMICS, /chart-bars/);
  assert.match(CSS, /\.chart-toggle:hover/);
});

test('DYN-7 scale tabs SHOULD expose all Figma labels and selected state', () => {
  assert.match(DYNAMICS, /SCALE_OPTIONS/);
  assert.match(DYNAMICS, /segmented\(\{\s*label: 'Масштаб графика',\s*options: SCALE_OPTIONS/);
});

test('DYN-9 points SHOULD expose hover and keyboard tooltip interactions', () => {
  assert.match(DYNAMICS, /setAttribute\('tabindex', '0'\)/);
  assert.match(DYNAMICS, /mouseenter/);
  assert.match(DYNAMICS, /focus/);
  assert.match(DYNAMICS, /aria-label/);
  assert.match(DYNAMICS, /chart-tooltip/);
  assert.match(DYNAMICS, /chart-point-label/);
});

test('J-104 tooltip SHOULD stand at the date axis beside the point, flipping left without room', () => {
  const body = DYNAMICS.slice(DYNAMICS.indexOf('function showTooltip'), DYNAMICS.indexOf('function pointTone'));
  assert.match(body, /'--tooltip-y', `\$\{plot\.y \+ plot\.height\}px`/);
  assert.doesNotMatch(body, /plot\.y \+ point\.y/, 'по высоте подсказка от точки не зависит');
  assert.match(body, /toggle\('chart-tooltip--left', tooltip\.getBoundingClientRect\(\)\.right > stage\.right\)/);
  assert.match(CSS, /\.chart-tooltip--left\s*\{[^}]*translate\(-100%, -100%\)/s);
});

test('DYN-10 series legend SHOULD stay in the right-hand Figma group', () => {
  assert.match(CSS, /\.chart-legend\s*\{[^}]*justify-content:\s*flex-end/s);
  assert.match(CSS, /\.chart-toggle\s*\{[^}]*margin-inline-end:\s*auto/s);
});

/* Интервал выбирается наведением на его вертикаль, а не только на кружок точки */
const hoversByColumn = (source) => {
  assert.match(source, /svgNode\('rect', 'chart-point-hit', \{ x: left, y: -MARGIN\.top, width: right - left, height: plot\.height \+ MARGIN\.top \}\)/);
  assert.doesNotMatch(source, /chart-crosshair|chart-guide/);
};

test('DYN-11 мишень точки — столбец во всю высоту графика с компактной подсказкой', () => {
  hoversByColumn(DYNAMICS);
});

test('DYN-11 positive control: круглая мишень у точки ловится', () => {
  assert.throws(() => hoversByColumn(DYNAMICS.replace(/svgNode\('rect', 'chart-point-hit'[^\n]*/, "svgNode('circle', 'chart-point-hit', { cx: point.x, cy: point.y, r: 10 });")));
});

const leaveReturnsToFocus = (source) => {
  assert.match(source, /reveals\.set\(circle, reveal\)/);
  assert.match(source, /const focused = reveals\.get\(document\.activeElement\);\s*if \(focused\) \{\s*focused\(\);/);
};

test('DYN-12 уход мыши возвращает подсказку точке с фокусом', () => {
  leaveReturnsToFocus(DYNAMICS);
});

test('DYN-12 positive control: hide, гасящий подсказку при фокусе на другой точке, ловится', () => {
  assert.throws(() => leaveReturnsToFocus(DYNAMICS.replace(/const focused = reveals\.get\(document\.activeElement\);\s*if \(focused\) \{\s*focused\(\);\s*return;\s*\}/, 'if (document.activeElement === circle) return;')));
});

/* J-15: зелёный сверху, серый в коридоре, красный снизу; переход по центру границы, тон полностью набран в ZONE_FADE / 2 от неё */
function zoneOrder(stops, top, bottom, height) {
  assert.deepEqual(stops.map(({ zone }) => zone), ['above', 'in-plan', 'in-plan', 'below']);
  stops.reduce((previous, { offset }) => (assert.ok(offset >= previous && offset <= 1, `offset ${offset}`), offset), 0);
  assert.ok(stops[0].offset < top / height && stops[1].offset > top / height, 'переход зелёного по центру верхней границы');
  assert.ok(stops[2].offset < bottom / height && stops[3].offset > bottom / height, 'переход красного по центру нижней границы');
  assert.ok((top - stops[0].offset * height) <= 8 && (stops[3].offset * height - bottom) <= 8, 'тон зоны набран рядом с границей');
}

test('J-15 стопы линии: порядок зон, монотонность и переход у самой границы коридора', async () => {
  const { zoneStops } = await import('../site/js/blocks/dynamics.js');
  zoneOrder(zoneStops(80, 120, 200), 80, 120, 200);
  zoneOrder(zoneStops(80, 84, 200), 80, 84, 200);
  assert.deepEqual(zoneStops(-50, 300, 200).map(({ offset }) => offset), [0, 0, 1, 1], 'коридор шире области — стопы на краях');
  assert.ok(zoneStops(10, 20, 0).every(({ offset }) => offset === 0), 'нулевая высота без NaN');
});

test('J-15 positive control: перевёрнутые зоны и переход за коридором ловятся', async () => {
  const { zoneStops } = await import('../site/js/blocks/dynamics.js');
  const inverted = zoneStops(80, 120, 200).map((stop, index, all) => ({ ...stop, zone: all[all.length - 1 - index].zone }));
  assert.throws(() => zoneOrder(inverted, 80, 120, 200));
  const outside = [{ offset: 52 / 200, zone: 'above' }, { offset: 80 / 200, zone: 'in-plan' }, { offset: 120 / 200, zone: 'in-plan' }, { offset: 148 / 200, zone: 'below' }];
  assert.throws(() => zoneOrder(outside, 80, 120, 200));
});

test('J-181 ручной масштаб графика помнится вместе с периодом и уступает автоматическому на новом', () => {
  assert.match(DYNAMICS, /selectedScale = \{ scale: value, from: context\.period\.from, to: context\.period\.to \}/);
  assert.match(DYNAMICS, /selectedScale\?\.from === period\.from && selectedScale\?\.to === period\.to \? selectedScale\.scale : recommendedScale\(period\)/);
  assert.doesNotMatch(DYNAMICS, /selectedScale \?\?/);
});
