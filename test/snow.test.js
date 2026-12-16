/** Новогодние снежинки: включены по умолчанию, кнопка в шапке убирает слой и помнит отказ. */

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FakeElement, installFakeDocument } from './fake-dom.js';

installFakeDocument();
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
document.body = new FakeElement('body');
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 20) });
let reduced = false;
globalThis.matchMedia = () => ({ matches: reduced });

let copy = 0;
const freshPage = () => {
  document.body.replaceChildren();
  copy += 1;
  return import(`../site/js/shell/snow.js?page=${copy}`);
};
const layers = () => document.body.querySelectorAll('.snow').length;

test('снег идёт по умолчанию, слой один и скрыт от screen reader', async () => {
  store.clear();
  const { syncSnow, snowToggle } = await freshPage();
  syncSnow();
  syncSnow();
  assert.equal(layers(), 1);
  assert.equal(document.body.querySelector('.snow').getAttribute('aria-hidden'), 'true');
  assert.equal(snowToggle().getAttribute('aria-pressed'), 'true');
});

test('кнопка убирает снег, отказ переживает перезагрузку, повторное нажатие возвращает', async () => {
  store.clear();
  const before = await freshPage();
  before.syncSnow();
  before.snowToggle().dispatch('click');
  assert.equal(layers(), 0);
  assert.equal(store.get(before.SNOW_KEY), 'off');

  const after = await freshPage();
  after.syncSnow();
  assert.equal(layers(), 0);
  const button = after.snowToggle();
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  button.dispatch('click');
  assert.equal(layers(), 1);
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  assert.equal(store.has(after.SNOW_KEY), false);
});

test('без хранилища кнопка работает до перезагрузки', async () => {
  const storage = globalThis.localStorage;
  const refuse = () => { throw new Error('SecurityError'); };
  globalThis.localStorage = { getItem: refuse, setItem: refuse, removeItem: refuse };
  try {
    const { syncSnow, snowToggle } = await freshPage();
    syncSnow();
    assert.equal(layers(), 1);
    snowToggle().dispatch('click');
    assert.equal(layers(), 0);
    assert.equal(snowToggle().getAttribute('aria-pressed'), 'false');
  } finally {
    globalThis.localStorage = storage;
  }
});

test('при prefers-reduced-motion нет ни снега, ни кнопки', async () => {
  store.clear();
  reduced = true;
  try {
    const { syncSnow, snowToggle } = await freshPage();
    syncSnow();
    assert.equal(layers(), 0);
    assert.equal(snowToggle(), null);
  } finally {
    reduced = false;
  }
});

test('снег не перехватывает клики', () => {
  const css = readFileSync(new URL('../site/css/components/snow.css', import.meta.url), 'utf8');
  assert.match(css, /\.snow \{[^}]*pointer-events: none;/);
});

test('снежинки разной формы', async () => {
  store.clear();
  const { syncSnow } = await freshPage();
  syncSnow();
  const shapes = new Set(Array.from(document.body.querySelector('.snow').children, (flake) => Array.from(flake.children[0].children, (path) => path.getAttribute('d')).join()));
  assert.equal(shapes.size, 4);
  assert.ok(!shapes.has(''), 'у каждой формы есть контур');
});

test('порыв ветра сносит снежинки вправо, новое падение начинается без сноса', async () => {
  store.clear();
  const { syncSnow } = await freshPage();
  syncSnow();
  const flakes = Array.from(document.body.querySelector('.snow').children);
  const blown = () => flakes.map((flake) => parseFloat(flake.style.getPropertyValue('transform')?.match(/translateX\((.+)px\)/)?.[1] ?? 0));
  assert.ok(blown().every((shift) => shift === 0), 'до порыва сноса нет');
  mock.timers.tick(14000);
  const first = blown();
  assert.ok(first.every((shift) => shift > 0));
  mock.timers.tick(14000);
  assert.ok(blown().every((shift, i) => shift > first[i]), 'следующий порыв сносит дальше, а не назад');
  flakes[0].dispatch('animationiteration', { animationName: 'snow-fall' });
  assert.equal(blown()[0], 0);
});

test('20 января снег ещё идёт, с 21-го нет ни снега, ни кнопки', async () => {
  store.clear();
  mock.timers.setTime(new Date(2027, 0, 20, 23, 59).getTime());
  const lastDay = await freshPage();
  lastDay.syncSnow();
  assert.equal(layers(), 1);
  assert.ok(lastDay.snowToggle());

  mock.timers.setTime(new Date(2027, 0, 21).getTime());
  const after = await freshPage();
  after.syncSnow();
  assert.equal(layers(), 0);
  assert.equal(after.snowToggle(), null);
});

test('сезон кончился в открытой вкладке: снег уходит вместе с кнопкой', async () => {
  store.clear();
  mock.timers.setTime(new Date(2027, 0, 20, 23, 59).getTime());
  const { syncSnow, snowToggle } = await freshPage();
  syncSnow();
  assert.equal(layers(), 1);
  mock.timers.setTime(new Date(2027, 0, 21).getTime());
  assert.equal(snowToggle(), null);
  assert.equal(layers(), 0);
});

test('движение разрешили в открытой вкладке: снег появляется вместе с нажатой кнопкой', async () => {
  store.clear();
  mock.timers.setTime(new Date(2026, 11, 20).getTime());
  reduced = true;
  const { syncSnow, snowToggle } = await freshPage();
  syncSnow();
  assert.equal(layers(), 0);
  reduced = false;
  assert.equal(snowToggle().getAttribute('aria-pressed'), 'true');
  assert.equal(layers(), 1);
});
