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

const SHELL_STYLES = ['site/css/shell.css', 'site/css/tokens.css'];
const BLOCK_STYLES = listed('site/css/', '.css').filter((path) => !SHELL_STYLES.includes(path));
const BLOCK_MODULES = listed('site/js/blocks/', '.js');

const HEAD_PART = /(^|[\s,>+~(])\.card__(head|title|tools|note|period|action|ai|ai-badge|icon)\b/;
const SURFACE = /^(background(-[\w-]+)?|border(-[\w-]+)?|padding(-[\w-]+)?|box-shadow)$/;

function rules(css) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, selector, body]) => [selector.trim().replace(/\s+/g, ' '), body]);
}

function headOffences(css) {
  return rules(css).filter(([selector]) => HEAD_PART.test(selector)).map(([selector]) => selector);
}

/* Модификатор карточки без состояния не меняет поверхность; состояния (.is-expanded, :has) — могут */
function surfaceOffences(css) {
  return rules(css)
    .filter(([selector]) => selector.split(',').some((part) => /^\.card--[\w-]+$/.test(part.trim())))
    .flatMap(([selector, body]) => [...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)]
      .filter(([, property]) => SURFACE.test(property))
      .map(([, property, value]) => `${selector} { ${property}: ${value.trim()} }`));
}

function headerSourceOffences(source) {
  return [
    [/setNote\(/, 'setNote вместо setHead'],
    [/['"`\s]card__/, 'класс шапки каркаса в блоке'],
    [/Сделано с AI|✦/, 'своя метка AI'],
  ].filter(([pattern]) => pattern.test(source)).map(([, offence]) => offence);
}

test('C-02 стили блоков не переопределяют шапку карточки', () => {
  for (const path of BLOCK_STYLES) assert.deepEqual(headOffences(read(path)), [], path);
});

test('C-02 модификатор карточки не меняет её поверхность: рамка, фон, отступ и тень — из каркаса', () => {
  for (const path of BLOCK_STYLES) assert.deepEqual(surfaceOffences(read(path)), [], path);
});

test('C-02 блоки собирают шапку только через setHead', () => {
  for (const path of BLOCK_MODULES) {
    const source = read(path);
    assert.deepEqual(headerSourceOffences(source), [], path);
    if (/export function render/.test(source)) assert.match(source, /block\.setHead\(/, path);
  }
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
