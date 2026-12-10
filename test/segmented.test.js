/**
 * Сегментный переключатель (C-03): одна функция сборки и один набор стилей на все табы дашборда.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

import { FakeElement, installFakeDocument } from './fake-dom.js';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const listed = (dir, pattern) => readdirSync(new URL(dir, root), { recursive: true })
  .filter((file) => pattern.test(file))
  .map((file) => `${dir}${file}`);

const COMPONENT = 'site/js/components/segmented.js';
const COMPONENT_STYLES = 'site/css/components/segmented.css';
/* J-50: календарь событий — лента с чипами-фильтрами, вкладок у него нет */
const TAB_USERS = ['site/js/shell/header.js', 'site/js/blocks/dynamics.js', 'site/js/blocks/antidrivers.js', 'site/js/blocks/verbatim-cards.js'];
const SCRIPTS = [...listed('site/js/', /\.m?js$/), ...listed('site/', /\.html$/)].filter((path) => path !== COMPONENT);
const STYLES = [...listed('site/css/', /\.css$/), ...listed('site/', /\.html$/)].filter((path) => path !== COMPONENT_STYLES);

const ownTablist = (source) => /\brole\b['"`]?\s*[,=:]\s*['"`]tab(list)?\b|['"`]tab(list)?['"`]/.test(source);
const ownTabStyles = (css) => /\[\s*aria-selected\b|\[\s*role\s*[~|^$*]?=\s*['"]?tab|\.segmented/i.test(css.replace(/\/\*[\s\S]*?\*\//g, ''));

test('C-03 guard читает скрипты и стили', () => {
  assert.ok(SCRIPTS.length > 5 && STYLES.length > 5, `скриптов ${SCRIPTS.length}, стилей ${STYLES.length}`);
});

test('C-03 роль tablist и tab выставляет только segmented.js', () => {
  for (const path of SCRIPTS) assert.equal(ownTablist(read(path)), false, path);
});

test('C-03 выбранный таб и сам переключатель стилизуются только в components/segmented.css', () => {
  for (const path of STYLES) assert.equal(ownTabStyles(read(path)), false, path);
});

test('C-03 все четыре места с табами собирают их через segmented()', () => {
  for (const path of TAB_USERS) assert.match(read(path), /segmented\(\{/, path);
});

test('C-03 выбранный таб стилизован в components/segmented.css', () => {
  assert.match(read(COMPONENT_STYLES), /\.segmented__tab\[aria-selected='true'\]/);
});

const CHANNELS = [{ value: 'abm', label: 'АБМ' }, { value: 'web', label: 'Веб' }, { value: 'ops', label: 'Операции' }];

/* Карточка с двумя переключателями; выбор перерисовывает её целиком, как блоки дашборда */
async function mountCard(selected = 'abm') {
  installFakeDocument();
  const { segmented } = await import(`../${COMPONENT}`);
  const card = new FakeElement('section');
  card.className = 'card';
  globalThis.document.body.append(card);
  const calls = [];
  const render = (value) => {
    card.replaceChildren(
      segmented({ label: 'Вид', options: [{ value: 'a', label: 'А' }, { value: 'b', label: 'Б' }], selected: 'a', onSelect: () => {} }),
      segmented({ label: 'Канал', options: CHANNELS, selected: value, onSelect: (next) => { calls.push(next); render(next); } }),
    );
  };
  render(selected);
  const tabs = () => card.querySelector('[aria-label="Канал"]').children;
  return { calls, tabs };
}

test('C-03 роли, выбранный таб и roving tabindex', async () => {
  const { tabs } = await mountCard('web');
  const group = tabs()[0].parentElement;
  assert.equal(group.getAttribute('role'), 'tablist');
  assert.deepEqual([...tabs()].map((tab) => [tab.getAttribute('role'), tab.getAttribute('aria-selected'), tab.tabIndex]), [
    ['tab', 'false', -1], ['tab', 'true', 0], ['tab', 'false', -1],
  ]);
});

test('C-03 стрелки по кругу, Home и End выбирают таб и возвращают фокус на выбранный таб той же карточки', async () => {
  const { calls, tabs } = await mountCard('abm');
  const press = (key, init = {}) => tabs()[[...tabs()].findIndex((tab) => tab.getAttribute('aria-selected') === 'true')].dispatch('keydown', { key, ...init });

  assert.equal(press('ArrowLeft').defaultPrevented, true);
  assert.deepEqual(calls, ['ops']);
  assert.equal(globalThis.document.activeElement, tabs()[2]);
  press('ArrowRight');
  press('End');
  press('Home');
  assert.deepEqual(calls, ['ops', 'abm', 'ops', 'abm']);
  assert.equal(globalThis.document.activeElement, tabs()[0]);
});

test('C-03 повторный выбор и сочетания с модификатором не вызывают onSelect', async () => {
  const { calls, tabs } = await mountCard('abm');
  tabs()[0].dispatch('click');
  tabs()[0].dispatch('keydown', { key: 'Home' });
  assert.equal(tabs()[0].dispatch('keydown', { key: 'ArrowLeft', altKey: true }).defaultPrevented, false);
  assert.equal(tabs()[0].dispatch('keydown', { key: 'ArrowDown' }).defaultPrevented, false);
  assert.deepEqual(calls, []);
  tabs()[1].dispatch('click');
  assert.deepEqual(calls, ['web']);
});

test('C-03 недоступный таб: виден, не выбирается ни кликом, ни стрелками — клавиатура его пропускает', async () => {
  installFakeDocument();
  const { segmented } = await import(`../${COMPONENT}`);
  const calls = [];
  const options = [{ value: 'a', label: 'А' }, { value: 'b', label: 'Б', disabled: true, title: 'На этой странице только А' }, { value: 'c', label: 'В' }];
  const group = segmented({ label: 'Канал', options, selected: 'a', onSelect: (value) => calls.push(value) });
  const [first, locked, last] = group.children;
  assert.deepEqual([first, locked, last].map((tab) => tab.getAttribute('aria-disabled')), [null, 'true', null]);
  locked.dispatch('click');
  assert.deepEqual(calls, [], 'клик по недоступному');
  first.dispatch('keydown', { key: 'ArrowRight' });
  const [fromC, , onC] = segmented({ label: 'Канал', options, selected: 'c', onSelect: (value) => calls.push(value) }).children;
  onC.dispatch('keydown', { key: 'ArrowLeft' });
  assert.deepEqual(calls, ['c', 'a'], 'стрелки перескакивают недоступный');
  fromC.dispatch('click');
  assert.deepEqual(calls, ['c', 'a', 'a'], 'positive control: доступный выбирается');
});

test('C-03 targetIndex пропускает недоступные; все недоступны — выбора нет', async () => {
  const { targetIndex } = await import(`../${COMPONENT}`);
  const key = (name) => ({ key: name });
  const second = (at) => at === 1;
  assert.equal(targetIndex(key('ArrowRight'), 0, 3, second), 2);
  assert.equal(targetIndex(key('ArrowLeft'), 2, 3, second), 0);
  assert.equal(targetIndex(key('Home'), 2, 3, (at) => at === 0), 1);
  assert.equal(targetIndex(key('End'), 0, 3, (at) => at === 2), 1);
  assert.equal(targetIndex(key('ArrowRight'), 0, 3, () => true), null);
  assert.equal(targetIndex(key('ArrowRight'), 0, 3), 1, 'positive control: без недоступных — соседний');
});

test('C-03 positive control: свой tablist и свой стиль таба в любой записи обязаны быть пойманы', () => {
  const scripts = [
    "group.setAttribute('role', 'tablist');",
    'tab.setAttribute("role", "tab");',
    'tab.setAttribute(`role`, `tab`);',
    "group.role = 'tablist';",
    "Object.assign(tab, { role: 'tab' });",
    '<div role="tablist" aria-label="Вид">',
    "const TAB_ROLE = 'tab'; tab.setAttribute('role', TAB_ROLE);",
  ];
  for (const source of scripts) assert.equal(ownTablist(source), true, source);
  assert.equal(ownTablist("panel.setAttribute('role', 'tabpanel'); row.setAttribute('role', 'status');"), false);

  const styles = [
    ".chart-scale__tab[aria-selected='true'] { color: white; }",
    '.x[aria-selected="true" i] { color: white; }',
    '.x[ aria-selected = "true" ] { color: white; }',
    '.x:not([aria-selected="false"]) { color: white; }',
    '.card .segmented__tab { height: 24px; }',
    '[role="tab"] { height: 24px; }',
    '.x[ARIA-SELECTED="true"] { color: white; }',
  ];
  for (const css of styles) assert.equal(ownTabStyles(css), true, css);
  assert.equal(ownTabStyles('.heatmap tr.is-focused { outline: 0; } .insight-row[aria-pressed="true"] { color: white; }'), false);
});

test('D-53 таб с кодом: подсказка на коде, скрытом от screen reader, имя — скрытым текстом «код — подпись», видимым остаётся код', async () => {
  installFakeDocument();
  const { segmented } = await import(`../${COMPONENT}`);
  const group = segmented({
    label: 'Канал',
    options: [{ value: 'АБМ', label: 'АБМ', title: 'Мобильный банк для бизнеса' }, { value: 'X', label: 'X', title: 'X' }, { value: 'Y', label: 'Y' }],
    selected: 'АБМ',
    onSelect: () => {},
  });
  const [coded, same, plain] = group.children;
  const [code, hidden] = coded.children;
  assert.deepEqual([coded.title, code.title, code.textContent, code.attributes['aria-hidden']], [undefined, 'Мобильный банк для бизнеса', 'АБМ', 'true']);
  assert.deepEqual([hidden.attributes.class, hidden.textContent], ['visually-hidden', 'АБМ — Мобильный банк для бизнеса']);
  assert.deepEqual([same, plain].map((tab) => [tab.textContent, tab.childNodes.length, tab.title]), [['X', 1, undefined], ['Y', 1, undefined]]);
});

test('J-246 таб держит высоту страницы, пока блок перерисовывается, и отпускает её на следующем кадре', async () => {
  installFakeDocument();
  const { segmented } = await import(`../${COMPONENT}`);
  const root = { style: { minHeight: '' }, scrollHeight: 3000, clientHeight: 1000 };
  const frames = [];
  const view = {
    document: { documentElement: root, body: { getBoundingClientRect: () => ({ bottom: 2500 }) } },
    scrollY: 0,
    requestAnimationFrame: (callback) => frames.push(callback),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const heldDuringSelect = [];
  const group = segmented({ label: 'Вид', options: CHANNELS, selected: 'abm', onSelect: () => heldDuringSelect.push(root.style.minHeight) });
  group.ownerDocument = { defaultView: view };
  group.children[1].dispatch('click');
  assert.deepEqual(heldDuringSelect, ['3000px'], 'перерисовка идёт при удержанной высоте');
  assert.equal(root.style.minHeight, '3000px', 'до следующего кадра высота держится');
  frames.splice(0).forEach((frame) => frame());
  assert.equal(root.style.minHeight, '', 'на следующем кадре высота отпущена');
});
