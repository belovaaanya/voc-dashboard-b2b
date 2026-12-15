/** Отклик на курсор: пятно на `.pointer-glow-host`, купол `.pointer-lean-host`; один обработчик, координаты — в rAF. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { FakeElement, installFakeDocument } from './fake-dom.js';

installFakeDocument();
const { followStep, pointerGlow } = await import('../site/js/components/pointer-glow.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const CSS = read('site/css/components/pointer-glow.css');
const TOKENS = read('site/css/tokens.css');
const LIGHT_AT = TOKENS.indexOf(":root[data-theme='light']");

function page({ matching = ['(hover: hover) and (pointer: fine)'] } = {}) {
  const listeners = {};
  const frames = new Map();
  let nextFrame = 0;
  const rects = { reads: 0 };
  const view = { opacity: 0 };
  const card = (left, kind = 'pointer-glow-host') => {
    const host = Object.assign(new FakeElement('section'), { className: `card ${kind}` });
    host.getBoundingClientRect = () => { rects.reads += 1; return { left, top: 100, width: 400, height: 300 }; };
    host.closest = (selector) => (selector.split(', ').includes(`.${kind}`) ? host : null);
    return host;
  };
  const matches = new Set(matching);
  const win = {
    matchMedia: (query) => ({ get matches() { return matches.has(query); } }),
    getComputedStyle: () => ({ opacity: String(view.opacity), getPropertyValue: () => '150ms' }),
    requestAnimationFrame(callback) { nextFrame += 1; frames.set(nextFrame, callback); return nextFrame; },
    cancelAnimationFrame(id) { frames.delete(id); },
  };
  pointerGlow({ addEventListener: (type, listener) => { listeners[type] = listener; } }, win);
  const send = (type, target, clientX = 0, clientY = 0, rest = {}) => listeners[type]({ target, clientX, clientY, pointerType: 'mouse', relatedTarget: {}, ...rest });
  const frame = (now) => { const due = [...frames.values()]; frames.clear(); for (const callback of due) callback(now); };
  const layers = (host) => host.querySelectorAll('.pointer-glow');
  const lit = (host) => layers(host).some((layer) => layer.classList.contains('pointer-glow--on'));
  const spot = (host) => ['x', 'y'].map((axis) => parseFloat(layers(host)[0].style.getPropertyValue(`--pointer-glow-${axis}`)));
  const lean = (host) => ['x', 'y'].map((axis) => parseFloat(host.style.getPropertyValue(`--pointer-lean-${axis}`)));
  return { card, send, frame, frames, layers, lit, spot, lean, matches, rects, view };
}

const outside = { closest: () => null };

test('первое касание карточки ставит пятно сразу под курсор, дальше оно догоняет', () => {
  const { card, send, frame, frames, layers, lit, spot } = page();
  const host = card(50);
  send('pointerover', host, 150, 200);
  frame(0);
  assert.equal(lit(host), true);
  assert.deepEqual(spot(host), [100, 100]);
  assert.equal(frames.size, 0, 'курсор стоит — кадры не запрашиваются');
  send('pointermove', host, 350, 200);
  frame(16);
  frame(32);
  const [x] = spot(host);
  assert.ok(x > 100 && x < 300, `пятно в пути: ${x}`);
  for (let now = 48; now < 3000; now += 16) frame(now);
  assert.deepEqual(spot(host), [300, 100]);
  assert.equal(frames.size, 0, 'пятно на месте — кадров нет');
  assert.equal(layers(host).length, 1);
  assert.equal(layers(host)[0].getAttribute('aria-hidden'), 'true');
});

test('много движений за кадр — одно чтение размеров и один кадр', () => {
  const { card, send, frame, frames, rects } = page();
  const host = card(0);
  for (let step = 0; step < 20; step += 1) send('pointermove', host, step, 150);
  assert.equal(frames.size, 1);
  assert.equal(rects.reads, 0);
  frame(0);
  assert.equal(rects.reads, 1);
});

test('уход с карточки, на другую карточку и из окна гасит пятно', () => {
  const { card, send, frame, frames, lit } = page();
  const [first, second] = [card(0), card(500)];
  send('pointermove', first, 10, 110);
  frame(0);
  send('pointermove', second, 510, 110);
  frame(16);
  assert.deepEqual([lit(first), lit(second)], [false, true]);
  send('pointerout', second, 0, 0, { relatedTarget: null });
  assert.equal(lit(second), false);
  send('pointermove', first, 10, 110);
  send('pointerover', outside);
  assert.equal(frames.size, 0, 'отменённый кадр не зажжёт погашенное пятно');
  assert.equal(lit(first), false);
});

test('быстрый возврат: непогасшее пятно едет со своего места, погасшее появляется под курсором', () => {
  const returned = (opacity) => {
    const { card, send, frame, spot, view } = page();
    const host = card(0);
    send('pointermove', host, 10, 110);
    frame(0);
    send('pointerover', outside);
    view.opacity = opacity;
    send('pointermove', host, 390, 110);
    frame(100);
    return spot(host)[0];
  };
  assert.equal(returned(0.5), 10);
  assert.equal(returned(0), 390);
});

test('купол карточки тянется к курсору и возвращается на место, слоя пятна нет', () => {
  const { card, send, frame, frames, layers, lean } = page();
  const host = card(0, 'pointer-lean-host');
  send('pointerover', host, 200, 400);
  frame(0);
  assert.deepEqual(lean(host), [0, 0], 'курсор у своего места купола — сдвига нет');
  send('pointermove', host, 300, 200);
  frame(16);
  frame(32);
  const [x, y] = lean(host);
  assert.ok(x > 0 && x < 100 && y < 0 && y > -200, `купол в пути: ${x}, ${y}`);
  for (let now = 48; now < 3000; now += 16) frame(now);
  assert.deepEqual(lean(host), [100, -200]);
  send('pointerover', outside);
  frame(3000);
  frame(3016);
  assert.ok(lean(host)[0] > 0 && lean(host)[0] < 100, 'на уходе купол едет назад, а не прыгает');
  for (let now = 3032; now < 6000; now += 16) frame(now);
  assert.deepEqual(lean(host), [0, 0]);
  assert.equal(frames.size, 0, 'вернулся — кадров нет');
  assert.equal(layers(host).length, 0);
});

test('купол возвращается, пока курсор уже на пятне другой карточки', () => {
  const { card, send, frame, frames, lean, lit } = page();
  const [dome, tile] = [card(0, 'pointer-lean-host'), card(500)];
  send('pointermove', dome, 300, 200);
  for (let now = 0; now < 3000; now += 16) frame(now);
  send('pointermove', tile, 510, 110);
  for (let now = 3000; now < 6000; now += 16) frame(now);
  assert.deepEqual(lean(dome), [0, 0]);
  assert.equal(lit(tile), true);
  assert.equal(frames.size, 0);
});

test('пятно гаснет, пока купол возвращается; возврат в купол — с его места', () => {
  const { card, send, frame, frames, lean, lit } = page();
  const [tile, dome] = [card(500), card(0, 'pointer-lean-host')];
  send('pointermove', dome, 300, 200);
  for (let now = 0; now < 3000; now += 16) frame(now);
  send('pointermove', tile, 510, 110);
  frame(3000);
  send('pointerover', outside);
  assert.equal(lit(tile), false);
  assert.equal(frames.size, 1, 'гашение пятна не останавливает возврат купола');
  frame(3016);
  const [back] = lean(dome);
  send('pointermove', dome, 300, 200);
  frame(3032);
  assert.ok(lean(dome)[0] >= back, `купол едет к курсору со своего места: ${back} → ${lean(dome)[0]}`);
  assert.ok(lean(dome)[0] < 100);
});

test('включённое на ходу «меньше движения» возвращает купол сразу', () => {
  const { card, send, frame, lean, matches } = page();
  const host = card(0, 'pointer-lean-host');
  send('pointermove', host, 300, 200);
  for (let now = 0; now < 3000; now += 16) frame(now);
  matches.add('(prefers-reduced-motion: reduce)');
  send('pointermove', host, 310, 200);
  frame(3000);
  assert.deepEqual(lean(host), [0, 0]);
});

test('касание, меньше движения и меньше прозрачности — без свечения', () => {
  const MOUSE = '(hover: hover) and (pointer: fine)';
  const run = (matching, pointerType) => {
    const { card, send, layers } = page({ matching });
    const host = card(0);
    send('pointermove', host, 10, 110, { pointerType });
    return layers(host).length;
  };
  assert.equal(run([MOUSE], 'mouse'), 1, 'positive control');
  assert.equal(run([MOUSE], 'touch'), 0);
  assert.equal(run([], 'mouse'), 0);
  assert.equal(run([MOUSE, '(prefers-reduced-motion: reduce)'], 'mouse'), 0);
  assert.equal(run([MOUSE, '(prefers-reduced-transparency: reduce)'], 'mouse'), 0);
});

test('настройка системы, включённая на ходу, гасит пятно', () => {
  const { card, send, frame, lit, matches } = page();
  const host = card(0);
  send('pointermove', host, 10, 110);
  frame(0);
  assert.equal(lit(host), true, 'positive control');
  matches.add('(prefers-reduced-motion: reduce)');
  send('pointermove', host, 12, 110);
  assert.equal(lit(host), false);
});

test('шаг к цели не зависит от частоты кадров', () => {
  const walk = (frames, elapsed) => Array.from({ length: frames }).reduce((spot) => followStep(spot, 1000, elapsed, 150), 0);
  assert.ok(Math.abs(walk(6, 16) - walk(12, 8)) < 1e-6);
  assert.equal(followStep(0, 10, 16, 0), 10, 'без токена времени пятно сразу на месте');
});

const styleOffences = (css) => [
  [/\.pointer-glow \{[^}]*pointer-events: none;/, 'перехватывает клики'],
  [/\.pointer-glow \{[^}]*z-index: -2;/, 'поверх содержимого или свечения плана'],
  [/\.pointer-glow-host \{[^}]*isolation: isolate;/, 'уходит под карточку'],
  [/@media \(prefers-reduced-motion: reduce\), \(prefers-reduced-transparency: reduce\), not all and \(hover: hover\) \{\s*\.pointer-glow \{\s*display: none;/, 'не выключается'],
  [/\[data-plan-glow\^='above'\][^{]*\{[^}]*--card-plan-tone-positive, var\(--color-positive\)/, 'выше плана — не зелёное'],
  [/\[data-plan-glow\^='below'\][^{]*\{[^}]*--pointer-glow-color: var\(--color-negative\)/, 'ниже плана — не красное'],
].filter(([rule]) => !rule.test(css)).map(([, name]) => name);

test('слой под содержимым, клики не перекрывает, тон — по плану', () => {
  assert.deepEqual(styleOffences(CSS), []);
  assert.deepEqual(styleOffences(CSS.replace('pointer-events: none;', '')), ['перехватывает клики'], 'positive control');
  assert.deepEqual(styleOffences(CSS.replace('z-index: -2', 'z-index: 1')), ['поверх содержимого или свечения плана'], 'positive control');
});

test('каркас включает свечение: пятно — у плиток ролей, купол за курсором — у «Главного вывода»', () => {
  assert.match(read('site/js/main.js'), /^\s+pointerGlow\(\);$/m);
  assert.match(read('site/js/main.js').match(/id: `role-\$\{index \+ 1\}`[^\n]*/)?.[0] ?? '', /pointer-glow-host/);
  assert.match(read('site/js/main.js').match(/id: 'summary'[^\n]*/)?.[0] ?? '', /modifier: 'card--summary pointer-lean-host'/);
  assert.match(read('site/css/blocks/conclusion.css'), /var\(--pointer-lean-x, 0px\) \* var\(--summary-lean-x\)\) calc\(var\(--summary-y\) \+ var\(--pointer-lean-y, 0px\) \* var\(--summary-lean-y\)\)/);
});

const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const mix = (top, under, share) => top.map((channel, index) => channel * share + under[index] * (1 - share));
const luminance = (colour) => colour.map((channel) => channel / 255)
  .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4))
  .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
const ratio = (one, two) => {
  const [light, dark] = [luminance(one), luminance(two)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
};
const light = (name) => TOKENS.slice(LIGHT_AT).match(new RegExp(`--${name}: ([^;]+);`))[1];
const share = (name) => parseFloat(light(name)) / 100;

test('светлая тема: второстепенный и зелёный текст в центре пятна проходят AA', () => {
  const [, r, g, b, alpha] = light('color-text-tertiary').match(/rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/).map(Number);
  const worst = (background, colour, strength) => {
    const under = mix(rgb(colour), rgb(background), strength);
    return Math.min(ratio(mix([r, g, b], under, alpha), under), ratio(rgb(light('color-positive-ink')), under));
  };
  const glows = [['pointer-glow-color', 'pointer-glow-strength'], ['color-negative', 'pointer-glow-tone-strength'], ['role-glow-positive', 'pointer-glow-positive-strength']];
  for (const background of ['#FFFFFF', light('workspace-solid')]) {
    for (const [colour, strength] of glows) {
      const level = worst(background, light(colour), share(strength));
      assert.ok(Math.round(level * 100) / 100 >= 4.5, `${colour} на ${background}: ${level.toFixed(2)}`);
    }
  }
  assert.ok(worst(light('workspace-solid'), light('pointer-glow-color'), 0.55) < 4.5, 'positive control: плотность образца не прошла бы');
});

test('тёмная тема: красный текст в центре красного пятна проходит AA, второстепенный — не ниже 3 : 1', () => {
  const token = (name) => TOKENS.slice(0, LIGHT_AT).match(new RegExp(`--${name}: ([^;]+);`))[1];
  const surface = rgb(token('color-surface'));
  const alpha = Number(token('color-text-tertiary').match(/([\d.]+)\)$/)[1]);
  const under = (colour, strength) => mix(rgb(colour), surface, strength);
  const red = (strength) => ratio(rgb(token('color-negative')), under(token('color-negative'), strength));
  const strengthOf = (name) => parseFloat(token(name)) / 100;
  assert.ok(red(strengthOf('pointer-glow-tone-strength')) >= 4.5);
  assert.ok(red(0.2) < 4.5, 'positive control: плотнее не прошло бы');
  for (const [colour, strength] of [['pointer-glow-color', 'pointer-glow-strength'], ['color-negative', 'pointer-glow-tone-strength'], ['color-positive', 'pointer-glow-positive-strength']]) {
    const background = under(token(colour), strengthOf(strength));
    assert.ok(ratio(mix([255, 255, 255], background, alpha), background) >= 3, colour);
  }
});
