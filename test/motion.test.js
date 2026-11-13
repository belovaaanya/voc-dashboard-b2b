/**
 * Движение (D-56): рамка выбора переезжает, перестроенное содержимое проявляется,
 * а при prefers-reduced-motion анимаций нет ни в CSS, ни в JS.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installFakeDocument } from './fake-dom.js';

installFakeDocument();
const { changedCards, dataNodes, milliseconds, motionAllowed, reveal, revealAround, selectionOffsets, slideSelection, snapshotCards } = await import('../site/js/ui/motion.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const SHELL = read('site/css/shell.css');

test('рамка едет от краёв прошлого таба к новому', () => {
  assert.deepEqual(selectionOffsets({ left: 10, right: 50 }, { left: 100, right: 160 }), { left: -90, right: 110 });
  assert.deepEqual(selectionOffsets({ left: 100, right: 160 }, { left: 10, right: 50 }), { left: 90, right: -110 });
});

function withMotion(reduce, run) {
  const calls = [];
  const saved = [globalThis.matchMedia, globalThis.getComputedStyle];
  globalThis.matchMedia = (query) => ({ matches: reduce && query.includes('reduce') });
  globalThis.getComputedStyle = () => ({ getPropertyValue: (name) => (name === '--motion-base' ? '220ms' : 'ease') });
  const node = { animate: (...args) => calls.push(args), getBoundingClientRect: () => ({ left: 100, right: 160 }) };
  try {
    run(node);
  } finally {
    [globalThis.matchMedia, globalThis.getComputedStyle] = saved;
  }
  return calls;
}

test('при prefers-reduced-motion JS не анимирует ни рамку, ни содержимое', () => {
  assert.equal(withMotion(true, (node) => { slideSelection({ left: 0, right: 40 }, node); reveal([node]); }).length, 0);
});

test('без ограничения рамка едет по ::before, содержимое проявляется', () => {
  const calls = withMotion(false, (node) => { slideSelection({ left: 0, right: 40 }, node); reveal([node]); });
  assert.equal(calls.length, 2);
  assert.equal(calls[0][1].pseudoElement, '::before');
  assert.equal(calls[0][1].duration, 220);
  assert.deepEqual(calls[1][0][0].opacity, 0);
});

test('рамка на месте и окружение без matchMedia — без анимации', () => {
  assert.equal(withMotion(false, (node) => slideSelection({ left: 100, right: 160 }, node)).length, 0);
  assert.equal(motionAllowed(), false);
});

/* Системная просьба «без движения» выключает и CSS-анимации, и переходы */
const cssHonoursReducedMotion = (css) => assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*animation: none !important;[^@]*transition: none !important;/);

test('CSS: prefers-reduced-motion гасит анимации и переходы', () => {
  cssHonoursReducedMotion(SHELL);
});

test('positive control: снятое правило reduced-motion ловится', () => {
  assert.throws(() => cssHonoursReducedMotion(SHELL.replace('prefers-reduced-motion: reduce', 'min-width: 0')));
});

test('переезд рамки и проявление подключены к табам и к смене состояния дашборда', () => {
  const segmented = read('site/js/components/segmented.js');
  assert.match(segmented, /const next = selectedTab\(host, label\);\s*slideSelection\(from, next\);/);
  assert.match(segmented, /revealAround\(body, next\?\.closest\('\.segmented'\)\)/);
  assert.match(read('site/js/main.js'), /const before = snapshotCards\(\);\s*writeState\(next\);\s*const deferred = renderSafely\(next, \{ reveal: \{ acted: before\.acted \} \}\);[\s\S]*?revealDashboard\(before, [^;]*!deferred\.has\(body\)\)\);/);
  assert.match(read('site/css/components/segmented.css'), /\.segmented__tab\[aria-selected='true'\]::before\s*\{[^}]*border:[^}]*background:/);
});

test('токен времени читается и в ms, и в s', () => {
  assert.equal(milliseconds('220ms'), 220);
  assert.equal(milliseconds(' 0.22s'), 220);
  assert.equal(milliseconds(''), 0);
});

test('нажатый переключатель не гаснет: проявляется только перестроенное вокруг него', () => {
  const animated = [];
  const leaf = (name) => ({ name, children: [], contains: () => false, animate: () => animated.push(name) });
  const tabs = leaf('tabs');
  const legend = leaf('legend');
  const table = leaf('table');
  const toolbar = { name: 'toolbar', children: [tabs, legend], contains: (node) => node === tabs, animate: () => animated.push('toolbar') };
  const body = { children: [toolbar, table] };
  const saved = [globalThis.matchMedia, globalThis.getComputedStyle];
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '220ms' });
  try {
    revealAround(body, tabs);
    assert.deepEqual(animated, ['legend', 'table']);
    animated.length = 0;
    revealAround(body, null);
    assert.deepEqual(animated, ['toolbar', 'table']);
    /* Узел с data-steady — управление или содержимое, которое не проявляется: ни сам, ни его потомки */
    animated.length = 0;
    const steady = (node) => ({ ...node, hasAttribute: (name) => name === 'data-steady' });
    revealAround({ children: [steady(toolbar), table] }, tabs);
    assert.deepEqual(animated, ['table'], 'соседи нажатого таба внутри неподвижного узла не мигают');
    animated.length = 0;
    revealAround({ children: [steady(toolbar), steady(table)] }, null);
    assert.deepEqual(animated, [], 'неподвижный блок не проявляется вовсе');
  } finally {
    [globalThis.matchMedia, globalThis.getComputedStyle] = saved;
  }
});

/* Рамка выбора — над фоном переключателя и под подписями: иначе выбор теряет рамку (D-26) или закрывает подпись */
const SEGMENTED = read('site/css/components/segmented.css');
const frameLayered = (css) => {
  assert.match(css, /\.segmented\s*\{[^}]*isolation:\s*isolate/);
  assert.match(css, /\.segmented__tab\s*\{[^}]*position:\s*relative/);
  assert.match(css, /\.segmented__tab\[aria-selected='true'\]::before\s*\{[^}]*z-index:\s*-1/);
};

test('C-03 рамка выбора лежит между фоном переключателя и подписями табов', () => {
  frameLayered(SEGMENTED);
});

test('C-03 positive control: рамка над подписью или под фоном ловится', () => {
  assert.throws(() => frameLayered(SEGMENTED.replace('isolation: isolate;', '')));
  assert.throws(() => frameLayered(SEGMENTED.replace('z-index: -1;', 'z-index: 1;')));
  assert.throws(() => frameLayered(SEGMENTED.replace(/(\.segmented__tab\s*\{[^}]*)position:\s*relative;/, '$1')));
});

test('проявляются только изменённые карточки, кроме той, где остался фокус', () => {
  const point = {};
  const card = (html) => ({ innerHTML: html, contains: (node) => node === point && html === 'a' });
  const [chart, same, other] = [card('a'), card('b'), card('c')];
  const bodies = [chart, same, other];
  const acted = snapshotCards(bodies, point);
  const idle = snapshotCards(bodies, null);
  chart.innerHTML = 'a2';
  other.innerHTML = 'c2';
  assert.deepEqual(changedCards(bodies, acted, null), [other]);
  assert.deepEqual(changedCards(bodies, idle, null), [chart, other]);
  const focusAfter = {};
  other.contains = (node) => node === focusAfter;
  assert.deepEqual(changedCards(bodies, idle, focusAfter), [chart]);
});

test('после смены фильтра проявляются данные карточки, а фильтры и переключатели блока стоят на месте', () => {
  const make = (tag, className = null, attributes = {}) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  };
  const body = make('div', 'card__body');
  const toolbar = make('div', 'toolbar');
  const tabs = make('div', 'segmented');
  const count = make('span', 'toolbar__count');
  const search = make('label', 'search');
  const input = make('input');
  const hidden = make('span', 'visually-hidden');
  search.append(hidden, input);
  toolbar.append(tabs, count, search);
  const chart = make('svg');
  const table = make('table');
  table.append(make('button', 'row-pick'));
  const list = make('div', 'insight-list scroll-area');
  list.append(make('button', 'insight-row'));
  const steady = make('div', 'feed', { 'data-steady': '' });
  const reset = make('button', 'chart-toggle');
  body.append(toolbar, chart, table, list, steady, reset);
  const nodes = dataNodes(body);
  assert.deepEqual(nodes, [count, hidden, chart, table, list], 'данные и подписи — да; переключатель, поле, кнопка, data-steady — нет');
  assert.ok(!nodes.includes(toolbar), 'positive control: строка с управлением не проявляется целиком');

  /* В HTML-документе у встроенного SVG tagName строчный: график с кнопками точек проявляется целиком */
  const plain = (tagName, children = []) => ({ tagName, children, getAttribute: () => null, hasAttribute: () => false, classList: { contains: () => false } });
  const svg = plain('svg', [plain('BUTTON')]);
  assert.deepEqual(dataNodes(plain('DIV', [plain('BUTTON'), svg])), [svg]);
  assert.match(read('site/js/ui/motion.js'), /changedCards\(bodies, before, document\.activeElement\)\.flatMap\(dataNodes\)/, 'после смены состояния проявляются данные, а не тела');
});
