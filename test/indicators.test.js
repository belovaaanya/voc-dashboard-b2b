/**
 * Индикаторы, легенда и sparkline (C-04, C-05): по одному модулю на компонент, блоки собирают их
 * только этими модулями, стрелки и звезда — иконки, а не символы шрифта.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const listed = (dir, pattern) => readdirSync(new URL(dir, root), { recursive: true })
  .filter((file) => pattern.test(file))
  .map((file) => `${dir}${file}`);
const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const COMPONENTS = ['delta', 'status-dot', 'tag', 'badge', 'legend', 'sparkline'];
const COMPONENT_SCRIPTS = COMPONENTS.map((name) => `site/js/components/${name}.js`);
const COMPONENT_STYLES = ['site/css/components/indicators.css', 'site/css/components/legend.css', 'site/css/components/sparkline.css'];
const SCRIPTS = listed('site/js/', /\.m?js$/).filter((path) => !COMPONENT_SCRIPTS.includes(path));
const STYLES = listed('site/css/', /\.css$/).filter((path) => !COMPONENT_STYLES.includes(path));
const CHART_DRAWING = ['site/js/chart-geometry.js', 'site/js/blocks/dynamics.js', 'site/js/components/sparkline.js'];

const fontArrows = (source) => /[↗↘↙↖→←↑↓]/.test(stripComments(source));
const ownIndicatorStyles = (css) => /(^|[\s,>+~(}])\.(delta|status-dot|tag|badge|legend-item|sparkline|tone--[\w-]+)(?![\w-])/m.test(stripComments(css));
const ownIndicatorMarkup = (source) => /['"`](trend-dot|trend__\w+|chart-legend__key[\w-]*|[\w-]+-sparkline[\w-]*|[\w-]+__tag|[\w-]+__dot|badge--\w+)\b/.test(stripComments(source));
const ownLineDrawing = (source) => /\b(linePaths|plotPoints)\(/.test(stripComments(source));

test('C-04/C-05 guard читает скрипты и стили, у каждого компонента свой модуль', () => {
  assert.ok(SCRIPTS.length > 10 && STYLES.length > 5, `скриптов ${SCRIPTS.length}, стилей ${STYLES.length}`);
  for (const path of COMPONENT_SCRIPTS) assert.match(read(path), /^export function \w+/m, path);
});

test('C-04 стрелки — иконки icons.js, а не символы шрифта: в подмножестве Manrope их нет', () => {
  for (const path of [...listed('site/js/', /\.m?js$/), ...listed('site/css/', /\.css$/), 'site/index.html']) {
    assert.equal(fontArrows(read(path)), false, path);
  }
});

test('C-04/C-05 стили индикаторов, легенды и sparkline живут только в components/', () => {
  for (const path of STYLES) assert.equal(ownIndicatorStyles(read(path)), false, path);
});

test('C-04/C-05 блоки не собирают свои точки, теги, бейджи, ключи легенды и sparkline', () => {
  for (const path of SCRIPTS) assert.equal(ownIndicatorMarkup(read(path)), false, path);
  for (const path of SCRIPTS.filter((file) => !CHART_DRAWING.includes(file))) assert.equal(ownLineDrawing(read(path)), false, path);
});

test('C-04/C-05 positive control: свой индикатор в любой записи обязан быть пойман', () => {
  assert.equal(fontArrows("element('span', 'trend__arrow', '↗')"), true);
  assert.equal(fontArrows('/* стрелка → в комментарии */'), false);
  for (const css of ['.badge { color: red }', '.card .tag { padding: 0 }', '.tone--heat-x { --tone: red }', '.x,.status-dot { width: 0 }']) {
    assert.equal(ownIndicatorStyles(css), true, css);
  }
  assert.equal(ownIndicatorStyles('.source-badge { color: red } .heatmap-legend { gap: 0 } .delta-row { gap: 0 }'), false);
  for (const source of ["element('span', 'insight-row__dot')", "element('span', `verbatim-card__tag`)", "svgNode('svg', 'antidriver-sparkline')", "element('span', 'badge--in')"]) {
    assert.equal(ownIndicatorMarkup(source), true, source);
  }
  assert.equal(ownLineDrawing('for (const d of linePaths(points)) svg.append(d);'), true);
});
