/** Трекинг по кеглю (docs/visual-style.md, «Трекинг»): у каждой роли свой, шкала монотонна, роль и трекинг — парой. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const TOKENS = read('site/css/tokens.css');
/* Только тёмный (базовый) блок :root — светлая тема роли не вводит */
const BASE = TOKENS.slice(0, TOKENS.indexOf(":root[data-theme='light']"));
const token = (name) => BASE.match(new RegExp(`^\\s*--${name}:\\s*([^;]+);`, 'm'))?.[1].trim();
const roles = [...BASE.matchAll(/^\s*--type-([\w-]+):\s*([^;]+);/gm)].map(([, name, value]) => ({ name, value }));
/* Кегль роли: максимальный px в значении (у display-fit clamp до 96) */
const sizeOf = (value) => Math.max(...[...value.matchAll(/(\d+(?:\.\d+)?)px\//g)].map(([, px]) => Number(px)), ...[...value.matchAll(/(\d+)px\)\/|, (\d+)px\)/g)].map((m) => Number(m[1] ?? m[2])));
const em = (value) => {
  const match = value.match(/^(-?\d*\.?\d+)em$/);
  assert.ok(match, `трекинг в em: ${value}`);
  return Number(match[1]);
};

test('у каждой роли --type-* есть свой трекинг в em', () => {
  assert.ok(roles.length > 10, 'positive control: роли прочитаны');
  for (const { name } of roles) {
    const value = token(`tracking-${name}`);
    assert.ok(value, `--tracking-${name} задан`);
    em(value);
  }
});

test('шкала монотонна: чем крупнее кегль, тем плотнее; мелкое — свободнее', () => {
  const scale = roles.map(({ name, value }) => ({ name, size: sizeOf(value), tracking: em(token(`tracking-${name}`)) }))
    .sort((left, right) => right.size - left.size);
  assert.equal(scale.find(({ name }) => name === 'display').size, 96, 'positive control: кегль читается');
  for (let index = 1; index < scale.length; index += 1) {
    const [bigger, smaller] = [scale[index - 1], scale[index]];
    if (bigger.size === smaller.size) continue;
    assert.ok(bigger.tracking <= smaller.tracking, `${bigger.name} (${bigger.size}px, ${bigger.tracking}em) не свободнее ${smaller.name} (${smaller.size}px, ${smaller.tracking}em)`);
  }
  assert.ok(em(token('tracking-display')) < 0 && em(token('tracking-axis')) > 0, 'крупное — минус, мелкое — плюс');
});

test('вне tokens.css правило с font: var(--type-x) задаёт и letter-spacing: var(--tracking-x)', () => {
  const files = readdirSync(new URL('site/css/', root), { recursive: true }).filter((file) => file.endsWith('.css') && !file.endsWith('tokens.css'));
  const offences = [];
  let checked = 0;
  for (const file of files) {
    const css = read(`site/css/${file}`).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, body] of css.matchAll(/\{([^{}]*)\}/g)) {
      const font = [...body.matchAll(/font:\s*var\(--type-([\w-]+)\)/g)].at(-1)?.[1];
      if (!font) continue;
      checked += 1;
      const spacing = [...body.matchAll(/letter-spacing:\s*var\(--tracking-([\w-]+)\)/g)].at(-1)?.[1];
      if (spacing !== font && spacing !== 'caps' && spacing !== 'numeric') offences.push(`${file}: --type-${font} с ${spacing ? `--tracking-${spacing}` : 'без трекинга'}`);
    }
  }
  assert.ok(checked > 100, `positive control: правил с ролью ${checked}`);
  assert.deepEqual(offences, []);
});

test('J-? заголовок страницы плотнее прежнего −0,01em: по редизайну −0,025em, значения 28 px — между ним и 48 px', () => {
  const [title, small, value] = ['page-title', 'value-sm', 'value'].map((name) => em(token(`tracking-${name}`)));
  assert.ok(title <= -0.025, `--tracking-page-title ${title}em`);
  assert.ok(value <= small && small <= title, `${value} ≤ ${small} ≤ ${title}`);
});

test('J-? VOC 72 px по редизайну −0,069em: между 96 и 48 px шкалы', () => {
  const [display, large, value] = ['display', 'value-lg', 'value'].map((name) => em(token(`tracking-${name}`)));
  assert.equal(large, -0.069);
  assert.ok(display <= large && large <= value, `${display} ≤ ${large} ≤ ${value}`);
});
