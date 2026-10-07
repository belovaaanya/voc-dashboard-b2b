/**
 * Сегментный переключатель (C-03): одна функция сборки и один набор стилей на все табы дашборда.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const listed = (dir, pattern) => readdirSync(new URL(dir, root), { recursive: true })
  .filter((file) => pattern.test(file))
  .map((file) => `${dir}${file}`);

const COMPONENT = 'site/js/components/segmented.js';
const COMPONENT_STYLES = 'site/css/components/segmented.css';
const TAB_USERS = ['site/js/header.js', 'site/js/blocks/dynamics.js', 'site/js/blocks/antidrivers.js', 'site/js/blocks/insights.js', 'site/js/blocks/verbatim-cards.js'];
const SCRIPTS = [...listed('site/js/', /\.m?js$/), ...listed('site/', /\.html$/)].filter((path) => path !== COMPONENT);
const STYLES = [...listed('site/css/', /\.css$/), ...listed('site/', /\.html$/)].filter((path) => path !== COMPONENT_STYLES);

const ownTablist = (source) => /\brole\b['"`]?\s*[,=:]\s*['"`]tab(list)?\b/.test(source);
const ownTabStyles = (css) => /\[\s*aria-selected\b|\.segmented/.test(css.replace(/\/\*[\s\S]*?\*\//g, ''));

test('C-03 guard читает скрипты и стили', () => {
  assert.ok(SCRIPTS.length > 5 && STYLES.length > 5, `скриптов ${SCRIPTS.length}, стилей ${STYLES.length}`);
});

test('C-03 роль tablist и tab выставляет только segmented.js', () => {
  for (const path of SCRIPTS) assert.equal(ownTablist(read(path)), false, path);
});

test('C-03 выбранный таб и сам переключатель стилизуются только в components/segmented.css', () => {
  for (const path of STYLES) assert.equal(ownTabStyles(read(path)), false, path);
});

test('C-03 все пять мест с табами собирают их через segmented()', () => {
  for (const path of TAB_USERS) assert.match(read(path), /segmented\(\{/, path);
});

test('C-03 компонент держит контракт табов: роли, выбор, клавиатура и возврат фокуса', () => {
  const source = read(COMPONENT);
  assert.match(source, /setAttribute\('role', 'tablist'\)/);
  assert.match(source, /setAttribute\('role', 'tab'\)/);
  assert.match(source, /setAttribute\('aria-selected'/);
  assert.match(source, /tabIndex = /);
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) assert.match(source, new RegExp(key), key);
  assert.match(source, /restoreFocus\(host, label, tab\)/);
  assert.match(read(COMPONENT_STYLES), /\.segmented__tab\[aria-selected='true'\]/);
});

test('C-03 positive control: свой tablist и свой стиль таба в любой записи обязаны быть пойманы', () => {
  const scripts = [
    "group.setAttribute('role', 'tablist');",
    'tab.setAttribute("role", "tab");',
    'tab.setAttribute(`role`, `tab`);',
    "group.role = 'tablist';",
    "Object.assign(tab, { role: 'tab' });",
    '<div role="tablist" aria-label="Вид">',
  ];
  for (const source of scripts) assert.equal(ownTablist(source), true, source);
  assert.equal(ownTablist("panel.setAttribute('role', 'tabpanel'); row.setAttribute('role', 'status');"), false);

  const styles = [
    ".chart-scale__tab[aria-selected='true'] { color: white; }",
    '.x[aria-selected="true" i] { color: white; }',
    '.x[ aria-selected = "true" ] { color: white; }',
    '.x:not([aria-selected="false"]) { color: white; }',
    '.card .segmented__tab { height: 24px; }',
  ];
  for (const css of styles) assert.equal(ownTabStyles(css), true, css);
  assert.equal(ownTabStyles('.heatmap tr.is-focused { outline: 0; } .insight-row[aria-pressed="true"] { color: white; }'), false);
});
