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

test('один коридор плана: стопы 30 %, 75 % и край из общих токенов, линейные в обеих темах', () => {
  /* По макетам плитки роли: один цвет темы, α линейно от 0; стопы 30 % и 75 % на этой прямой */
  const names = ['color-plan-band-mid', 'color-plan-band-high', 'color-plan-band'];
  const dark = names.map((name) => token(DARK, name));
  const light = names.map((name) => token(LIGHT, name));
  assert.deepEqual(dark, ['rgba(45, 218, 147, 0.04)', 'rgba(45, 218, 147, 0.1)', 'rgba(45, 218, 147, 0.133)'], 'тёмная — 5415:21');
  assert.deepEqual(light, ['rgba(127, 243, 175, 0.12)', 'rgba(127, 243, 175, 0.24)', 'rgba(127, 243, 175, 0.3)'], 'светлая — 5416:24');
  /* Линейность: α на 30 % и 75 % — на прямой от α левого края макета (тёмная 0; светлая ≈ 0,05 — градиент шире полосы) */
  for (const [theme, values, start] of [['тёмный', dark, 0], ['светлый', light, 0.05]]) {
    const alpha = values.map((value) => Number(value.match(/([\d.]+)\)$/)[1]));
    const at = (offset) => start + (alpha[2] - start) * offset;
    assert.ok(Math.abs(alpha[0] - at(0.3)) < 0.006 && Math.abs(alpha[1] - at(0.75)) < 0.006, `${theme} коридор — линейный`);
  }
  assert.match(token(DARK, 'plan-band-gradient'),
    /transparent, var\(--color-plan-band-mid\) 30%, var\(--color-plan-band-high\) 75%, var\(--color-plan-band\)\)/);
  const chart = read('site/js/blocks/dynamics.js');
  assert.match(chart, /chart-plan-band-stop--mid', \{ offset: 0\.3 \}/);
  assert.match(chart, /chart-plan-band-stop--high', \{ offset: 0\.75 \}/);
  assert.match(chart, /'chart-plan-band-stop', \{ offset: 1 \}/);
  assert.match(read('site/css/blocks/dynamics.css'), /\.chart-plan-band-stop--clear\s*\{\s*stop-color: var\(--color-plan-band-mid\);\s*stop-opacity: 0;/,
    'край графика — без серого, как у мини-линий');
  /* Радиус коридора плитки роли — 10 по макетам обеих тем, своего значения у светлой нет */
  assert.equal(token(DARK, 'radius-band-tile'), '10px');
  assert.equal(token(LIGHT, 'radius-band-tile'), undefined);
});
