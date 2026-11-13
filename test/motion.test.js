/**
 * Движение (D-56): рамка выбора переезжает, данные — ни табом, ни сменой состояния дашборда — не проявляются;
 * при prefers-reduced-motion анимаций нет ни в CSS, ни в JS.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { FakeElement, installFakeDocument } from './fake-dom.js';

installFakeDocument();
const { milliseconds, motionAllowed, selectionOffsets, slideSelection } = await import('../site/js/ui/motion.js');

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

test('при prefers-reduced-motion JS не анимирует рамку', () => {
  assert.equal(withMotion(true, (node) => slideSelection({ left: 0, right: 40 }, node)).length, 0);
});

test('без ограничения рамка едет по ::before', () => {
  const calls = withMotion(false, (node) => slideSelection({ left: 0, right: 40 }, node));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1].pseudoElement, '::before');
  assert.equal(calls[0][1].duration, 220);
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

test('переезд рамки подключён к табам; данные ни табом, ни сменой состояния дашборда не проявляются', () => {
  const segmented = read('site/js/components/segmented.js');
  assert.match(segmented, /slideSelection\(from, selectedTab\(host, label\)\);/);
  /* Смена состояния дашборда не проявляет карточки: каркас не импортирует движение вовсе (test/in-place-update.test.js) */
  assert.doesNotMatch(read('site/js/main.js'), /ui\/motion\.js/);
  assert.match(read('site/css/components/segmented.css'), /\.segmented__tab\[aria-selected='true'\]::before\s*\{[^}]*border:[^}]*background:/);
});

test('токен времени читается и в ms, и в s', () => {
  assert.equal(milliseconds('220ms'), 220);
  assert.equal(milliseconds(' 0.22s'), 220);
  assert.equal(milliseconds(''), 0);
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

/* Таб внутри карточки перестраивает её содержимое: ничего, кроме рамки выбора, не анимируется */
async function tabSwitchAnimations(rebuild) {
  const { segmented } = await import('../site/js/components/segmented.js');
  const card = Object.assign(new FakeElement('section'), { className: 'card' });
  const body = Object.assign(new FakeElement('div'), { className: 'card__body' });
  card.append(body);
  document.body.append(card);
  const calls = [];
  const saved = [FakeElement.prototype.animate, globalThis.matchMedia, globalThis.getComputedStyle];
  FakeElement.prototype.animate = function (keyframes, options) { calls.push(options?.pseudoElement ?? 'node'); };
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '220ms' });
  try {
    const draw = (selected) => body.replaceChildren(segmented({ label: 'Вид', options: [{ value: 'a', label: 'А' }, { value: 'b', label: 'Б' }], selected, onSelect: (value) => rebuild(body, () => draw(value)) }), new FakeElement('table'));
    draw('a');
    body.querySelectorAll('.segmented__tab')[1].dispatch('click');
  } finally {
    [FakeElement.prototype.animate, globalThis.matchMedia, globalThis.getComputedStyle] = saved;
    card.remove();
  }
  return calls.filter((call) => call !== '::before');
}

test('таб внутри карточки меняет содержимое без проявления', async () => {
  assert.deepEqual(await tabSwitchAnimations((body, redraw) => redraw()), []);
});

test('positive control: проявление содержимого при смене таба ловится', async () => {
  const faded = await tabSwitchAnimations((body, redraw) => {
    redraw();
    body.lastElementChild.animate([{ opacity: 0 }, { opacity: 1 }], {});
  });
  assert.deepEqual(faded, ['node']);
});
