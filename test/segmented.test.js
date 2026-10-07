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

test('C-03 все пять мест с табами собирают их через segmented()', () => {
  for (const path of TAB_USERS) assert.match(read(path), /segmented\(\{/, path);
});

test('C-03 выбранный таб стилизован в components/segmented.css', () => {
  assert.match(read(COMPONENT_STYLES), /\.segmented__tab\[aria-selected='true'\]/);
});

/* Минимальный DOM: ровно то, что трогают segmented() и element() — без jsdom в зависимостях */
const matches = (node, selector) => selector.split(',').some((part) => {
  const classes = [...part.matchAll(/\.([\w-]+)/g)].map(([, name]) => name);
  const ids = [...part.matchAll(/#([\w-]+)/g)].map(([, name]) => name);
  const attributes = [...part.matchAll(/\[([\w-]+)="([^"]*)"\]/g)];
  const own = (node.attributes.class ?? '').split(' ');
  return classes.every((name) => own.includes(name)) && ids.every((id) => node.attributes.id === id)
    && attributes.every(([, name, value]) => node.attributes[name] === value);
});

class FakeElement {
  constructor(tag) {
    Object.assign(this, { tag, children: [], attributes: {}, listeners: {}, dataset: {}, parentElement: null, textContent: '' });
  }

  set className(value) { this.attributes.class = value; }

  set id(value) { this.attributes.id = value; }

  setAttribute(name, value) { this.attributes[name] = String(value); }

  getAttribute(name) { return this.attributes[name] ?? null; }

  append(...nodes) {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes) {
    for (const node of this.children) node.parentElement = null;
    this.children = [];
    this.append(...nodes);
  }

  get isConnected() { return this === globalThis.document.body || Boolean(this.parentElement?.isConnected); }

  closest(selector) {
    for (let node = this; node; node = node.parentElement) if (matches(node, selector)) return node;
    return null;
  }

  querySelectorAll(selector) {
    return this.children.flatMap((child) => [...(matches(child, selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }

  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }

  dispatch(type, init = {}) {
    const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...init };
    for (const listener of this.listeners[type] ?? []) listener(event);
    return event;
  }

  focus() { globalThis.document.activeElement = this; }
}

const CHANNELS = [{ value: 'abm', label: 'АБМ' }, { value: 'web', label: 'Веб' }, { value: 'ops', label: 'Операции' }];

/* Карточка с двумя переключателями; выбор перерисовывает её целиком, как блоки дашборда */
async function mountCard(selected = 'abm') {
  globalThis.document = { createElement: (tag) => new FakeElement(tag), body: new FakeElement('body'), activeElement: null };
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

test('D-53 таб с кодом: полная подпись в подсказке и скрытым текстом, видимым остаётся код', async () => {
  globalThis.document = { createElement: (tag) => new FakeElement(tag), body: new FakeElement('body'), activeElement: null };
  const { segmented } = await import(`../${COMPONENT}`);
  const group = segmented({
    label: 'Канал',
    options: [{ value: 'АБМ', label: 'АБМ', title: 'Мобильный банк для бизнеса' }, { value: 'X', label: 'X', title: 'X' }, { value: 'Y', label: 'Y' }],
    selected: 'АБМ',
    onSelect: () => {},
  });
  const [coded, same, plain] = group.children;
  assert.equal(coded.textContent, 'АБМ');
  assert.equal(coded.title, 'Мобильный банк для бизнеса');
  assert.deepEqual(coded.children.map((child) => [child.attributes.class, child.textContent]), [['visually-hidden', ' — Мобильный банк для бизнеса']]);
  assert.deepEqual([same.children.length, plain.children.length, plain.title], [0, 0, undefined]);
});
