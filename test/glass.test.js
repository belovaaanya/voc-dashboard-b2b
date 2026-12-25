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
const POPUP_ROOTS = /(?<![\w-])(control-popover|chart-tooltip)(?![\w-])/;
/* В стилях окно — и корень, и его модификатор: .control-popover--period тоже не перекрашивает стекло */
const POPUP_SELECTORS = /(?<![\w-])(control-popover|chart-tooltip|summary-tooltip|notice-bar)(--[\w-]+)?(?![\w-])/;
const SURFACE = /^(background(-color|-image)?|border(-color)?|box-shadow|(-webkit-)?backdrop-filter)$/;

/* Плоские правила файла; вложенные в @media / @supports читаются вместе с остальными */
const rules = (css) => [...stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map(([, selector, body]) => [selector.trim().replace(/\s+/g, ' '), body]);
const declarations = (body) => [...body.matchAll(/([\w-]+)\s*:\s*([^;]+)(?:;|$)/g)].map(([, property, value]) => [property.trim(), value.trim()]);
const ruleBody = (css, selector) => rules(css).filter(([sel]) => sel === selector).map(([, body]) => body).join(';');
/* J-28: hover и expanded могут жить в общем правиле нескольких контролов. */
const groupedRuleBody = (css, selector) => rules(css)
  .filter(([sel]) => selector.split(',').every(part => sel.split(',').map(item => item.trim()).includes(part.trim())))
  .map(([, body]) => body).join(';');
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
  .filter((classes) => POPUP_ROOTS.test(classes) && !/\.js$/.test(classes) && !/(?<![\w-])glass(?![\w-])/.test(classes) && !/__/.test(classes.split(' ')[0]));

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
  assert.throws(() => glassContract(SHELL.replace(/(\.glass \{[^}]*?)\s*backdrop-filter: var\(--glass-blur\)(?: brightness\((?:[^()]|\([^()]*\))*\))?;/, '$1')));
});

test('R-50 каждое всплывающее окно — popover контролов, подсказки графиков — носит класс glass', () => {
  const roots = SCRIPTS.flatMap((path) => [...read(path).matchAll(/['"`]([^'"`\n]*\b(control-popover|chart-tooltip)\b[^'"`\n]*)['"`]/g)].map(([, classes]) => classes))
    .filter((classes) => !/__/.test(classes.split(' ')[0]));
  assert.ok(roots.length >= 5, `корней окон найдено ${roots.length}`);
  for (const path of SCRIPTS) assert.deepEqual(unglazedPopups(read(path)), [], path);
});

test('R-50 positive control: окно без glass ловится', () => {
  assert.deepEqual(unglazedPopups("element('div', 'chart-tooltip');"), ['chart-tooltip']);
  assert.deepEqual(unglazedPopups("element('div', 'control-popover verbatim-popover');"), ['control-popover verbatim-popover']);
  assert.deepEqual(unglazedPopups("element('div', 'control-popover__title');"), []);
  assert.deepEqual(unglazedPopups("import { chartTooltip } from '../components/chart-tooltip.js';"), [], 'путь модуля — не класс');
});

test('R-50 стили окон не перекрашивают поверхность в обход .glass', () => {
  for (const path of STYLES) assert.deepEqual(popupSurfaceOffences(read(path)), [], path);
});

test('R-50 positive control: своя заливка или рамка у подсказки ловится', () => {
  assert.equal(popupSurfaceOffences('.chart-tooltip { background: var(--color-surface-sunken); }').length, 1);
  assert.equal(popupSurfaceOffences('.control-popover { border: 1px solid red; }').length, 1);
  assert.equal(popupSurfaceOffences('.page-title > .notice-bar { background: var(--control-raised); }').length, 1);
  assert.equal(popupSurfaceOffences('.notice-bar__action { background: var(--notice-action-fill); }').length, 0);
  assert.equal(popupSurfaceOffences('.control-popover--period { background: var(--color-surface); }').length, 1);
  assert.equal(popupSurfaceOffences('.card .chart-tooltip--below { box-shadow: none; }').length, 1);
  assert.equal(popupSurfaceOffences('.control-popover__apply { background: white; }').length, 0);
});

test('R-50 шапка — стекло на псевдоэлементе, сама шапка не ограничивает размытие своих popover', () => {
  assert.equal(headerClipsPopovers(SHELL), false);
  assert.match(ruleBody(SHELL, '#header::before'), /backdrop-filter:\s*var\(--glass-blur\)/);
  assert.equal(headerClipsPopovers(SHELL.replace('#header {', '#header {\n  backdrop-filter: var(--glass-blur);')), true);
});

test('R-50 карточка — полупрозрачная поверхность над подсветкой страницы, градиент макета (J-15); развёрнутая — плотная', () => {
  assert.match(ruleBody(SHELL, 'body::before'), /background:\s*var\(--page-ambient\),\s*var\(--color-bg\)/);
  assert.match(ruleBody(SHELL, 'body::before'), /position:\s*fixed/);
  assert.doesNotMatch(ruleBody(SHELL, 'body'), /background/, 'фон body лёг бы поверх слоя подсветки');
  assert.match(ruleBody(SHELL, '.card'), /background:\s*var\(--card-surface\)/);
  assert.match(ruleBody(SHELL, '.card'), /box-shadow:\s*var\(--card-shadow\)/);
  assert.match(ruleBody(SHELL, '.card.is-expanded'), /background:\s*var\(--card-surface-solid\)/);
  assert.match(TOKENS, /--card-fill:\s*radial-gradient\([^;]*transparent\)/, 'заливка карточки — полупрозрачный радиальный градиент');
});

const terminalChart = (source, css) => {
  assert.doesNotMatch(source, /appendDepth|chart-crosshair|chart-guide|chart-gradient--depth/);
  /* Неделя 16–22.11 (макет пользователя): линия без свечения — отменяет свечение J-18 / R-50 */
  assert.doesNotMatch(source, /chart-line--glow/);
  assert.doesNotMatch(css, /\.chart-line--glow/);
  assert.match(css, /\.chart-grid line\s*\{[^}]*stroke-dasharray/s);
};

test('J-18 график без серой заливки и перекрестья, с пунктирной сеткой; свечения линии нет (неделя 16–22.11)', () => {
  terminalChart(DYNAMICS, DYNAMICS_CSS);
});

test('J-18 positive control: возвращённое перекрестье и сплошная сетка ловятся', () => {
  assert.throws(() => terminalChart(DYNAMICS + "\nconst old = 'chart-crosshair';", DYNAMICS_CSS));
  assert.throws(() => terminalChart(DYNAMICS, DYNAMICS_CSS.replace(/(\.chart-grid line \{[^}]*?)stroke-dasharray:[^;]+;/s, '$1')));
});

/* Растворяется только нижнее поле шапки: маска короче поля и не заходит на строку текста над ним */
function headerFadeContract(tokens, shell) {
  assert.match(tokens, /--header-fade:\s*linear-gradient\(to bottom, #000 calc\(100% - var\(--header-pad\)\), transparent\)/);
  /* Нижнее поле шапки — то, что растворяет маска; верхнее — зазор от строки заголовка */
  assert.match(ruleBody(shell, '#header'), /padding-block:\s*(?:var\(--[\w-]+\)\s+)?var\(--header-pad\);/);
  assert.match(ruleBody(shell, '#header::before'), /inset-block:\s*0;/);
  assert.match(ruleBody(shell, '#header::before'), /mask-image:\s*var\(--header-fade\)/);
}

test('R-50 маска шапки растворяет только её нижнее поле, не строку текста', () => {
  headerFadeContract(TOKENS, SHELL);
});

test('R-50 positive control: маска длиннее поля или полоса ниже шапки ловятся', () => {
  assert.throws(() => headerFadeContract(TOKENS.replace('calc(100% - var(--header-pad))', 'calc(100% - var(--space-6))'), SHELL));
  assert.throws(() => headerFadeContract(TOKENS, SHELL.replace(/(#header::before \{[^}]*?)inset-block: 0;/, '$1inset-block: 0 calc(-1 * var(--space-6));')));
  assert.throws(() => headerFadeContract(TOKENS, SHELL.replace(/(#header \{[^}]*?)padding-block: var\(--gap-page-head\) var\(--header-pad\);/, '$1padding-block: var(--space-2);')));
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

test('R-50 positive control: поверхность карточки без плотного варианта ловится', () => {
  const css = '.x { background: var(--card-surface); }\n@media (prefers-reduced-transparency: reduce) { .y { background: var(--card-surface-solid); } }';
  assert.deepEqual(translucentWithoutSolid(css), ['.x']);
  assert.deepEqual(translucentWithoutSolid(css.replace('.y {', '.x {')), [], 'с плотным вариантом — чисто');
});

/* Параметры стекла J-08: умеренное размытие, два уровня высоты, радиусы убывают внутрь, контролы на карточке приподняты */
const CHART_TOOLTIP_CSS = read('site/css/components/chart-tooltip.css');
const token = (tokens, name) => tokens.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim() ?? '';
const px = (value) => Number(value.match(/^(\d+(?:\.\d+)?)px$/)?.[1] ?? NaN);
const percent = (value) => Number(value.match(/^(\d+(?:\.\d+)?)%$/)?.[1] ?? NaN);
/* Глубина уровня — радиус размытия его крупнейшей отброшенной тени */
const deepestBlur = (shadow) => {
  const blurs = [...shadow.matchAll(/(?<![\w.-])-?\d+(?:px)?\s+-?\d+(?:px)?\s+(\d+)px/g)].map(([, blur]) => Number(blur));
  /* Тень, целиком ушедшая в var(), сравнилась бы как -Infinity и прошла молча */
  if (!blurs.length) throw new Error(`в тени нет литерального слоя: ${shadow}`);
  return Math.max(...blurs);
};

function glassParameters(tokens) {
  const [, blur, saturate] = token(tokens, '--glass-blur').match(/^blur\((\d+)px\)\s+saturate\((\d+)%\)$/) ?? [];
  assert.ok(Number(blur) >= 8 && Number(blur) <= 14, `размытие стекла ${blur}px вне 8–14px`);
  assert.ok(Number(saturate) <= 150, `насыщение стекла ${saturate}% сильнее 150%`);
  assert.ok(percent(token(tokens, '--header-opacity')) > percent(token(tokens, '--glass-opacity')), 'шапка не плотнее окон');
  assert.match(token(tokens, '--header-fill'), /var\(--header-opacity\)/);
}

/* У карточки макета кромки нет — её контур несёт рамка (J-15); у окна кромка остаётся */
function elevation(tokens) {
  const card = token(tokens, '--card-shadow');
  const glass = token(tokens, '--glass-shadow');
  assert.match(glass, /^var\(--glass-highlight\),\s*var\(--shadow-contact\)/, '--glass-shadow: кромка и контактная тень');
  for (const name of ['--card-shadow', '--card-shadow-hover']) {
    assert.match(token(tokens, name), /^var\(--shadow-contact\)/, `${name}: контактная тень`);
    assert.doesNotMatch(token(tokens, name), /--card-edge/, `${name}: кромка карточки вне макета`);
  }
  assert.ok(deepestBlur(glass) > deepestBlur(card), 'стекло окна не глубже карточки');
}

function radii(tokens, shell, chartTooltip) {
  const [card, popover, tooltip, control] = ['--radius-card', '--radius-popover', '--radius-tooltip', '--radius-control'].map((name) => px(token(tokens, name)));
  assert.ok(card > popover && popover > tooltip && tooltip > control, `радиусы не убывают внутрь: ${card} ${popover} ${tooltip} ${control}`);
  assert.match(ruleBody(shell, '.control-popover'), /border-radius:\s*var\(--radius-popover\)/);
  assert.match(ruleBody(chartTooltip, '.chart-tooltip'), /border-radius:\s*var\(--radius-tooltip\)/);
}

/* Период шапки и блока — текст без плашки, как в макете (J-15): подложка у них только при наведении */
const RAISED = [
  ['site/css/shell.css', '.filters__item--chip'],
  ['site/css/shell.css', '.card__action'],
  ['site/css/components/focus-chip.css', '.focus-chip'],
  ['site/css/components/paging.css', '.paging-button'],
  ['site/css/blocks/insights.css', '.insight-search__reset'],
];
/* Наведение приподнятого контрола — светлее той же подложки; hover и раскрытие фильтра — одно правило */
const RAISED_HOVER = [
  ['site/css/shell.css', ".filters__control:hover, .filters__control[aria-expanded='true']"],
  ['site/css/shell.css', '.filters__item--chip:hover'],
  ['site/css/shell.css', ".card__period--control:hover, .card__period--control[aria-expanded='true']"],
  ['site/css/shell.css', '.card__action:hover, .card__action:focus-visible'],
  ['site/css/components/focus-chip.css', '.focus-chip:hover, .focus-chip:focus-visible'],
  ['site/css/components/paging.css', '.paging-button:hover, .paging-button:focus-visible'],
  ['site/css/blocks/insights.css', '.insight-search__reset:hover'],
];
const ROWS = [
  ['site/css/components/hover-row.css', '.hover-row:hover, .hover-row:focus-visible'],
];
const sunkenControls = (source) => [
  ...RAISED.filter(([path, selector]) => !/background:\s*var\(--control-raised\)/.test(ruleBody(source(path), selector))),
  ...ROWS.filter(([path, selector]) => !/background:\s*var\(--row-hover\)/.test(ruleBody(source(path), selector))),
  ...RAISED_HOVER.filter(([path, selector]) => !/background:\s*var\(--control-raised-hover\)/.test(groupedRuleBody(source(path), selector))),
].map(([, selector]) => selector);

/* Пунктир — за перекрестьем, прошлым периодом и пропуском; сетка сплошная */
const dashedGrid = (css) => !/stroke-dasharray/.test(ruleBody(css, '.chart-grid line')) || !/stroke:\s*var\(--chart-grid\)/.test(ruleBody(css, '.chart-grid line'));

test('J-08 стекло размыто умеренно, шапка плотнее окон', () => {
  glassParameters(TOKENS);
});

test('J-08 positive control: прежнее размытие 20px или шапка тоньше окон ловятся', () => {
  assert.throws(() => glassParameters(TOKENS.replace(/--glass-blur:[^;]+;/, '--glass-blur: blur(20px) saturate(160%);')));
  assert.throws(() => glassParameters(TOKENS.replace(/--header-opacity:[^;]+;/, '--header-opacity: 50%;')));
});

test('J-08 два уровня высоты: кромка, контактная тень, окно глубже карточки', () => {
  elevation(TOKENS);
});

test('J-08 positive control: тень окна мельче карточки или без контактной тени ловится', () => {
  assert.throws(() => elevation(TOKENS.replace(/--glass-shadow:[^;]+;/, '--glass-shadow: var(--glass-highlight), var(--shadow-contact), 0 4px 8px rgba(0, 0, 0, 0.5);')));
  assert.throws(() => elevation(TOKENS.replace(/--card-shadow:[^;]+;/, '--card-shadow: var(--card-edge), 0 16px 40px -24px rgba(0, 0, 0, 0.72);')));
  assert.throws(() => elevation(TOKENS.replace(/--card-shadow:[^;]+;/, '--card-shadow: var(--shadow-contact), var(--card-edge), 0 16px 40px -24px rgba(0, 0, 0, 0.72);')));
});

test('J-08 радиусы убывают внутрь: карточка, окно, подсказка, контрол', () => {
  radii(TOKENS, SHELL, CHART_TOOLTIP_CSS);
});

test('J-08 positive control: окно со скруглением контрола или подсказка круглее окна ловятся', () => {
  assert.throws(() => radii(TOKENS, SHELL.replace(/(\.control-popover \{[^}]*?)border-radius: var\(--radius-popover\)/, '$1border-radius: var(--radius-control)'), CHART_TOOLTIP_CSS));
  assert.throws(() => radii(TOKENS.replace(/--radius-tooltip:[^;]+;/, '--radius-tooltip: 18px;'), SHELL, CHART_TOOLTIP_CSS));
});

test('J-08 кнопки и чипы на карточке приподняты, наведённая строка светлее карточки', () => {
  assert.deepEqual(sunkenControls(read), []);
});

test('J-08 positive control: провал вместо приподнятой кнопки или строки ловится', () => {
  const sabotage = { 'site/css/components/focus-chip.css': 'background: var(--control-raised);', 'site/css/components/hover-row.css': 'background: var(--row-hover);' };
  const broken = (path) => (sabotage[path] ? read(path).replace(sabotage[path], 'background: var(--color-surface-sunken);') : read(path));
  assert.deepEqual(sunkenControls(broken), ['.focus-chip', '.hover-row:hover, .hover-row:focus-visible']);
});

test('J-18 сетка графика — пунктирная тонкая линия своего токена', () => {
  assert.equal(dashedGrid(DYNAMICS_CSS), false);
});

test('J-18 positive control: сплошная сетка ловится', () => {
  assert.equal(dashedGrid(DYNAMICS_CSS.replace('stroke-dasharray: 2 4;', '')), true);
});

test('J-08 positive control: тень уровня, целиком ушедшая в var(), не проходит молча', () => {
  assert.throws(() => elevation(TOKENS.replace(/--glass-shadow:[^;]+;/, '--glass-shadow: var(--glass-highlight), var(--shadow-contact), var(--shadow-deep);')), /литерального слоя/);
});

test('J-08 positive control: hover фильтра отдельно от раскрытия или без светлой подложки ловится', () => {
  const split = (path) => (path === 'site/css/shell.css'
    ? read(path).replace(".filters__control:hover,\n.filters__control[aria-expanded='true'],", ".filters__control:hover {\n}\n\n.filters__control[aria-expanded='true'],")
    : read(path));
  assert.notEqual(split('site/css/shell.css'), SHELL, 'positive control changes the shared hover rule');
  assert.deepEqual(sunkenControls(split), [".filters__control:hover, .filters__control[aria-expanded='true']"]);
  const flat = (path) => (path === 'site/css/blocks/insights.css' ? read(path).replace(/(\.insight-search__reset:hover \{[^}]*?)background: var\(--control-raised-hover\);/, '$1') : read(path));
  assert.deepEqual(sunkenControls(flat), ['.insight-search__reset:hover']);
});

/* Контраст по токенам (D-28): красный тег — тон долей --tone-tint поверх подложки строки, белой долей --row-*-strength над карточкой */
const rgb = (hex) => [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
const mixRgb = (a, b, share) => a.map((channel, index) => channel * share + b[index] * (1 - share));
const luminance = (color) => {
  const linear = color.map((channel) => (channel / 255 <= 0.04045 ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
};
const contrast = (a, b) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

/* J-69: яркость фона под стеклом — токен темы `--glass-backdrop-brightness`; литерал в .glass тоже читается */
function popupContrast(tokens, shell) {
  const written = ruleBody(shell, '.glass').match(/brightness\(([^;]*?)\);/)?.[1] ?? '100%';
  const value = written.startsWith('var(') ? token(tokens, written.slice(4, -1)) : written;
  const brightness = Number(value.replace('%', '')) / 100;
  const behind = [255, 255, 255].map(value => value * brightness);
  const base = mixRgb(rgb(token(tokens, '--glass-tint')), behind, percent(token(tokens, '--glass-opacity')) / 100);
  // Самый светлый блик стекла: белый с alpha 0.06 поверх заливки.
  return contrast(rgb(token(tokens, '--color-text-secondary')), mixRgb([255, 255, 255], base, 0.06));
}

test('J-14 popup preserves AA for secondary text over the brightest background', () => {
  assert.ok(popupContrast(TOKENS, SHELL) >= 4.5);
  const transparent = TOKENS.replace(/--glass-opacity:\s*\d+%/, '--glass-opacity: 62%').replace(/--glass-backdrop-brightness:\s*55%/, '--glass-backdrop-brightness: 100%');
  assert.ok(popupContrast(transparent, SHELL) < 4.5, 'positive control: прозрачное окно без затемнения фона ухудшает читаемость');
});

/* Неделя 16–22.11: окно и подсказка не просвечивают цветом карточек под ними — свечение статуса не проступает пятном */
const WINDOW_MIN_OPACITY = 90;
test('окно и подсказка плотные в обеих темах: заливка стекла не меньше 90 %', () => {
  const light = TOKENS.slice(TOKENS.indexOf(":root[data-theme='light']"));
  const opacities = [TOKENS, light].map((tokens) => percent(token(tokens, '--glass-opacity')));
  assert.equal(opacities.length, 2);
  assert.notEqual(light.length, TOKENS.length, 'positive control: светлый блок найден');
  for (const value of opacities) assert.ok(value >= WINDOW_MIN_OPACITY, `заливка окна ${value}% — карточки под ним проступят пятнами`);
  assert.match(ruleBody(SHELL, '.glass'), /background:\s*var\(--glass-sheen\),\s*var\(--glass-fill\)/, 'окно берёт заливку из --glass-fill');
});
function redTagOnRows(tokens) {
  const negative = rgb(token(tokens, '--color-negative'));
  const surface = rgb(token(tokens, '--color-surface'));
  const tint = percent(token(tokens, '--tone-tint')) / 100;
  return ['--row-hover-strength', '--row-selected-strength'].map((name) => {
    const row = mixRgb([255, 255, 255], surface, percent(token(tokens, name)) / 100);
    return [name, contrast(negative, mixRgb(negative, row, tint))];
  }).filter(([, ratio]) => ratio < 4.5).map(([name]) => name);
}

test('J-08 красный тег на подложке тона проходит AA и в наведённой, и в выбранной строке', () => {
  assert.match(token(TOKENS, '--row-hover'), /var\(--row-hover-strength\)/);
  assert.match(token(TOKENS, '--row-selected'), /var\(--row-selected-strength\)/);
  assert.deepEqual(redTagOnRows(TOKENS), []);
});

test('J-08 positive control: прежняя подложка строки 6 % опускает красный тег ниже AA', () => {
  assert.deepEqual(redTagOnRows(TOKENS.replace(/--row-selected-strength:[^;]+;/, '--row-selected-strength: 6%;')), ['--row-selected-strength']);
});

/* J-15: период шапки и блока — белый текст с иконкой без подложки, подложка появляется при наведении */
const platedPeriods = (shell) => ['.filters__control--period', '.card__period--control']
  .filter((selector) => /background:\s*var\(--control-raised\)|box-shadow:\s*var\(--control-raised-edge\)/.test(ruleBody(shell, selector)));

test('J-15 период шапки и блока без плашки, как в макете', () => {
  assert.deepEqual(platedPeriods(SHELL), []);
  assert.match(groupedRuleBody(SHELL, ".card__period--control:hover, .card__period--control[aria-expanded='true']"), /background:\s*var\(--control-raised-hover\)/);
});

test('J-15 positive control: период на приподнятой плашке ловится', () => {
  const plated = SHELL.replace(/(\.filters__control--period \{[^}]*?)color:/, '$1background: var(--control-raised);\n  color:');
  assert.notEqual(plated, SHELL);
  assert.deepEqual(platedPeriods(plated), ['.filters__control--period']);
});
