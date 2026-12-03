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
const CHART_DRAWING = ['site/js/components/chart-timeline.js', 'site/js/components/compare-lines.js', 'site/js/core/chart-geometry.js', 'site/js/blocks/dynamics.js', 'site/js/components/sparkline.js'];

/* Стрелки и треугольники — символом, кодом, сущностью HTML и escape CSS или JS */
const ARROWS = /[\u2190-\u21FF\u25B2-\u25C5\u27F5-\u27FF\u2B00-\u2BFF]|&#(8[1-7]\d\d|x21[0-9a-f]{2});|&[lrud]arr;|\\(u\{?)?(21[0-9a-f]{2}|25b[2-9a-f]|27f[5-9a-f]|2b[0-9a-f]{2})\b/i;
/* Звезда в данных проходит через withStars; в стилях и разметке её не должно быть вовсе */
const STAR = /★|&#9733;|&#x2605;|\\2605\b/i;
const COMPONENT_CLASSES = 'delta|status-dot|tag|badge|legend-item|legend-list|sparkline';

const fontArrows = (source) => ARROWS.test(stripComments(source));
const fontStar = (source) => STAR.test(stripComments(source));
const ownIndicatorStyles = (css) => new RegExp(`\\.(${COMPONENT_CLASSES}|tone--[\\w-]+)(?![\\w-])|\\[\\s*class\\b`, 'i').test(stripComments(css));
const ownIndicatorMarkup = (source) => [
  /['"`](trend-dot|trend__\w+|chart-legend__key[\w-]*|[\w-]+-sparkline[\w-]*|[\w-]+__tag|[\w-]+__dot|badge--\w+)\b/,
  new RegExp(`['"\`][^'"\`\\n]*(?<![\\w/.{-])(${COMPONENT_CLASSES})(?![\\w.}-])[^'"\`\\n]*['"\`]`),
  /__['"`]\s*\+|\+\s*['"`]__|\}__(dot|tag|badge|key)\b/,
  /\.style\.(background|color|borderColor)\b|['"`]--tone['"`]/,
].some((pattern) => pattern.test(stripComments(source)));
const ownLineDrawing = (source) => /\b(linePaths|plotPoints|areaPaths)\(|['"`]polyline['"`]/.test(stripComments(source));
const ownToneShare = (css) => /color-mix\([^;]*\)\s+\d+(\.\d+)?%|(^|[;{\s])(stop-|fill-|stroke-)?opacity\s*:\s*(0?\.\d+|[1-9]\d?(\.\d+)?%)/m.test(stripComments(css));

test('C-04/C-05 guard читает скрипты и стили, у каждого компонента свой модуль', () => {
  assert.ok(SCRIPTS.length > 10 && STYLES.length > 5, `скриптов ${SCRIPTS.length}, стилей ${STYLES.length}`);
  for (const path of COMPONENT_SCRIPTS) assert.match(read(path), /^export function \w+/m, path);
});

test('C-04 стрелки — иконки icons.js, а не символы шрифта: в подмножестве Manrope их нет', () => {
  for (const path of [...listed('site/js/', /\.m?js$/), ...listed('site/css/', /\.css$/), 'site/index.html']) {
    assert.equal(fontArrows(read(path)), false, path);
  }
  for (const path of [...listed('site/css/', /\.css$/), 'site/index.html']) assert.equal(fontStar(read(path)), false, path);
});

test('C-04 доли тона в стилях блоков — токены --tone-*, а не свои проценты', () => {
  for (const path of STYLES) assert.equal(ownToneShare(read(path)), false, path);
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
  assert.equal(ownIndicatorStyles('.source-note { color: red } .heatmap-legend { gap: 0 } .delta-row { gap: 0 }'), false);
  for (const source of ["element('span', 'insight-row__dot')", "element('span', `verbatim-card__tag`)", "svgNode('svg', 'antidriver-sparkline')", "element('span', 'badge--in')"]) {
    assert.equal(ownIndicatorMarkup(source), true, source);
  }
  assert.equal(ownLineDrawing('for (const d of linePaths(points)) svg.append(d);'), true);
});

test('C-04/C-05 positive control: обходы guard индикаторов обязаны быть пойманы', () => {
  const arrows = ["'↗'", "'&#8599;'", "'&rarr;'", "content: '\\2197'", "'▲'", "'⟶'", "'\\u2197'"];
  for (const source of arrows) assert.equal(fontArrows(source), true, source);
  assert.equal(fontArrows("import { delta } from './components/delta.js'; const x = '\\u0020';"), false);
  for (const css of ["content: '★'", 'content: "\\2605"']) assert.equal(fontStar(css), true, css);

  const styles = ['.x.badge { color: red }', '&.tag { padding: 0 }', '[class*="tone--"] { color: red }', '.row .legend-list { gap: 0 }'];
  for (const css of styles) assert.equal(ownIndicatorStyles(css), true, css);

  const markup = [
    "element('span', 'badge tone--negative', text)",
    "element('span', `tag tone--${tone}`)",
    "svgNode('svg', 'sparkline tone--positive')",
    "element('span', `${base}__dot`)",
    "element('span', 'insight-row__' + 'dot')",
    "node.style.background = 'red'",
    "node.style.setProperty('--tone', 'red')",
  ];
  for (const source of markup) assert.equal(ownIndicatorMarkup(source), true, source);
  assert.equal(ownIndicatorMarkup("import { delta } from '../components/delta.js'; element('div', 'summary-row tone--positive');"), false);
  assert.equal(ownIndicatorMarkup('const text = `${value}, ${delta} к среднему`;'), false);

  for (const source of ["svgNode('polyline', null)", 'areaPaths(points, 0)']) assert.equal(ownLineDrawing(source), true, source);
  assert.equal(ownToneShare('.x { background: color-mix(in srgb, var(--tone) 12%, transparent); }'), true);
  assert.equal(ownToneShare('.x { background: color-mix(in srgb, var(--tone) var(--tone-tint), transparent); }'), false);
  for (const literal of ['.x { opacity: 0.12; }', '.x { stop-opacity: .4 }', '.x{fill-opacity:40%}']) assert.equal(ownToneShare(literal), true, literal);
  for (const lawful of ['.x { opacity: 0; }', '.x { stop-opacity: 1 }', '.x { opacity: var(--chart-volume-opacity); }']) assert.equal(ownToneShare(lawful), false, lawful);
});

/* Одноимённые тоны: позднее правило молча перебивает раннее — так «В плане» стал цветом рамки */
test('C-04 each tone class SHOULD be declared once in components/indicators.css', () => {
  const css = readFileSync(new URL('../site/css/components/indicators.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const tones = [...css.matchAll(/^\.(tone--[\w-]+)\s*\{/gm)].map(([, name]) => name);
  assert.ok(tones.length > 5, `тонов ${tones.length}`);
  assert.deepEqual(tones.filter((name, index) => tones.indexOf(name) !== index), []);
});
