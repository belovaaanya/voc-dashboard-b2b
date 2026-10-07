/**
 * Движение (D-56): рамка выбора переезжает, перестроенное содержимое проявляется,
 * а при prefers-reduced-motion анимаций нет ни в CSS, ни в JS.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installFakeDocument } from './fake-dom.js';

installFakeDocument();
const { motionAllowed, reveal, selectionOffsets, slideSelection } = await import('../site/js/motion.js');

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
  assert.match(read('site/js/components/segmented.js'), /slideSelection\(from, selectedTab\(host, label\)\)/);
  assert.match(read('site/js/main.js'), /renderSafely\(next\);\s*revealDashboard\(\);/);
  assert.match(read('site/css/components/segmented.css'), /\.segmented__tab\[aria-selected='true'\]::before\s*\{[^}]*border:[^}]*background:/);
});
