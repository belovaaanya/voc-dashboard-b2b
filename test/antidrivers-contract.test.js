import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const MAIN = read('site/js/main.js');
const CSS = read('site/css/blocks/antidrivers.css');
const CELL_CSS = read('site/css/components/heat-cell.css');

/* «План»: красный ниже, зелёный выше, в коридоре — базовая нейтральная поверхность; тон — pill градиента с радиусом по силе (J-15) */
function assertPlanPalette(css) {
  assert.match(css, /\.heatmap-cell--bad\s*\{[^}]*--tone:\s*var\(--color-negative\)/s);
  assert.match(css, /\.heatmap-cell--good\s*\{[^}]*--tone:\s*var\(--color-positive\)/s);
  assert.match(css, /\.heatmap-cell--bad,\s*\.heatmap-cell--good\s*\{[^}]*--pill-rx:[^;]*var\(--heat-strength[^}]*background:\s*var\(--tone-pill\)/s);
  assert.doesNotMatch(css, /\.heatmap-cell--neutral\s*\{[^}]*background:|\.heatmap-cell--neutral\s*\{[^}]*--cell-rim:/s);
  assert.doesNotMatch(css, /--color-scale-mid|heatmap-cell--mid/);
}

test('ANTI-5 antidrivers SHOULD be a registered renderer', () => {
  assert.match(MAIN, /renderAntidrivers/);
  assert.match(MAIN, /id: 'antidrivers'.*modifier: 'card--antidrivers\b.*render: renderAntidrivers/);
});

test('J-11 renderer SHOULD use frequency, dimension and timeseries contracts', () => {
  const source = read('site/js/blocks/antidrivers.js');
  assert.match(source, /frequentElements/);
  assert.doesNotMatch(source, /rankAntidrivers|ranking\.delta|comparisonUnavailable/);
  assert.match(source, /buildHeatmap/);
  assert.match(source, /DIMENSIONS/);
  assert.match(source, /groupStep\(null, viewContext\.period, context\.analyst\)/);
  assert.doesNotMatch(source, /\.mark\b|toFixed|Intl\.|toLocaleString/);
});

/* Разрезы по перечню заказчика: `Триггеры`, `Продукты`; дирекция скрыта (J-31); `ДКО` переехал в «Топ проблем» (J-128) */
function cutOffences(source) {
  const configuredKeys = source.match(/DIMENSION_KEYS\s*=\s*\[([^\]]+)\]/)?.[1] ?? '';
  const offences = [];
  if (configuredKeys.replace(/\s/g, '') !== "'trigger','product'") offences.push('order');
  if (/domain|ФО|role|Роли/i.test(configuredKeys)) offences.push('extra cut');
  if (/CATEGORY_CUT/.test(source)) offences.push('ДКО back');
  return offences;
}

test('ANTI-7 only supported antidriver dimensions SHOULD be exposed in order (R-48)', () => {
  assert.deepEqual(cutOffences(read('site/js/blocks/antidrivers.js')), []);
  assert.match(read('site/js/core/verbatim.js'), /CATEGORY_CUT\.values\(row, reference\)/, 'ДКО топа — тем же расчётом, что был у антидрайверов');
});

test('ANTI-7 positive control: ФО back in the cuts and a reordered list are caught', () => {
  const source = read('site/js/blocks/antidrivers.js');
  const withDomain = source.replace("'trigger', 'product']", "'trigger', 'product', 'domain']");
  assert.notEqual(withDomain, source);
  assert.deepEqual(cutOffences(withDomain), ['order', 'extra cut']);
  assert.deepEqual(cutOffences(source.replace("'trigger', 'product']", "'product', 'trigger']")), ['order']);
  const withDirection = source.replace("'trigger', 'product']", "'trigger', 'product', 'cp']");
  assert.notEqual(withDirection, source);
  assert.deepEqual(cutOffences(withDirection), ['order']);
  assert.deepEqual(cutOffences(`${source}\nconst cuts = [...dimensions, CATEGORY_CUT];`), ['ДКО back']);
});

/* Подпись строки — одна строка с многоточием, полная — в подсказке, имя строки то же (R-47); одинаковое начало — обрезка посередине */
function labelOffences(source, css) {
  const rule = css.match(/\.heatmap__row-label\s*\{([^}]*)\}/)?.[1] ?? '';
  return [
    [/white-space:\s*nowrap/.test(rule), 'nowrap'],
    [/overflow:\s*hidden/.test(rule), 'overflow'],
    [/text-overflow:\s*ellipsis/.test(rule), 'ellipsis'],
    [/max-width:\s*calc\(var\(--heatmap-row-title-width\)/.test(rule), 'fixed width'],
    [/withOverflowTitle\(element\('span', 'heatmap__row-label'/.test(source), 'tooltip'],
    [/cutSameStarts\(view\);/.test(source), 'middle cut'],
  ].filter(([ok]) => !ok).map(([, name]) => name);
}

test('ANTI-14 row label SHOULD stay on one line, cut in the middle when starts collide, full name in a tooltip', () => {
  assert.deepEqual(labelOffences(read('site/js/blocks/antidrivers.js'), CSS), []);
  assert.match(read('tools/visual_audit.mjs'), /\.heatmap__row-label:has\(> \[title\]\)/);
});

test('ANTI-14 positive control: a wrapping label, a label without tooltip and no middle cut are caught', () => {
  const source = read('site/js/blocks/antidrivers.js');
  assert.deepEqual(labelOffences(source, CSS.replace('white-space: nowrap;', 'white-space: normal;')), ['nowrap']);
  assert.deepEqual(labelOffences(source.replaceAll('withOverflowTitle(element', '(element'), CSS), ['tooltip']);
  assert.deepEqual(labelOffences(source.replace('cutSameStarts(view);', ''), CSS), ['middle cut']);
});

/* Ячейка доступна с клавиатуры, подсказка открывается наведением и фокусом и гаснет без них (R-18) */
function interactionOffences(source) {
  const required = [
    /* J-128: ячейка — кнопка выбора: фокус с клавиатуры и Enter / Space без своего tabindex */
    ['keyboard', "const node = heatCell({ clickable: true"],
    ['hover shows', "addEventListener('pointerenter', show)"],
    ['focus shows', "addEventListener('focus', show)"],
    ['leave hides', "addEventListener('pointerleave', hide)"],
    ['blur hides', "addEventListener('blur', hide)"],
    ['scroll follows focus', "scroll.addEventListener('scroll'"],
    ['hidden corner title', "corner.append(element('span', 'visually-hidden', isVersionCut() ? 'Версия' : 'Элемент'))"],
  ];
  return required.filter(([, token]) => !source.includes(token)).map(([name]) => name);
}

/* Обводка цвета тона (R-17): наведение — рамкой, фокус — кольцом каркаса своего цвета */
function ringOffences(css) {
  return [
    [/\.heatmap-cell--bad:hover\s*\{[^}]*--cell-ring:\s*var\(--color-negative\)/, 'red hover'],
    [/\.heatmap-cell--good:hover\s*\{[^}]*--cell-ring:\s*var\(--color-positive\)/, 'green hover'],
    /* J-69: кольцо фокуса — цветом текста тона: в тёмной теме это тот же тон, в светлой — тёмнее, иначе на белом не видно */
    [/\.heatmap-cell--bad:focus-visible\s*\{[^}]*outline-color:\s*var\(--color-negative-ink\)/, 'red focus'],
    [/\.heatmap-cell--good:focus-visible\s*\{[^}]*outline-color:\s*var\(--color-positive-ink\)/, 'green focus'],
  ].filter(([pattern]) => !pattern.test(css)).map(([, name]) => name);
}

test('ANTI-8 heatmap SHOULD expose keyboard, hover and tooltip states', () => {
  assert.deepEqual(interactionOffences(read('site/js/blocks/antidrivers.js')), []);
  assert.deepEqual(ringOffences(CELL_CSS), []);
  assert.doesNotMatch(CSS + CELL_CSS, /\.heatmap-cell[^{]*\{[^}]*outline(-style|-width)?:\s*(none|0)\b/, 'фокус ячейки — кольцом каркаса');
  assert.match(read('site/css/shell.css'), /:focus-visible\s*\{[^}]*outline:\s*var\(--focus-ring\)/);
});

test('ANTI-8 positive control: an inert cell and a white ring are caught', () => {
  assert.equal(interactionOffences("element('span', 'heatmap-cell')").length, 7);
  assert.deepEqual(ringOffences(CELL_CSS.replaceAll('var(--color-negative)', 'var(--color-text-strong)').replaceAll('var(--color-negative-ink)', 'var(--color-text-strong)')), ['red hover', 'red focus']);
});

test('ANTI-9 heatmap SHOULD use the plan palette and real overflow', () => {
  assertPlanPalette(CELL_CSS);
  assert.match(read('site/css/components/indicators.css'), /\.h-scroll\s*\{[^}]*overflow-x:\s*auto/s);
  assert.match(read('site/js/blocks/antidrivers.js'), /hScroll\(table, \{ className: 'heatmap-scroll'/);
});

test('ANTI-9 positive control: guard MUST reject a separate in-plan fill and a flat fill without intensity', () => {
  const broken = `${CELL_CSS} .heatmap-cell--neutral { background: var(--color-heat-neutral); }`;
  assert.notEqual(broken, CELL_CSS);
  assert.throws(() => assertPlanPalette(broken));
  const flat = CELL_CSS.replace(/--pill-rx:[^;]+;/, '');
  assert.notEqual(flat, CELL_CSS);
  assert.throws(() => assertPlanPalette(flat));
});

test('ANTI-10 heatmap MUST be the only view: no ranking toggle (R-14)', () => {
  const offences = (source) => [/'Вид антидрайверов'/, /rankingView/, /antidriver-row/].filter((pattern) => pattern.test(source));
  assert.deepEqual(offences(read('site/js/blocks/antidrivers.js')), []);
  assert.equal(offences("segmented({ label: 'Вид антидрайверов' })").length, 1, 'positive control');
  assert.equal(/chart\.js|d3|highcharts|echarts/i.test(read('site/index.html')), false);
});

test('ANTI-11 heatmap SHOULD offer the cut\'s highlight modes, «План» by default and no «Без подсветки» (J-38)', () => {
  const source = read('site/js/blocks/antidrivers.js');
  assert.match(source, /selectedHeatmapHighlight = HIGHLIGHT_PLAN/);
  assert.doesNotMatch(source, /Без подсветки/);
  /* J-128: без ДКО у всех разрезов одни режимы; J-135: «План», «Урон» и «Влияние» */
  assert.doesNotMatch(source, /HIGHLIGHT_FREQUENCY|HIGHLIGHT_SHARE/);
  for (const [mode, label] of [['PLAN', 'План'], ['DAMAGE', 'Урон'], ['INFLUENCE', 'Влияние']]) {
    assert.match(source, new RegExp(`\\[HIGHLIGHT_${mode}\\]: \\{\\s*label: '${label}'`));
  }
  assert.match(source, /options: highlightModes\(selectedAntidriverDimension\)/);
  assert.match(source, /selectedHeatmapHighlight = highlightFor\(selectedAntidriverDimension, selectedHeatmapHighlight\)/);
  assert.match(source, /'Подсветка тепловой карты'/);
});

test('ANTI-12 plan highlight MUST take the corridor through planFor', () => {
  const source = read('site/js/blocks/antidrivers.js');
  assert.match(source, /planFor\(context\.reference\?\.plan/);
  assert.doesNotMatch(source, /reference\?\.plan\.find|plan\.min\s*[<>]/);
});

/* В ячейке только VOC; оценки и отклонение — в подсказке и в имени для screen reader (R-18) */
const cellCarriesOnlyVoc = (source) => {
  assert.doesNotMatch(source, /heatmap-cell__detail/);
  assert.match(source, /`VOC \$\{value\}`/);
  assert.match(source, /counted\(cell\.mentions, \['оценка', 'оценки', 'оценок'\]\)/);
  assert.match(source, /`Дельта к плану \$\{shown\}`/);
  assert.match(source, /`Урон \$\{shown\}`/);
  assert.match(source, /ниже плана на/);
  assert.match(source, /выше плана на/);
  assert.match(source, /'aria-label', `\$\{label\}, \$\{interval\}: \$\{facts\.spoken\.filter\(Boolean\)\.join/);
};

test('ANTI-13 highlighted cells MUST show only VOC and state the rest in the tooltip', () => {
  cellCarriesOnlyVoc(read('site/js/blocks/antidrivers.js'));
});

test('ANTI-13 positive control: a deviation line inside the cell is caught', () => {
  assert.throws(() => cellCarriesOnlyVoc(`${read('site/js/blocks/antidrivers.js')} element('span', 'heatmap-cell__detail')`));
});

/* Overlay-полоса macOS не видна до прокрутки (B-13), а прямоугольная ячейка — не pill макета (E-09) */
const heatmapLooksLikeFigma = (source, css, shell) => {
  /* Прокрутка — общий hScroll: он и даёт класс scroll-area */
  assert.match(source, /hScroll\(table, \{ className: 'heatmap-scroll', fade: 'none' \}\)/);
  assert.match(shell, /\.scroll-area::-webkit-scrollbar\s*\{[^}]*height:\s*var\(--scrollbar-size\)/);
  assert.match(css, /\.heatmap-cell\s*\{[^}]*border-radius:\s*var\(--radius-pill\)/);
};

test('E-09 heatmap: pill-ячейки и своя полоса прокрутки', () => {
  heatmapLooksLikeFigma(read('site/js/blocks/antidrivers.js'), CELL_CSS, read('site/css/shell.css'));
});

test('E-09 positive control: overlay-полоса и прямоугольные ячейки ловятся', () => {
  const source = read('site/js/blocks/antidrivers.js');
  const shell = read('site/css/shell.css');
  assert.throws(() => heatmapLooksLikeFigma(source.replace("hScroll(table, { className: 'heatmap-scroll', fade: 'none' })", "element('div', 'heatmap-scroll')"), CELL_CSS, shell));
  assert.throws(() => heatmapLooksLikeFigma(source, CELL_CSS.replace(/(\.heatmap-cell\s*\{[^}]*)var\(--radius-pill\)/, '$1var(--radius-control)'), shell));
});

/* J-181: переключатель разреза передаётся аргументом, а не через модульную функцию, которую переписывает каждая отрисовка */
const REBOUND_FUNCTION = /^let \w+ = (?:\([^)]*\)|\w+) =>/m;
test('J-181 блоки не держат на уровне модуля функцию, переназначаемую при отрисовке', () => {
  assert.doesNotMatch(read('site/js/blocks/antidrivers.js'), REBOUND_FUNCTION);
  assert.doesNotMatch(read('site/js/blocks/insights.js'), /^let searchQuery\b/m, 'запрос поиска — у блока, как выбор типов');
  assert.match('let cutTabs = () => null;', REBOUND_FUNCTION, 'positive control');
});

/* Ячейки по макету пользователя (Figma 5366:8325 / 5362:3817): значения — токены, светлая красная — заливка от центра */
function figmaCellOffences(css, tokens, source) {
  return [
    [/\.antidriver-heatmap \.heatmap-cell,\s*\.antidriver-heatmap \.heatmap-cell--muted\s*\{[^}]*background:\s*var\(--heatmap-cell-surface\)/.test(css), 'surface'],
    [/:root\[data-theme='light'\] \.antidriver-heatmap \.heatmap-cell--bad:not\(\.heatmap-cell--muted\)\s*\{[^}]*--bad-share:\s*clamp\([^}]*var\(--heat-strength[^}]*var\(--heatmap-bad-core\) var\(--bad-share\)/.test(css), 'light fill grows with strength'],
    [/\.heatmap-cell--bad\.antidriver-cell--hot:not\(\.heatmap-cell--muted\)\s*\{[^}]*var\(--color-negative\) var\(--heatmap-bad-share-max\)/.test(css), 'hot red'],
    [/:root\[data-theme='light'\] \.antidriver-heatmap \.heatmap-cell--good:not\(\.heatmap-cell--muted\)\s*\{[^}]*--good-core:\s*color-mix\(in srgb, var\(--heatmap-good-hot\)[^}]*var\(--heat-strength[^}]*var\(--heatmap-good-soft\)[^}]*radial-gradient\(var\(--heatmap-good-shape\), var\(--good-core\)/.test(css), 'green from centre by strength'],
    [/\.heatmap-cell--bad\[aria-pressed='true'\]\s*\{[^}]*--cell-ring:\s*var\(--color-negative\)/.test(css) && /\.heatmap-cell--good\[aria-pressed='true'\]\s*\{[^}]*--cell-ring:\s*var\(--color-positive\)/.test(css), 'tone ring'],
    [/\.antidriver-heatmap \.antidriver-cell--hot:not\(\.heatmap-cell--muted\)\s*\{[^}]*color:\s*var\(--color-on-accent\)[^}]*font:\s*var\(--type-caption-bold\)/.test(css), 'hot text'],
    [(tokens.match(/--heatmap-cell-surface:/g) ?? []).length === 2, 'surface in both themes'],
    [/const HOT_LEVEL = 0\.5;/.test(source) && /const GOOD_TOP_LEVEL = 0\.9;/.test(source) && /const level = highlight\.tone === 'good' \? GOOD_TOP_LEVEL : HOT_LEVEL;/.test(source) && /highlight\.strength >= level/.test(source) && !/selectedDay/.test(source), 'threshold'],
    [!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(css.slice(css.indexOf('Ячейки карты по макету'))), 'raw colours in block'],
  ].filter(([ok]) => !ok).map(([, name]) => name);
}

test('ANTI-16 heatmap cells SHOULD follow the user mockup through tokens', () => {
  assert.deepEqual(figmaCellOffences(CSS, read('site/css/tokens.css'), read('site/js/blocks/antidrivers.js')), []);
});

test('ANTI-16 positive control: a raw colour and a missing light fill are caught', () => {
  const tokens = read('site/css/tokens.css');
  const source = read('site/js/blocks/antidrivers.js');
  assert.deepEqual(figmaCellOffences(`${CSS}\n.antidriver-heatmap .x { color: #FF2468; }`, tokens, source), ['raw colours in block']);
  assert.deepEqual(figmaCellOffences(CSS.replace('radial-gradient(var(--heatmap-good-shape), var(--good-core)', 'var(--tone-pill'), tokens, source), ['green from centre by strength']);
  assert.deepEqual(figmaCellOffences(CSS, tokens, source.replace('const HOT_LEVEL = 0.5;', 'const HOT_LEVEL = 0.75;')), ['threshold']);
  assert.deepEqual(figmaCellOffences(CSS, tokens, source.replace('const GOOD_TOP_LEVEL = 0.9;', 'const GOOD_TOP_LEVEL = 0.5;')), ['threshold']);
});

/* Частотность — справа от колонок VOC в тех же строках, после линии: простой текст без пилюли и заливки */
test('частотность — колонками справа от карты в тех же строках, отделена линией', () => {
  const source = read('site/js/blocks/antidrivers.js');
  assert.match(source, /tr\.append\(\.\.\.frequencyCells\(row\)\);/);
  assert.doesNotMatch(source, /frequencyBody|frequencyCell\(|withFrequency/);
  const rule = [...CSS.matchAll(/\.heatmap \.heatmap__freq\s*\{([^}]*)\}/g)].at(-1)?.[1] ?? '';
  assert.match(rule, /color:\s*var\(--color-text-list\)/);
  assert.doesNotMatch(rule, /background|border|tone|sticky/, 'без фона, рамки и закрепления');
  assert.match(CSS, /\.heatmap \.heatmap__freq-gap\s*\{[^}]*border-inline-end:\s*var\(--hairline\) solid/);
});
