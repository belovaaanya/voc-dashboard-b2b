/**
 * Жидкое стекло (R-50, V-35): всплывающие окна — одна поверхность .glass с запасным
 * плотным тоном, карточки — полупрозрачные над подсветкой страницы, график — с заливкой
 * под линией и перекрестьем.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const listed = (dir, extension) => readdirSync(new URL(dir, root), { recursive: true })
  .filter((file) => file.endsWith(extension))
  .map((file) => `${dir}${file}`);
const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '');

const TOKENS = read('site/css/tokens.css');
const SHELL = read('site/css/shell.css');
const DYNAMICS = read('site/js/blocks/dynamics.js');
const DYNAMICS_CSS = read('site/css/blocks/dynamics.css');
const SCRIPTS = listed('site/js/', '.js');
const STYLES = listed('site/css/', '.css');

const GLASS_TOKENS = [
  '--glass-tint', '--glass-opacity', '--glass-fill', '--glass-fill-solid', '--glass-blur', '--glass-edge', '--glass-highlight', '--glass-sheen', '--glass-shadow',
  '--page-ambient', '--card-surface', '--card-surface-solid', '--card-shadow', '--card-shadow-hover', '--shadow-contact',
  '--control-raised', '--control-raised-hover', '--control-raised-edge', '--row-hover', '--row-selected',
  '--radius-popover', '--radius-tooltip', '--header-opacity', '--chart-grid',
];
const POPUP_ROOTS = /(?<![\w-])(control-popover|chart-tooltip|heatmap-tooltip)(?![\w-])/;
/* В стилях окно — и корень, и его модификатор: .control-popover--period тоже не перекрашивает стекло */
const POPUP_SELECTORS = /(?<![\w-])(control-popover|chart-tooltip|heatmap-tooltip)(--[\w-]+)?(?![\w-])/;
const SURFACE = /^(background(-color|-image)?|border(-color)?|box-shadow|(-webkit-)?backdrop-filter)$/;

/* Плоские правила файла; вложенные в @media / @supports читаются вместе с остальными */
const rules = (css) => [...stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map(([, selector, body]) => [selector.trim().replace(/\s+/g, ' '), body]);
const declarations = (body) => [...body.matchAll(/([\w-]+)\s*:\s*([^;]+)(?:;|$)/g)].map(([, property, value]) => [property.trim(), value.trim()]);
const ruleBody = (css, selector) => rules(css).filter(([sel]) => sel === selector).map(([, body]) => body).join(';');
const block = (css, at) => {
  const start = stripComments(css).indexOf(at);
  if (start < 0) return '';
  const source = stripComments(css);
  let depth = 0;
  for (let index = source.indexOf('{', start); index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}' && (depth -= 1) === 0) return source.slice(start, index + 1);
  }
  return '';
};

/* Класс корня всплывающего окна без glass — окно со своей поверхностью */
const unglazedPopups = (source) => [...stripComments(source).matchAll(/['"`]([^'"`\n]*)['"`]/g)]
  .map(([, classes]) => classes)
  .filter((classes) => POPUP_ROOTS.test(classes) && !/(?<![\w-])glass(?![\w-])/.test(classes) && !/__/.test(classes.split(' ')[0]));

/* Правило окна, которое перекрашивает поверхность в обход .glass */
const popupSurfaceOffences = (css) => rules(css)
  .filter(([selector]) => selector.split(',').some((part) => POPUP_SELECTORS.test(part.trim().split(/\s+/).pop()) && !/__/.test(part)))
  .flatMap(([selector, body]) => declarations(body).filter(([property]) => SURFACE.test(property)).map(([property]) => `${selector} { ${property} }`));

function glassContract(shell) {
  const glass = ruleBody(shell, '.glass');
  assert.match(glass, /backdrop-filter:\s*var\(--glass-blur\)/);
  assert.match(glass, /-webkit-backdrop-filter:\s*var\(--glass-blur\)/);
  assert.match(glass, /background:\s*var\(--glass-sheen\),\s*var\(--glass-fill\)/);
  assert.match(glass, /border:[^;]*var\(--glass-edge\)/);
  assert.match(glass, /box-shadow:\s*var\(--glass-shadow\)/);
  const fallback = block(shell, '@supports not ((backdrop-filter');
  assert.match(fallback, /backdrop-filter/, 'нет запасного правила без backdrop-filter');
  assert.match(ruleBody(fallback.slice(fallback.indexOf('{') + 1), '.glass'), /var\(--glass-fill-solid\)/);
  const reduced = block(shell, '@media (prefers-reduced-transparency: reduce)');
  assert.match(reduced, /backdrop-filter:\s*none/);
  assert.match(ruleBody(reduced.slice(reduced.indexOf('{') + 1), '.glass'), /var\(--glass-fill-solid\)/);
}

/* backdrop-filter или filter на самой шапке ограничили бы размытие её popover'ов её содержимым */
const headerClipsPopovers = (shell) => /(^|;)\s*((-webkit-)?backdrop-filter|filter|opacity)\s*:/.test(ruleBody(shell, '#header'));

test('R-50 токены стекла, карточки и подсветки страницы объявлены в tokens.css', () => {
  for (const name of GLASS_TOKENS) assert.match(TOKENS, new RegExp(`${name}\\s*:`), name);
});

test('R-50 .glass — размытие, светлая кромка, блик и тень; без backdrop-filter и при reduced transparency — плотный тон', () => {
  glassContract(SHELL);
});

test('R-50 positive control: стекло без запасного тона или без отказа от размытия ловится', () => {
  assert.throws(() => glassContract(SHELL.replace('@supports not ((backdrop-filter', '@supports not ((filter')));
  assert.throws(() => glassContract(SHELL.replace('@media (prefers-reduced-transparency: reduce)', '@media print')));
  assert.throws(() => glassContract(SHELL.replace(/(\.glass \{[^}]*?)\s*backdrop-filter: var\(--glass-blur\);/, '$1')));
});

test('R-50 каждое всплывающее окно — popover контролов, подсказки графика и heatmap — носит класс glass', () => {
  const roots = SCRIPTS.flatMap((path) => [...read(path).matchAll(/['"`]([^'"`\n]*\b(control-popover|chart-tooltip|heatmap-tooltip)\b[^'"`\n]*)['"`]/g)].map(([, classes]) => classes))
    .filter((classes) => !/__/.test(classes.split(' ')[0]));
  assert.ok(roots.length >= 5, `корней окон найдено ${roots.length}`);
  for (const path of SCRIPTS) assert.deepEqual(unglazedPopups(read(path)), [], path);
});

test('R-50 positive control: окно без glass ловится', () => {
  assert.deepEqual(unglazedPopups("element('div', 'chart-tooltip');"), ['chart-tooltip']);
  assert.deepEqual(unglazedPopups("element('div', 'control-popover verbatim-popover');"), ['control-popover verbatim-popover']);
  assert.deepEqual(unglazedPopups("element('div', 'control-popover__title');"), []);
});

test('R-50 стили окон не перекрашивают поверхность в обход .glass', () => {
  for (const path of STYLES) assert.deepEqual(popupSurfaceOffences(read(path)), [], path);
});

test('R-50 positive control: своя заливка или рамка у подсказки ловится', () => {
  assert.equal(popupSurfaceOffences('.chart-tooltip { background: var(--color-surface-sunken); }').length, 1);
  assert.equal(popupSurfaceOffences('.control-popover { border: 1px solid red; }').length, 1);
  assert.equal(popupSurfaceOffences('.control-popover--period { background: var(--color-surface); }').length, 1);
  assert.equal(popupSurfaceOffences('.card .chart-tooltip--below { box-shadow: none; }').length, 1);
  assert.equal(popupSurfaceOffences('.control-popover__apply { background: white; }').length, 0);
});

test('R-50 шапка — стекло на псевдоэлементе, сама шапка не ограничивает размытие своих popover', () => {
  assert.equal(headerClipsPopovers(SHELL), false);
  assert.match(ruleBody(SHELL, '#header::before'), /backdrop-filter:\s*var\(--glass-blur\)/);
  assert.equal(headerClipsPopovers(SHELL.replace('#header {', '#header {\n  backdrop-filter: var(--glass-blur);')), true);
});

test('R-50 карточка — полупрозрачная поверхность с кромкой над подсветкой страницы; развёрнутая — плотная', () => {
  assert.match(ruleBody(SHELL, 'body'), /background:\s*var\(--page-ambient\),\s*var\(--color-bg\)/);
  assert.match(ruleBody(SHELL, '.card'), /background:\s*var\(--card-surface\)/);
  assert.match(ruleBody(SHELL, '.card'), /box-shadow:\s*var\(--card-shadow\)/);
  assert.match(ruleBody(SHELL, '.card.is-expanded'), /background:\s*var\(--card-surface-solid\)/);
  assert.match(TOKENS, /--card-fill:\s*color-mix\([^;]*transparent\)/, 'заливка карточки полупрозрачная');
});

const terminalChart = (source, css) => {
  assert.match(source, /function appendDepth\(/);
  assert.match(source, /appendDepth\(group, defs, points, plot, ids\.depth, highest\)/);
  assert.match(source, /'chart-area chart-area--depth'/);
  assert.match(source, /svgNode\('g', 'chart-crosshair'/);
  assert.match(source, /'chart-guide chart-guide--level'/);
  assert.match(source, /plotGroup\.append\(series, crosshair\.layer, marks\)/);
  assert.match(source, /crosshair\.show\(bucket, point\)/);
  assert.match(source, /crosshair\.hide\(\)/);
  assert.match(css, /\.chart-line--below\s*\{[^}]*filter:\s*drop-shadow\([^;]*var\(--chart-glow-negative\)/s);
  assert.match(css, /\.chart-line--above,\s*\.chart-line--default\s*\{[^}]*filter:\s*drop-shadow\([^;]*var\(--chart-glow-positive\)/s);
  assert.match(css, /\.chart-gradient--depth \.chart-gradient__strong\s*\{[^}]*stop-opacity:\s*var\(--chart-depth-opacity\)/s);
};

test('R-50 график: заливка под линией, свечение цветной линии и перекрестье с плашками на осях', () => {
  terminalChart(DYNAMICS, DYNAMICS_CSS);
});

test('R-50 positive control: график без перекрестья или без свечения ловится', () => {
  assert.throws(() => terminalChart(DYNAMICS.replace('crosshair.show(bucket, point)', ''), DYNAMICS_CSS));
  assert.throws(() => terminalChart(DYNAMICS, DYNAMICS_CSS.replace(/filter: drop-shadow\([^;]*--chart-glow-negative\)\);/, '')));
});

/* Растворяется только нижнее поле шапки: маска короче поля и не заходит на строку текста над ним */
function headerFadeContract(tokens, shell) {
  assert.match(tokens, /--header-fade:\s*linear-gradient\(to bottom, #000 calc\(100% - var\(--header-pad\)\), transparent\)/);
  assert.match(ruleBody(shell, '#header'), /padding-block:\s*var\(--header-pad\)/);
  assert.match(ruleBody(shell, '#header::before'), /inset-block:\s*0;/);
  assert.match(ruleBody(shell, '#header::before'), /mask-image:\s*var\(--header-fade\)/);
}

test('R-50 маска шапки растворяет только её нижнее поле, не строку текста', () => {
  headerFadeContract(TOKENS, SHELL);
});

test('R-50 positive control: маска длиннее поля или полоса ниже шапки ловятся', () => {
  assert.throws(() => headerFadeContract(TOKENS.replace('calc(100% - var(--header-pad))', 'calc(100% - var(--space-6))'), SHELL));
  assert.throws(() => headerFadeContract(TOKENS, SHELL.replace(/(#header::before \{[^}]*?)inset-block: 0;/, '$1inset-block: 0 calc(-1 * var(--space-6));')));
  assert.throws(() => headerFadeContract(TOKENS, SHELL.replace(/(#header \{[^}]*?)padding-block: var\(--header-pad\);/, '$1padding-block: var(--space-2);')));
});

/* vw включает классическую полосу прокрутки: полоса шириной в 100vw даёт горизонтальный скролл */
const viewportWidthUnits = (css) => /\d(\.\d+)?vw\b/.test(stripComments(css));

test('R-50 полоса шапки — во всю ширину .page без vw, лишнее обрезает .page', () => {
  for (const path of STYLES) assert.equal(viewportWidthUnits(read(path)), false, path);
  assert.match(ruleBody(SHELL, '.page'), /overflow-x:\s*clip/);
  assert.match(ruleBody(SHELL, '.page'), /margin-inline:\s*calc\(-1 \* var\(--page-gutter\)\)/);
  assert.match(ruleBody(SHELL, 'body'), /padding:\s*var\(--space-10\) var\(--page-gutter\)/);
});

test('R-50 positive control: полоса в vw ловится', () => {
  assert.equal(viewportWidthUnits('#header::before { inset-inline: calc(50% - 50vw); }'), true);
  assert.equal(viewportWidthUnits('/* 100vw */ .x { width: 100%; }'), false);
});

/* Каждая поверхность из --card-surface плотнеет при reduced transparency в своём же файле: правило в раннем файле проиграло бы порядку */
function translucentWithoutSolid(css) {
  const reduced = block(css, '@media (prefers-reduced-transparency: reduce)');
  const solid = new Set(rules(reduced.slice(reduced.indexOf('{') + 1))
    .filter(([, body]) => /var\(--card-surface-solid\)/.test(body))
    .flatMap(([selector]) => selector.split(',').map((part) => part.trim())));
  return rules(css.replace(reduced, ''))
    .filter(([, body]) => /background:\s*var\(--card-surface\)/.test(body))
    .flatMap(([selector]) => selector.split(',').map((part) => part.trim()))
    .filter((selector) => !solid.has(selector));
}

test('R-50 полупрозрачные поверхности карточки плотнеют при prefers-reduced-transparency', () => {
  for (const path of STYLES) assert.deepEqual(translucentWithoutSolid(read(path)), [], path);
});

test('R-50 positive control: переключатель каналов без плотного варианта ловится', () => {
  const segmented = read('site/css/components/segmented.css');
  const broken = segmented.replace('@media (prefers-reduced-transparency: reduce)', '@media print');
  assert.notEqual(broken, segmented);
  assert.deepEqual(translucentWithoutSolid(broken), ['.segmented--lg']);
});

/* Параметры стекла J-08: умеренное размытие, два уровня высоты, радиусы убывают внутрь, контролы на карточке приподняты */
const ANTIDRIVERS_CSS = read('site/css/blocks/antidrivers.css');
const token = (tokens, name) => tokens.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim() ?? '';
const px = (value) => Number(value.match(/^(\d+(?:\.\d+)?)px$/)?.[1] ?? NaN);
const percent = (value) => Number(value.match(/^(\d+(?:\.\d+)?)%$/)?.[1] ?? NaN);
/* Глубина уровня — радиус размытия его крупнейшей отброшенной тени */
const deepestBlur = (shadow) => Math.max(...[...shadow.matchAll(/(?<![\w.-])-?\d+(?:px)?\s+-?\d+(?:px)?\s+(\d+)px/g)].map(([, blur]) => Number(blur)));

function glassParameters(tokens) {
  const [, blur, saturate] = token(tokens, '--glass-blur').match(/^blur\((\d+)px\)\s+saturate\((\d+)%\)$/) ?? [];
  assert.ok(Number(blur) >= 8 && Number(blur) <= 14, `размытие стекла ${blur}px вне 8–14px`);
  assert.ok(Number(saturate) <= 150, `насыщение стекла ${saturate}% сильнее 150%`);
  assert.ok(percent(token(tokens, '--header-opacity')) > percent(token(tokens, '--glass-opacity')), 'шапка не плотнее окон');
  assert.match(token(tokens, '--header-fill'), /var\(--header-opacity\)/);
}

function elevation(tokens) {
  const card = token(tokens, '--card-shadow');
  const glass = token(tokens, '--glass-shadow');
  for (const [name, shadow, edge] of [['--card-shadow', card, '--card-edge'], ['--glass-shadow', glass, '--glass-highlight']]) {
    assert.match(shadow, new RegExp(`^var\\(${edge}\\),\\s*var\\(--shadow-contact\\)`), `${name}: кромка и контактная тень`);
  }
  assert.ok(deepestBlur(glass) > deepestBlur(card), 'стекло окна не глубже карточки');
  assert.match(token(tokens, '--card-shadow-hover'), /^var\(--card-edge-hover\),\s*var\(--shadow-contact\)/);
}

function radii(tokens, shell, dynamics, antidrivers) {
  const [card, popover, tooltip, control] = ['--radius-card', '--radius-popover', '--radius-tooltip', '--radius-control'].map((name) => px(token(tokens, name)));
  assert.ok(card > popover && popover > tooltip && tooltip > control, `радиусы не убывают внутрь: ${card} ${popover} ${tooltip} ${control}`);
  assert.match(ruleBody(shell, '.control-popover'), /border-radius:\s*var\(--radius-popover\)/);
  assert.match(ruleBody(dynamics, '.chart-tooltip'), /border-radius:\s*var\(--radius-tooltip\)/);
  assert.match(ruleBody(antidrivers, '.heatmap-tooltip'), /border-radius:\s*var\(--radius-tooltip\)/);
}

const RAISED = [
  ['site/css/shell.css', '.filters__control--period'],
  ['site/css/shell.css', '.filters__item--chip'],
  ['site/css/shell.css', '.card__period--control'],
  ['site/css/shell.css', '.card__action'],
  ['site/css/blocks/dynamics.css', '.chart-toggle'],
  ['site/css/components/focus-chip.css', '.focus-chip'],
  ['site/css/blocks/verbatim.css', '.verbatim-detail__more'],
];
const ROWS = [
  ['site/css/blocks/insights.css', '.insight-row:hover, .insight-row:focus-visible'],
  ['site/css/blocks/conclusion.css', '.summary-row:hover, .summary-row:focus-visible'],
  ['site/css/blocks/distribution.css', '.distribution-row:hover, .distribution-row:focus-visible'],
];
const sunkenControls = (source) => [
  ...RAISED.filter(([path, selector]) => !/background:\s*var\(--control-raised\)/.test(ruleBody(source(path), selector))),
  ...ROWS.filter(([path, selector]) => !/background:\s*var\(--row-hover\)/.test(ruleBody(source(path), selector))),
].map(([, selector]) => selector);

/* Пунктир — за перекрестьем, прошлым периодом и пропуском; сетка сплошная */
const dashedGrid = (css) => /stroke-dasharray/.test(ruleBody(css, '.chart-grid line')) || !/stroke:\s*var\(--chart-grid\)/.test(ruleBody(css, '.chart-grid line'));

test('J-08 стекло размыто умеренно, шапка плотнее окон', () => {
  glassParameters(TOKENS);
});

test('J-08 positive control: прежнее размытие 20px или шапка тоньше окон ловятся', () => {
  assert.throws(() => glassParameters(TOKENS.replace(/--glass-blur:[^;]+;/, '--glass-blur: blur(20px) saturate(160%);')));
  assert.throws(() => glassParameters(TOKENS.replace(/--header-opacity:[^;]+;/, '--header-opacity: 70%;')));
});

test('J-08 два уровня высоты: кромка, контактная тень, окно глубже карточки', () => {
  elevation(TOKENS);
});

test('J-08 positive control: тень окна мельче карточки или без контактной тени ловится', () => {
  assert.throws(() => elevation(TOKENS.replace(/--glass-shadow:[^;]+;/, '--glass-shadow: var(--glass-highlight), var(--shadow-contact), 0 4px 8px rgba(0, 0, 0, 0.5);')));
  assert.throws(() => elevation(TOKENS.replace(/--card-shadow:[^;]+;/, '--card-shadow: var(--card-edge), 0 16px 40px -24px rgba(0, 0, 0, 0.72);')));
});

test('J-08 радиусы убывают внутрь: карточка, окно, подсказка, контрол', () => {
  radii(TOKENS, SHELL, DYNAMICS_CSS, ANTIDRIVERS_CSS);
});

test('J-08 positive control: окно со скруглением контрола или подсказка круглее окна ловятся', () => {
  assert.throws(() => radii(TOKENS, SHELL.replace(/(\.control-popover \{[^}]*?)border-radius: var\(--radius-popover\)/, '$1border-radius: var(--radius-control)'), DYNAMICS_CSS, ANTIDRIVERS_CSS));
  assert.throws(() => radii(TOKENS.replace(/--radius-tooltip:[^;]+;/, '--radius-tooltip: 18px;'), SHELL, DYNAMICS_CSS, ANTIDRIVERS_CSS));
});

test('J-08 кнопки и чипы на карточке приподняты, наведённая строка светлее карточки', () => {
  assert.deepEqual(sunkenControls(read), []);
});

test('J-08 positive control: провал вместо приподнятой кнопки или строки ловится', () => {
  const sabotage = { 'site/css/components/focus-chip.css': 'background: var(--control-raised);', 'site/css/blocks/insights.css': 'background: var(--row-hover);' };
  const broken = (path) => (sabotage[path] ? read(path).replace(sabotage[path], 'background: var(--color-surface-sunken);') : read(path));
  assert.deepEqual(sunkenControls(broken), ['.focus-chip', '.insight-row:hover, .insight-row:focus-visible']);
});

test('J-08 сетка графика — сплошная тонкая линия своего токена', () => {
  assert.equal(dashedGrid(DYNAMICS_CSS), false);
});

test('J-08 positive control: пунктирная сетка ловится', () => {
  assert.equal(dashedGrid(DYNAMICS_CSS.replace('stroke: var(--chart-grid);', 'stroke: var(--chart-grid);\n  stroke-dasharray: 1px 4px;')), true);
});
