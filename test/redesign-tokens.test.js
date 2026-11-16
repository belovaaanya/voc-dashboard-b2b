/** J-?: общие токены по редизайну (Figma): один коридор плана везде (подложку карточки делает #218). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const TOKENS = read('site/css/tokens.css');
const at = TOKENS.indexOf(":root[data-theme='light']");
const DARK = TOKENS.slice(0, at);
const LIGHT = TOKENS.slice(at);
const token = (block, name) => block.match(new RegExp(`^\\s*--${name}:\\s*([^;]+);`, 'm'))?.[1].trim();

test('один коридор плана: стопы 30 % и 75 % из общих токенов, пара темы', () => {
  assert.deepEqual([token(LIGHT, 'color-plan-band-mid'), token(LIGHT, 'color-plan-band')],
    ['rgba(195, 243, 205, 0.2)', 'rgba(87, 210, 112, 0.2)']);
  assert.deepEqual([token(DARK, 'color-plan-band-mid'), token(DARK, 'color-plan-band')],
    ['rgba(195, 243, 205, 0.05)', 'rgba(87, 210, 112, 0.14)']);
  assert.match(token(DARK, 'plan-band-gradient'), /transparent, var\(--color-plan-band-mid\) 30%, var\(--color-plan-band\) 75%/);
  const chart = read('site/js/blocks/dynamics.js');
  assert.match(chart, /chart-plan-band-stop--mid', \{ offset: 0\.3 \}/);
  assert.match(chart, /'chart-plan-band-stop', \{ offset: 0\.75 \}/);
});
