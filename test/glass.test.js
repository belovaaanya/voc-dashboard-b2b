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

const GLASS_TOKENS = ['--glass-tint', '--glass-fill', '--glass-fill-solid', '--glass-blur', '--glass-edge', '--glass-highlight', '--glass-sheen', '--glass-shadow', '--page-ambient', '--card-surface', '--card-surface-solid', '--card-shadow'];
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
