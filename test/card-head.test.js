/**
 * Карточка (C-02): поверхность и шапка одни на все блоки — каркас задаёт их в shell.css
 * и block.js, блоки их не переопределяют и не собирают шапку сами.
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
const BLOCK_STYLES = listed('site/css/blocks/', '.css');
const BLOCK_MODULES = listed('site/js/blocks/', '.js');
const SHELL_TOKENS = new Set([...TOKENS.matchAll(/(--[\w-]+)\s*:/g)].map(([, name]) => name));

const HEAD_PARTS = '(head|title|tools|marker|note|period|action|ai|ai-badge|icon)';
/* Шапку достают и в обход её классов: атрибутом class и прямым потомком карточки — у карточки их два, шапка и тело */
const HEAD_PART = new RegExp(`(?<![\\w-])card__${HEAD_PARTS}(?![\\w-])|\\bh2\\b|\\[\\s*class\\b[^\\]]*?(?<![a-z])(card|${HEAD_PARTS.slice(1, -1)})(?![a-z])|\\.card(--[\\w-]+)?\\s*>(?!\\s*\\.card__body\\b)`, 'i');
const SURFACE = /^(background(-[\w-]+)?|border(-[\w-]+)?|padding(-[\w-]+)?|box-shadow)$/;
const MODIFIER = /^([a-z][\w-]*)?(\.card(--[\w-]+)?)+$/;

const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

function rules(css) {
  return [...stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, selector, body]) => [selector.trim().replace(/\s+/g, ' '), body]);
}

/* Последняя декларация блока бывает без «;» */
const declarations = (body) => [...body.matchAll(/([\w-]+)\s*:\s*([^;]+)(?:;|$)/g)].map(([, property, value]) => [property.toLowerCase(), value.trim()]);

function headOffences(css) {
  return rules(css).filter(([selector]) => HEAD_PART.test(selector)).map(([selector]) => selector);
}

/* Карточка без состояния — в том числе под предком или с :not() — не меняет поверхность; состояния (.is-expanded, :has) — могут */
const lastCompound = (part) => part.trim().split(/\s*[\s>+~]\s*/).pop().replace(/:not\([^)]*\)/g, '');
const isModifier = (selector) => selector.split(',').some((part) => MODIFIER.test(lastCompound(part)));

function surfaceOffences(css) {
  return rules(css).flatMap(([selector, body]) => declarations(body)
    .filter(([property]) => SHELL_TOKENS.has(property) || (isModifier(selector) && SURFACE.test(property)))
    .map(([property, value]) => `${selector} { ${property}: ${value} }`));
}

function headerSourceOffences(source) {
  const code = stripComments(source);
  const offences = [
    [/setNote\(/, 'setNote вместо setHead'],
    [new RegExp(`(?<![\\w-])card__(${HEAD_PARTS.slice(1, -1)}|\\$\\{)(?![\\w-])|['"\`]__${HEAD_PARTS}\\b`), 'класс шапки каркаса в блоке'],
    [/querySelector(All)?\(\s*['"`][^'"`]*\bh2\b/, 'заголовок карточки из блока'],
    [/Сделано с AI|✦/, 'своя метка AI'],
  ].filter(([pattern]) => pattern.test(code)).map(([, offence]) => offence);
  const draws = /block\.(setContent|setState)\(/.test(code);
  if (draws && !/block\.setHead\(/.test(code)) offences.push('рисует блок без setHead');
  return offences;
}

test('C-02 guard читает стили и модули блоков', () => {
  assert.ok(BLOCK_STYLES.length > 0 && BLOCK_MODULES.length > 0, `стилей ${BLOCK_STYLES.length}, модулей ${BLOCK_MODULES.length}`);
});

test('C-02 стили блоков не переопределяют шапку карточки', () => {
  for (const path of BLOCK_STYLES) assert.deepEqual(headOffences(read(path)), [], path);
});

test('C-02 модификатор карточки не меняет её поверхность, блоки не переопределяют токены каркаса', () => {
  for (const path of BLOCK_STYLES) assert.deepEqual(surfaceOffences(read(path)), [], path);
});

test('C-02 блоки собирают шапку только через setHead', () => {
  for (const path of BLOCK_MODULES) assert.deepEqual(headerSourceOffences(read(path)), [], path);
});

test('C-02 positive control: переопределение заголовка, отступ модификатора и своя метка AI обязаны быть пойманы', () => {
  assert.deepEqual(headOffences('.card--dynamics .card__title { color: red; } .card--metric .card__body { flex: 1; }'), ['.card--dynamics .card__title']);
  assert.deepEqual(
    surfaceOffences('.card--verbatim { min-height: 1px; padding: 20px; } .card--dynamics.is-expanded { background: black; }'),
    ['.card--verbatim { padding: 20px }'],
  );
  assert.deepEqual(
    headerSourceOffences("block.setNote(element('span', 'card__note', '✦ Сделано с AI'));"),
    ['setNote вместо setHead', 'класс шапки каркаса в блоке', 'своя метка AI'],
  );
  assert.deepEqual(headerSourceOffences("block.setHead({ ai: true }); element('div', 'verbatim-card__head');"), []);
});

test('C-02 positive control: обходы guard шапки обязаны быть пойманы', () => {
  const head = [
    '.card--x [class~=card__title] { color: red }',
    '.card--x h2 { color: red }',
    '.card--x :is(.card__tools) { gap: 0 }',
    '.card--metric [class$="title"] { color: red }',
    '.card--metric > :first-child { gap: 0 }',
  ];
  for (const css of head) assert.equal(headOffences(css).length, 1, css);
  assert.deepEqual(headOffences('.verbatim-card__title-row { gap: 0 } .card__title-row { gap: 0 } .card--x > .card__body { gap: 0 } .heatmap [class^="tone-"] { color: red }'), []);

  const surface = [
    '.card--x { padding: 0 }',
    '.card.card--x { padding: 0; }',
    'section.card--x { border: 0; }',
    '.card--metric.card--metric-big { background: red; }',
    '.card--x { --card-surface: none; }',
    '.verbatim-list { --color-card-border: transparent; }',
    '.card--metric:not(.x) { padding: 0 }',
    '#metrics .card--metric { padding: 0 }',
    '.column .card { border: 0 }',
  ];
  for (const css of surface) assert.equal(surfaceOffences(css).length, 1, css);
  assert.deepEqual(surfaceOffences('.card--x:hover { background: red } .summary--up { --summary-accent: var(--color-positive) }'), []);

  const sources = [
    "element('h2', 'card' + '__title');",
    "block.element.querySelector('.card__tools').append(node);",
    'export function tally() { return (block) => block.setContent(node); }',
    "element('h2', `card__${'title'}`);",
    "block.element.querySelector('h2').textContent = 'x';",
  ];
  for (const source of sources) assert.equal(headerSourceOffences(source).length, 1, source);
  assert.deepEqual(headerSourceOffences('/* шапка — .card__note каркаса */ block.setHead(); block.setContent(node);'), []);
});

test('C-02 заголовок карточки-шапки страницы скрыт с экрана: страницу называет h1 шапки, у обычной карточки — виден', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { createBlock } = await import('../site/js/shell/block.js');
  const pageHead = createBlock({ title: 'VOC-дайджест', modifier: 'card--digest-summary card--page-head card--bare' });
  const title = () => pageHead.element.querySelector('.card__title');
  assert.ok(title().classList.contains('visually-hidden'), 'до setTitle');
  pageHead.setTitle('Подбор инцидентов · НИБ');
  assert.ok(title().classList.contains('visually-hidden'), 'после setTitle: имя остаётся для screen reader');
  assert.equal(title().textContent, 'Подбор инцидентов · НИБ');
  const card = createBlock({ title: 'Динамика VOC', modifier: 'card--dynamics card--page-headline' });
  card.setTitle('Динамика VOC');
  assert.ok(!card.element.querySelector('.card__title').classList.contains('visually-hidden'), 'похожий модификатор не скрывает');
  card.setTitle('Динамика VOC', null, { hidden: true });
  assert.ok(card.element.querySelector('.card__title').classList.contains('visually-hidden'), 'явное hidden работает как раньше');
});
