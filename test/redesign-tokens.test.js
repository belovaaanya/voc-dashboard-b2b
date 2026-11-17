/** J-?: общие токены по редизайну (Figma): подложка карточки светлой темы и один коридор плана везде. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const TOKENS = read('site/css/tokens.css');
const at = TOKENS.indexOf(":root[data-theme='light']");
const DARK = TOKENS.slice(0, at);
const LIGHT = TOKENS.slice(at);
const token = (block, name) => block.match(new RegExp(`^\\s*--${name}:\\s*([^;]+);`, 'm'))?.[1].trim();

test('подложка карточки светлой темы — 1 в 1 по макету: рамка 1 px белая, тень и свечение', () => {
  assert.equal(token(LIGHT, 'color-card-border'), '#FFFFFF');
  assert.equal(token(LIGHT, 'card-border-width'), '1px');
  assert.equal(token(LIGHT, 'card-glow'), 'inset 0 0 8px rgba(255, 255, 255, 0.32)');
  assert.match(token(LIGHT, 'card-shadow'), /0 14px 18px rgba\(51, 51, 89, 0\.06\)/);
  assert.match(token(LIGHT, 'card-fill'), /rgba\(255, 255, 255, 0\), rgba\(255, 255, 255, 0\.8\)/);
  assert.equal(token(DARK, 'card-border-width'), 'var(--hairline)', 'тёмная — прежняя волосяная рамка');
  assert.match(read('site/css/shell.css'), /border: var\(--card-border-width\) solid var\(--color-card-border\);/);
});

test('один коридор плана: стопы 30 %, 75 % и край из общих токенов, тройка темы', () => {
  /* Светлая — прежняя: плато с 75 % (high = band) */
  assert.deepEqual([token(LIGHT, 'color-plan-band-mid'), token(LIGHT, 'color-plan-band-high'), token(LIGHT, 'color-plan-band')],
    ['rgba(195, 243, 205, 0.2)', 'var(--color-plan-band)', 'rgba(87, 210, 112, 0.2)']);
  /* Тёмная — по макету 5415:21: один #2DDA93, α линейно 0 → 0,133; стопы 30 % и 75 % на этой прямой */
  const dark = ['color-plan-band-mid', 'color-plan-band-high', 'color-plan-band'].map((name) => token(DARK, name));
  assert.deepEqual(dark, ['rgba(45, 218, 147, 0.04)', 'rgba(45, 218, 147, 0.1)', 'rgba(45, 218, 147, 0.133)']);
  const alpha = dark.map((value) => Number(value.match(/([\d.]+)\)$/)[1]));
  assert.ok(Math.abs(alpha[0] - alpha[2] * 0.3) < 0.002 && Math.abs(alpha[1] - alpha[2] * 0.75) < 0.002, 'тёмный коридор — линейный');
  assert.match(token(DARK, 'plan-band-gradient'),
    /transparent, var\(--color-plan-band-mid\) 30%, var\(--color-plan-band-high\) 75%, var\(--color-plan-band\)\)/);
  const chart = read('site/js/blocks/dynamics.js');
  assert.match(chart, /chart-plan-band-stop--mid', \{ offset: 0\.3 \}/);
  assert.match(chart, /chart-plan-band-stop--high', \{ offset: 0\.75 \}/);
  assert.match(chart, /'chart-plan-band-stop', \{ offset: 1 \}/);
  /* Радиус коридора плитки роли: тёмная 10 по макету, светлая — общий радиус мини-линий */
  assert.equal(token(DARK, 'radius-band-tile'), '10px');
  assert.equal(token(LIGHT, 'radius-band-tile'), 'var(--radius-plan-band-line)');
});
