import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const MAIN = read('site/js/main.js');
const CSS = read('site/css/blocks/antidrivers.css');

/* «План»: красный ниже, зелёный выше, в коридоре — серая нейтральная ячейка без своего тона (R-16) */
function assertPlanPalette(css) {
  assert.match(css, /\.heatmap-cell--bad[^}]*background-color:[^;]*var\(--color-scale-bad\)/s);
  assert.match(css, /\.heatmap-cell--neutral\s*\{[^}]*background-color:\s*var\(--color-heat-neutral\)/s);
  assert.match(css, /\.heatmap-cell--good[^}]*background-color:[^;]*var\(--color-scale-good\)/s);
  assert.doesNotMatch(css, /--color-scale-mid|heatmap-cell--mid/);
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

/* Ячейка доступна с клавиатуры, подсказка открывается наведением и фокусом и гаснет без них (R-18) */
function interactionOffences(source) {
  const required = [
    ['keyboard', "node.setAttribute('tabindex', '0')"],
    ['hover shows', "addEventListener('pointerenter', show)"],
    ['focus shows', "addEventListener('focus', show)"],
    ['leave hides', "addEventListener('pointerleave', hide)"],
    ['blur hides', "addEventListener('blur', hide)"],
    ['scroll follows focus', "scroll.addEventListener('scroll'"],
    ['hidden corner title', "corner.append(element('span', 'visually-hidden', 'Элемент'))"],
  ];
  return required.filter(([, token]) => !source.includes(token)).map(([name]) => name);
}

/* Обводка цвета тона (R-17): наведение — рамкой, фокус — кольцом каркаса своего цвета */
function ringOffences(css) {
  return [
    [/\.heatmap-cell--bad:hover\s*\{[^}]*--cell-ring:\s*var\(--color-negative\)/, 'red hover'],
    [/\.heatmap-cell--good:hover\s*\{[^}]*--cell-ring:\s*var\(--color-positive\)/, 'green hover'],
    [/\.heatmap-cell--bad:focus-visible\s*\{[^}]*outline-color:\s*var\(--color-negative\)/, 'red focus'],
    [/\.heatmap-cell--good:focus-visible\s*\{[^}]*outline-color:\s*var\(--color-positive\)/, 'green focus'],
  ].filter(([pattern]) => !pattern.test(css)).map(([, name]) => name);
}

test('ANTI-8 heatmap SHOULD expose keyboard, hover and tooltip states', () => {
  assert.deepEqual(interactionOffences(read('site/js/blocks/antidrivers.js')), []);
  assert.deepEqual(ringOffences(CSS), []);
  assert.doesNotMatch(CSS, /\.heatmap-cell[^{]*\{[^}]*outline(-style|-width)?:\s*(none|0)\b/, 'фокус ячейки — кольцом каркаса');
  assert.match(read('site/css/shell.css'), /:focus-visible\s*\{[^}]*outline:\s*var\(--focus-ring\)/);
});

test('ANTI-8 positive control: an inert cell and a white ring are caught', () => {
  assert.equal(interactionOffences("element('span', 'heatmap-cell')").length, 7);
  assert.deepEqual(ringOffences(CSS.replaceAll('var(--color-negative)', 'var(--color-text-strong)')), ['red hover', 'red focus']);
});

test('ANTI-9 heatmap SHOULD use the plan palette and real overflow', () => {
  assertPlanPalette(CSS);
  assert.match(CSS, /\.heatmap-scroll\s*\{[^}]*overflow-x:\s*auto/s);
});

test('ANTI-9 positive control: guard MUST reject an amber middle stop', () => {
  const broken = CSS.replace('.heatmap-cell--neutral {', '.heatmap-cell--mid {');
  assert.notEqual(broken, CSS);
  assert.throws(() => assertPlanPalette(broken));
});

test('ANTI-10 heatmap MUST be the only view: no ranking toggle (R-14)', () => {
  const offences = (source) => [/'Вид антидрайверов'/, /rankingView/, /antidriver-row/].filter((pattern) => pattern.test(source));
  assert.deepEqual(offences(read('site/js/blocks/antidrivers.js')), []);
  assert.equal(offences("segmented({ label: 'Вид антидрайверов' })").length, 1, 'positive control');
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

/* В ячейке только VOC; оценки и отклонение — в подсказке и в имени для screen reader (R-18) */
const cellCarriesOnlyVoc = (source) => {
  assert.doesNotMatch(source, /heatmap-cell__detail/);
  assert.match(source, /`VOC \$\{value\}`/);
  assert.match(source, /plural\(cell\.mentions, \['оценка', 'оценки', 'оценок'\]\)/);
  assert.match(source, /`Дельта к плану \$\{shown\}`/);
  assert.match(source, /`Damage \$\{shown\}`/);
  assert.match(source, /ниже плана на/);
  assert.match(source, /выше плана на/);
  assert.match(source, /'aria-label', `\$\{label\}, \$\{interval\}: \$\{facts\.join/);
};

test('ANTI-13 highlighted cells MUST show only VOC and state the rest in the tooltip', () => {
  cellCarriesOnlyVoc(read('site/js/blocks/antidrivers.js'));
});

test('ANTI-13 positive control: a deviation line inside the cell is caught', () => {
  assert.throws(() => cellCarriesOnlyVoc(`${read('site/js/blocks/antidrivers.js')} element('span', 'heatmap-cell__detail')`));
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
