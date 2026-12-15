/**
 * Типографические роли (C-01, V-33, D-48): шрифт задаётся только ролью из tokens.css.
 * Проверка статическая — по исходникам стилей, страниц и блоков.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const listed = (dir, extension) => readdirSync(new URL(dir, root), { recursive: true })
  .filter((file) => file.endsWith(extension))
  .map((file) => `${dir}${file}`);

const TOKENS = read('site/css/tokens.css');
const STYLE_ATTRIBUTE = /\sstyle\s*=\s*(["'])([\s\S]*?)\1/gi;
const pageStyles = (html) => [
  ...[...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(([, css]) => css),
  ...[...html.matchAll(STYLE_ATTRIBUTE)].map(([, , inline]) => `[style] { ${inline} }`),
].join('\n');
const STYLE_SOURCES = [
  ...listed('site/css/', '.css').filter((path) => path !== 'site/css/tokens.css').map((path) => [path, read(path)]),
  ...listed('site/', '.html').map((path) => [path, pageStyles(read(path))]),
];
const TYPE_PROPERTIES = /^(font|font-[\w-]+|line-height|letter-spacing)$/;
const TYPE_TOKENS = /^--(type|tracking|font)-/;
const ROLE_FONT = /^(var\(--type-[\w-]+\)|inherit)$/;
const ROLE_TRACKING = /^var\(--tracking-[\w-]+\)$/;
/* Единственная типографская декларация вне ролей: моноширинные цифры для всех элементов (C-01) */
const TABULAR = /^font-variant-numeric: tabular-nums( !important)?$/;

const unescapeCss = (css) => css
  .replace(/\\([0-9a-f]{1,6})\s?/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
  .replace(/\\(.)/g, '$1');

/* Последняя декларация блока бывает без «;» — граница декларации и «;», и «}»; префикс браузера свойство не меняет */
function declarations(css) {
  return [...unescapeCss(css.replace(/\/\*[\s\S]*?\*\//g, '')).matchAll(/([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g)]
    .map(([, property, value]) => [property.toLowerCase().replace(/^-[a-z]+-/, ''), value.trim()]);
}

function typeOffences(css) {
  return declarations(css)
    .filter(([property]) => TYPE_PROPERTIES.test(property) || TYPE_TOKENS.test(property))
    .filter(([property, value]) => !(property === 'font' && ROLE_FONT.test(value)) && !(property === 'letter-spacing' && ROLE_TRACKING.test(value)))
    .map(([property, value]) => `${property}: ${value}`)
    .filter((declaration) => !TABULAR.test(declaration));
}

/* Резиновая роль (`clamp(минимум, …, максимум)`) проверяется по нижней границе: мельче неё кегль не станет */
/* Начертание роли — число (Styrene) или токен начертания темы (Manrope, J-?) */
const roleSizes = (name) => [...TOKENS.matchAll(new RegExp(`--type-${name}:\\s*(?:italic\\s+)?(?:\\d+|var\\(--weight-[\\w-]+\\))\\s+(?:clamp\\()?(\\d+)px`, 'g'))].map(([, size]) => Number(size));
const ROLES = [...new Set([...TOKENS.matchAll(/--type-([\w-]+):/g)].map(([, name]) => name))];
const JS_TYPE = /\.style\.(font\w*|lineHeight|letterSpacing|cssText)\b|\.style\s*\[|\.style\s*=(?!=)|\bstyle\s*:\s*\\?['"`][^'"`]*:|<[a-z][^>\n]*\sstyle\s*=|setAttribute\(\s*['"`]style['"`]|['"`](font(-[\w-]+)?|line-height|letter-spacing)['"`]\s*[,:]/;

test('C-01 вне tokens.css шрифт задаётся только ролью: font: var(--type-*) и letter-spacing: var(--tracking-*)', () => {
  for (const [path, css] of STYLE_SOURCES) assert.deepEqual(typeOffences(css), [], path);
});

test('C-01 positive control: размер, начертание и трекинг литералом обязаны быть пойманы, роль — нет', () => {
  const offender = '.a { font-size: 12px; font-weight: var(--weight-medium); } .b { letter-spacing: -0.02em; font: 500 12px/1.4 sans-serif; }';
  assert.deepEqual(typeOffences(offender), ['font-size: 12px', 'font-weight: var(--weight-medium)', 'letter-spacing: -0.02em', 'font: 500 12px/1.4 sans-serif']);
  assert.deepEqual(typeOffences('.c { font: var(--type-caption); letter-spacing: var(--tracking-value); } .d { font: inherit; }'), []);
});

test('C-01 positive control: обходы guard ролей обязаны быть пойманы', () => {
  const bypasses = {
    'последняя декларация без «;»': '.a { color: red; font-size: 9px }',
    'свойство в верхнем регистре': '.a { FONT-SIZE: 9px; }',
    'вариативная ось': '.a { font-variation-settings: "wght" 800; }',
    'капитель': '.a { font-variant: small-caps; }',
    'курсив': '.a { font-style: italic; }',
    'роль переопределена в блоке': '.card--x { --type-caption: 400 9px/1 serif; }',
    'трекинг переопределён в блоке': '.card--x { --tracking-value: 0; }',
    'гарнитура переопределена в блоке': '.card--x { --font-sans: serif; }',
    'экранированное свойство': '.a { fo\\nt-size: 9px; }',
    'экранированное свойство кодом': '.a { font-\\73 ize: 9px; }',
    'свойство с префиксом браузера': '.a { -webkit-font-smoothing: none; }',
  };
  for (const [name, css] of Object.entries(bypasses)) assert.equal(typeOffences(css).length, 1, name);
  assert.deepEqual(typeOffences('* { font-variant-numeric: tabular-nums !important; }'), []);
  assert.deepEqual(typeOffences('.a:hover { color: red } @media (max-width: 1300px) { .b { gap: 0 } }'), []);
});

test('C-01 positive control: стили страницы читаются из любого <style> и атрибута style', () => {
  assert.deepEqual(typeOffences(pageStyles('<style media="print">.a { font-size: 9px }</style>')), ['font-size: 9px']);
  assert.deepEqual(typeOffences(pageStyles('<p style="font-weight: 800">x</p>')), ['font-weight: 800']);
  assert.deepEqual(typeOffences(pageStyles('<p style="color: red">x</p>')), []);
});

test('C-01 каждая роль, на которую ссылаются стили, объявлена в tokens.css', () => {
  for (const [path, css] of STYLE_SOURCES) {
    for (const [, kind, name] of css.matchAll(/var\(--(type|tracking)-([\w-]+)\)/g)) {
      assert.match(TOKENS, new RegExp(`--${kind}-${name}:`), `${path}: --${kind}-${name}`);
    }
  }
});

test('V-33 роли не мельче 12 px, подписи осей — не мельче 11 px, включая переопределения в @media', () => {
  assert.ok(ROLES.length >= 5, `ролей ${ROLES.length}`);
  for (const name of ROLES) {
    const sizes = roleSizes(name);
    assert.ok(sizes.length, `--type-${name}: размер не прочитан`);
    for (const size of sizes) assert.ok(size >= (name === 'axis' ? 11 : 12), `--type-${name}: ${size} px`);
  }
});

test('C-01 блоки не задают шрифт из JS в обход ролей', () => {
  for (const path of listed('site/js/', '.js')) assert.doesNotMatch(read(path), JS_TYPE, path);
});

test('C-01 positive control: шрифт из JS в любых кавычках и через style целиком обязан быть пойман', () => {
  const bypasses = [
    "node.style.fontSize = '9px';",
    'node.style.fontFamily = "serif";',
    "node.style.cssText = 'color: red';",
    "node.setAttribute('style', 'font-weight: 800');",
    'node.style.setProperty("font-size", "9px");',
    'node.style.setProperty(`letter-spacing`, "1px");',
    "Object.assign(node.style, { 'line-height': 1 });",
    "node.style['font-size'] = '9px';",
    "svgNode('text', null, { style: 'font-size: 9px' });",
    "node.innerHTML = '<b style=\"font-size: 9px\">x</b>';",
    "node.style = 'font-size: 9px';",
  ];
  for (const source of bypasses) assert.match(source, JS_TYPE, source);
  const lawful = [
    "fill.style.setProperty('--distribution-share', `${share}%`);",
    "new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 });",
    "const style = 'compact';",
    'if (style === previous) return;',
  ];
  for (const source of lawful) assert.doesNotMatch(source, JS_TYPE, source);
});

test('J-52 числа — Styrene A, заголовки — Styrene B из установленных шрифтов, текст — Manrope; файлов Styrene в публичном репозитории нет', () => {
  for (const role of ['display', 'value', 'value-sm']) assert.match(TOKENS, new RegExp(`--type-${role}: [^;]*var\\(--font-numbers\\);`), role);
  assert.match(TOKENS, /--type-title: [^;]*var\(--font-headings\);/);
  for (const role of ['text', 'caption', 'quote', 'axis']) assert.match(TOKENS, new RegExp(`--type-${role}: [^;]*var\\(--font-sans\\);`), role);
  assert.match(TOKENS, /--font-numbers: "Styrene Numbers", var\(--font-sans\);/, 'без Styrene — Manrope');
  assert.match(TOKENS, /--font-headings: "Styrene Headings", var\(--font-sans\);/);
  const styrene = [...TOKENS.matchAll(/@font-face\s*\{[^}]*"Styrene [^}]*\}/g)].map(([rule]) => rule);
  /* J-170: у заголовков Light и Regular, J-?: Medium заголовка страницы по редизайну; у чисел — Light и Regular */
  assert.equal(styrene.length, 5);
  for (const rule of styrene) assert.doesNotMatch(rule, /url\(/, 'только local(): файл шрифта не выкладывается');
  const files = readdirSync(new URL('./', root), { recursive: true }).filter((file) => !file.startsWith('.git') && !file.startsWith('node_modules') && /styrene/i.test(file));
  assert.deepEqual(files, []);
});

/* J-?: начертания Manrope — по ролям (текст, акцент, логотип), тёмная тема на шаг тоньше светлой */
test('J-? роли Manrope берут начертание из токенов темы; тёмная на шаг тоньше; 600 — только через --weight-strong, 200 вне набора', () => {
  const light = TOKENS.slice(TOKENS.indexOf(":root[data-theme='light']"));
  const base = TOKENS.slice(0, TOKENS.indexOf(":root[data-theme='light']"));
  const weight = (block, name) => Number(block.match(new RegExp(`--weight-${name}:\\s*(\\d+);`))?.[1]);
  assert.deepEqual([weight(base, 'text'), weight(base, 'accent'), weight(base, 'logo')], [300, 400, 700], 'тёмная');
  assert.deepEqual([weight(light, 'text'), weight(light, 'accent')], [400, 500], 'светлая');
  assert.ok(Number.isNaN(weight(light, 'logo')), 'логотип одного начертания в обеих темах');
  assert.equal(weight(base, 'strong'), 600);
  assert.ok(Number.isNaN(weight(light, 'strong')), '600 одинаков в обеих темах: компенсирует контраст, а не тему');
  assert.deepEqual([weight(base, 'accent-inverse'), weight(light, 'accent-inverse')], [weight(light, 'accent'), weight(base, 'accent')],
    'инвертированная плашка — акцент другой темы');
  const segmented = readFileSync(new URL('site/css/components/segmented.css', root), 'utf8');
  assert.match(segmented, /\.segmented--lg \.segmented__tab::after,\s*\.segmented--lg \.segmented__tab\[aria-selected='true'\]\s*\{\s*font: var\(--type-caption-inverse\);\s*letter-spacing: var\(--tracking-caption-inverse\);/,
    'выбранный канал и его запас ширины — одной ролью');
  const manrope = [...base.matchAll(/--type-([\w-]+):\s*([^;]+var\(--font-sans\));/g)];
  assert.ok(manrope.length >= 8, `positive control: ролей Manrope ${manrope.length}`);
  for (const [, name, value] of manrope) assert.match(value, /^(italic )?var\(--weight-(text|accent|accent-inverse|logo|strong)\) /, `--type-${name}`);
  assert.match(base, /font-weight: 300 700;[\s\S]*font-weight: 300 700;/, 'набор Manrope — 300–700');
  assert.doesNotMatch(TOKENS, /\b(200|600) \d+px/, '200 не используется, 600 — только токеном');
  /* 600 — дельты у крупных чисел, «Ниже плана» и белый SemiBold горячих ячеек (решение пользователя); другим ролям нельзя */
  const STRONG_ROLES = new Set(['text-bold', 'caption-bold', 'heatmap-hot', 'pill-hot', 'badge-heat', 'delta-strong', 'delta-lead']);
  const strong = [...TOKENS.matchAll(/--type-([\w-]+):[^;]*var\(--weight-strong\)/g)].map(([, name]) => name);
  assert.ok(strong.includes('text-bold') && strong.includes('caption-bold'), 'positive control: роли 600 прочитаны');
  for (const name of strong) assert.ok(STRONG_ROLES.has(name), `--type-${name}: --weight-strong только у ${[...STRONG_ROLES].join(', ')}`);
});

/* J-?: роли Styrene — тем же правилом «тёмная на шаг тоньше»; числа — одним токеном, решение о шаге — отдельно */
test('J-? роли Styrene — заголовки и крупные числа — тоньше в тёмной теме на шаг', () => {
  const at = TOKENS.indexOf(":root[data-theme='light']");
  const [dark, light] = [TOKENS.slice(0, at), TOKENS.slice(at)];
  const weight = (block, name) => Number(block.match(new RegExp(`--weight-${name}:\\s*(\\d+);`))?.[1]);
  for (const name of ['title', 'page-title', 'cause', 'numbers']) {
    assert.equal(weight(light, name) - weight(dark, name), 100, `--weight-${name}: светлая на шаг жирнее тёмной`);
    if (name !== 'numbers') assert.match(dark, new RegExp(`--type-${name}: var\\(--weight-${name}\\) `));
  }
  for (const role of ['display', 'display-fit', 'value', 'value-md', 'value-lg', 'value-role', 'value-sm']) {
    assert.match(dark, new RegExp(`--type-${role}: var\\(--weight-numbers\\) `), role);
  }
  assert.match(read('site/css/shell.css'), /strong,\s*b \{\s*font: inherit;/, '<strong> не добавляет начертания сверх роли');
});
