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
const STYLE_SOURCES = [
  ...listed('site/css/', '.css').filter((path) => path !== 'site/css/tokens.css').map((path) => [path, read(path)]),
  ...listed('site/', '.html').map((path) => [path, (read(path).match(/<style>([\s\S]*?)<\/style>/g) ?? []).join('\n')]),
];
const TYPE_PROPERTIES = /^(font|font-size|font-weight|font-family|font-style|line-height|letter-spacing)$/;
const ROLE_FONT = /^(var\(--type-[\w-]+\)|inherit)$/;
const ROLE_TRACKING = /^var\(--tracking-[\w-]+\)$/;

function declarations(css) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([\w-]+)\s*:\s*([^;{}]+);/g)]
    .map(([, property, value]) => [property, value.trim()]);
}

function typeOffences(css) {
  return declarations(css)
    .filter(([property]) => TYPE_PROPERTIES.test(property))
    .filter(([property, value]) => !(property === 'font' && ROLE_FONT.test(value)) && !(property === 'letter-spacing' && ROLE_TRACKING.test(value)))
    .map(([property, value]) => `${property}: ${value}`);
}

const roleSize = (name) => Number(TOKENS.match(new RegExp(`--type-${name}:\\s*\\d+\\s+(\\d+)px`))?.[1]);
const ROLES = [...TOKENS.matchAll(/--type-([\w-]+):/g)].map(([, name]) => name);

test('C-01 вне tokens.css шрифт задаётся только ролью: font: var(--type-*) и letter-spacing: var(--tracking-*)', () => {
  for (const [path, css] of STYLE_SOURCES) assert.deepEqual(typeOffences(css), [], path);
});

test('C-01 positive control: размер, начертание и трекинг литералом обязаны быть пойманы, роль — нет', () => {
  const offender = '.a { font-size: 12px; font-weight: var(--weight-medium); } .b { letter-spacing: -0.02em; font: 500 12px/1.4 sans-serif; }';
  assert.deepEqual(typeOffences(offender), ['font-size: 12px', 'font-weight: var(--weight-medium)', 'letter-spacing: -0.02em', 'font: 500 12px/1.4 sans-serif']);
  assert.deepEqual(typeOffences('.c { font: var(--type-caption); letter-spacing: var(--tracking-value); } .d { font: inherit; }'), []);
});

test('C-01 каждая роль, на которую ссылаются стили, объявлена в tokens.css', () => {
  for (const [path, css] of STYLE_SOURCES) {
    for (const [, kind, name] of css.matchAll(/var\(--(type|tracking)-([\w-]+)\)/g)) {
      assert.match(TOKENS, new RegExp(`--${kind}-${name}:`), `${path}: --${kind}-${name}`);
    }
  }
});

test('V-33 роли не мельче 12 px, подписи осей — не мельче 11 px', () => {
  assert.ok(ROLES.length >= 5, `ролей ${ROLES.length}`);
  for (const name of ROLES) {
    assert.ok(roleSize(name) >= (name === 'axis' ? 11 : 12), `--type-${name}: ${roleSize(name)} px`);
  }
});

test('C-01 блоки не задают шрифт из JS в обход ролей', () => {
  for (const path of listed('site/js/', '.js')) {
    assert.doesNotMatch(read(path), /\.style\.(font|fontSize|fontWeight|lineHeight|letterSpacing)\b|'(font-size|font-weight|letter-spacing)'/, path);
  }
});
