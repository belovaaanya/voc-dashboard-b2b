import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const MAIN = read('site/js/main.js');
const CSS = read('site/css/blocks/antidrivers.css');

function assertThreeStopHeatmap(css) {
  assert.match(css, /\.heatmap-cell--bad[^}]*background-color:[^;]*var\(--color-scale-bad\)/s);
  assert.match(css, /\.heatmap-cell--mid[^}]*background-color:[^;]*var\(--color-scale-mid\)/s);
  assert.match(css, /\.heatmap-cell--good[^}]*background-color:[^;]*var\(--color-scale-good\)/s);
}

test('ANTI-5 antidrivers SHOULD be a registered renderer', () => {
  assert.match(MAIN, /renderAntidrivers/);
  assert.match(MAIN, /id: 'antidrivers'.*modifier: 'card--antidrivers\b.*render: renderAntidrivers/);
});

test('ANTI-6 renderer SHOULD use the existing impact, dimension and timeseries contracts', () => {
  const source = read('site/js/blocks/antidrivers.js');
  assert.match(source, /rankAntidrivers/);
  assert.match(source, /buildHeatmap/);
  assert.match(source, /DIMENSIONS/);
  assert.match(source, /recommendedScale/);
  assert.doesNotMatch(source, /\.mark\b|toFixed|Intl\.|toLocaleString/);
});

test('ANTI-7 only supported antidriver dimensions SHOULD be exposed', () => {
  const source = read('site/js/blocks/antidrivers.js');
  for (const key of ['product', 'trigger', 'cp', 'domain']) assert.match(source, new RegExp(`'${key}'`));
  const configuredKeys = source.match(/DIMENSION_KEYS\s*=\s*\[([^\]]+)\]/)?.[1] ?? '';
  assert.doesNotMatch(configuredKeys, /role|Роли/i);
});

test('ANTI-8 ranking and heatmap SHOULD expose selected, hover and keyboard states', () => {
  const source = read('site/js/blocks/antidrivers.js');
  assert.match(source, /aria-selected/);
  assert.match(source, /antidriver-row/);
  assert.match(source, /heatmap-cell/);
  assert.match(source, /tabindex/);
  assert.match(source, /aria-expanded/);
  assert.match(source, /aria-controls/);
  assert.match(source, /aria-selected/);
  assert.match(source, /querySelector\('\.heatmap tr\.is-focused \.heatmap-cell'\)\?\.focus\(\)/);
  assert.match(CSS, /\.antidriver-row:hover/);
  assert.doesNotMatch(CSS, /\.heatmap-cell[^{]*\{[^}]*outline(-style|-width)?:\s*(none|0)\b/, 'фокус ячейки — общим кольцом :focus-visible каркаса');
  assert.match(read('site/css/shell.css'), /:focus-visible\s*\{[^}]*outline:\s*var\(--focus-ring\)/);
  assert.match(source, /plural\(cell\.mentions, \['упоминание', 'упоминания', 'упоминаний'\]\)/);
  assert.doesNotMatch(source, /cell\.mentions\)} оценок/);
});

test('ANTI-9 heatmap SHOULD use the three-stop palette and real overflow', () => {
  assertThreeStopHeatmap(CSS);
  assert.match(CSS, /\.heatmap-scroll\s*\{[^}]*overflow-x:\s*auto/s);
});

test('ANTI-9 positive control: guard MUST reject a heatmap without the middle stop', () => {
  const broken = CSS.replace('background-color: var(--color-scale-mid);', 'background-color: var(--color-scale-good);');
  assert.notEqual(broken, CSS);
  assert.throws(() => assertThreeStopHeatmap(broken));
});

test('ANTI-10 ranking MUST be the default first level required by V-29', () => {
  const source = read('site/js/blocks/antidrivers.js');
  assert.match(source, /selectedAntidriverView = 'ranking'/);
  assert.equal(/chart\.js|d3|highcharts|echarts/i.test(read('site/index.html')), false);
});

test('ANTI-11 heatmap SHOULD offer three highlight modes with no highlight by default', () => {
  const source = read('site/js/blocks/antidrivers.js');
  assert.match(source, /selectedHeatmapHighlight = HIGHLIGHT_NONE/);
  for (const label of ['Без подсветки', 'План', 'Damage']) assert.match(source, new RegExp(`label: '${label}'`));
  assert.match(source, /'Подсветка тепловой карты'/);
});

test('ANTI-12 plan highlight MUST take the corridor through planForSlice', () => {
  const source = read('site/js/blocks/antidrivers.js');
  assert.match(source, /planForSlice\(context\.reference\?\.plan/);
  assert.doesNotMatch(source, /reference\?\.plan\.find|plan\.min\s*[<>]/);
});

test('ANTI-13 highlighted cells MUST state the measured value besides color', () => {
  const source = read('site/js/blocks/antidrivers.js');
  assert.match(source, /heatmap-cell__detail/);
  assert.match(source, /ниже плана на/);
  assert.match(source, /выше плана на/);
  assert.match(source, /`damage \$\{shown\}`/);
});

/* Overlay-полоса macOS не видна до прокрутки (B-13), а прямоугольная ячейка — не pill макета (E-09) */
const heatmapLooksLikeFigma = (source, css, shell) => {
  assert.match(source, /'heatmap-scroll scroll-area'/);
  assert.match(shell, /\.scroll-area::-webkit-scrollbar\s*\{[^}]*height:\s*var\(--scrollbar-size\)/);
  assert.match(css, /\.heatmap-cell\s*\{[^}]*border-radius:\s*var\(--radius-pill\)/);
};

test('E-09 heatmap: pill-ячейки и своя полоса прокрутки', () => {
  heatmapLooksLikeFigma(read('site/js/blocks/antidrivers.js'), CSS, read('site/css/shell.css'));
});

test('E-09 positive control: overlay-полоса и прямоугольные ячейки ловятся', () => {
  const source = read('site/js/blocks/antidrivers.js');
  const shell = read('site/css/shell.css');
  assert.throws(() => heatmapLooksLikeFigma(source.replace(' scroll-area', ''), CSS, shell));
  assert.throws(() => heatmapLooksLikeFigma(source, CSS.replace(/(\.heatmap-cell\s*\{[^}]*)var\(--radius-pill\)/, '$1var(--radius-control)'), shell));
});

test('E-09 в режиме подсветки строка отклонения есть у каждой ячейки: pill одной высоты', () => {
  assert.match(read('site/js/blocks/antidrivers.js'), /if \(selectedHeatmapHighlight !== HIGHLIGHT_NONE\) node\.append\(element\('span', 'heatmap-cell__detail', caption\.detail \?\? '\\u00a0'\)\);/);
});
