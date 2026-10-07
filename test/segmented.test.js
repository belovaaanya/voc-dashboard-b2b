/**
 * Сегментный переключатель (C-03): одна функция сборки и один набор стилей на все табы дашборда.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const listed = (dir, extension) => readdirSync(new URL(dir, root), { recursive: true })
  .filter((file) => file.endsWith(extension))
  .map((file) => `${dir}${file}`);

const COMPONENT = 'site/js/segmented.js';
const COMPONENT_STYLES = 'site/css/components/segmented.css';
const TAB_USERS = ['site/js/header.js', 'site/js/blocks/dynamics.js', 'site/js/blocks/antidrivers.js', 'site/js/blocks/insights.js', 'site/js/blocks/verbatim-cards.js'];

const ownTablist = (source) => /'role',\s*'tab(list)?'/.test(source);
const ownTabStyles = (css) => /\[aria-selected=['"]?true['"]?\]/.test(css.replace(/\/\*[\s\S]*?\*\//g, ''));

test('C-03 роль tablist и tab выставляет только segmented.js', () => {
  for (const path of listed('site/js/', '.js').filter((path) => path !== COMPONENT)) {
    assert.equal(ownTablist(read(path)), false, path);
  }
});

test('C-03 выбранный таб стилизуется только в components/segmented.css', () => {
  for (const path of listed('site/css/', '.css').filter((path) => path !== COMPONENT_STYLES)) {
    assert.equal(ownTabStyles(read(path)), false, path);
  }
});

test('C-03 все пять мест с табами собирают их через segmented()', () => {
  for (const path of TAB_USERS) assert.match(read(path), /segmented\(\{/, path);
});

test('C-03 positive control: свой tablist и свой стиль выбранного таба обязаны быть пойманы', () => {
  assert.equal(ownTablist("group.setAttribute('role', 'tablist');"), true);
  assert.equal(ownTablist("tab.setAttribute('role', 'tab');"), true);
  assert.equal(ownTabStyles(".chart-scale__tab[aria-selected='true'] { color: white; }"), true);
  assert.equal(ownTabStyles('.heatmap tr.is-focused { outline: 0; }'), false);
});
