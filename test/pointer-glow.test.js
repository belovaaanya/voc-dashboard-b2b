/** Отклик на курсор: свечение самой карточки — купол или угол — тянется к курсору; один обработчик, координаты — в rAF. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { FakeElement, installFakeDocument } from './fake-dom.js';

installFakeDocument();
const { cornerLean, followStep, pointerGlow } = await import('../site/js/components/pointer-glow.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const CSS = read('site/css/components/pointer-glow.css');
const TOKENS = read('site/css/tokens.css');
const DIGEST = read('site/css/blocks/digest.css');
const LIGHT_AT = TOKENS.indexOf(":root[data-theme='light']");

function page({ matching = ['(hover: hover) and (pointer: fine)'] } = {}) {
  const listeners = {};
  const frames = new Map();
  let nextFrame = 0;
  const rects = { reads: 0 };
  const card = (left, kind = 'pointer-lean-host--corner') => {
    const host = Object.assign(new FakeElement('section'), { className: `card pointer-lean-host ${kind}` });
    host.getBoundingClientRect = () => { rects.reads += 1; return { left, top: 100, width: 400, height: 300 }; };
    host.closest = (selector) => (selector === '.pointer-lean-host' ? host : null);
    return host;
  };
  const matches = new Set(matching);
  const win = {
    matchMedia: (query) => ({ get matches() { return matches.has(query); } }),
    getComputedStyle: () => ({ getPropertyValue: (name) => (name === '--pointer-lean-reach' ? '32px' : '150ms') }),
    requestAnimationFrame(callback) { nextFrame += 1; frames.set(nextFrame, callback); return nextFrame; },
    cancelAnimationFrame(id) { frames.delete(id); },
  };
  pointerGlow({ addEventListener: (type, listener) => { listeners[type] = listener; } }, win);
  const send = (type, target, clientX = 0, clientY = 0, rest = {}) => listeners[type]({ target, clientX, clientY, pointerType: 'mouse', relatedTarget: {}, ...rest });
  const frame = (now) => { const due = [...frames.values()]; frames.clear(); for (const callback of due) callback(now); };
  const lean = (host) => ['x', 'y'].map((axis) => parseFloat(host.style.getPropertyValue(`--pointer-lean-${axis}`)));
  const settle = (from) => { for (let now = from; now < from + 3000; now += 16) frame(now); };
  return { card, send, frame, frames, lean, settle, matches, rects };
}

const outside = { closest: () => null };

const BOX = { left: 0, top: 100, width: 400, height: 300 };

test('угол тянется к курсору на часть пути и останавливается на пределе, за кромку карточки не выходит', () => {
  const at = (x, y) => cornerLean({ x, y }, BOX, 32);
  assert.deepEqual(at(0, 400), { x: 0, y: -0 }, 'курсор в углу — сдвига нет');
  assert.deepEqual(at(50, 350), { x: 10, y: -10 });
  assert.deepEqual(at(390, 110), { x: 32, y: -32 }, 'курсор на графике — угол стоит на пределе');
  for (let x = -50; x <= 450; x += 25) {
    for (let y = 50; y <= 450; y += 25) {
      const lean = at(x, y);
      assert.ok(lean.x >= 0 && lean.x <= 32 && lean.y <= 0 && lean.y >= -32, `${x}, ${y} → ${lean.x}, ${lean.y}`);
    }
  }
});

/* px-выражения токенов: calc и var без процентов */
const pixels = (css, name, from = TOKENS) => {
  const value = css.match(new RegExp(`--${name}: ([^;]+);`))?.[1] ?? from.match(new RegExp(`--${name}: ([^;]+);`))[1];
  const plain = value.replace(/var\(--([\w-]+)\)/g, (_, inner) => `(${pixels(css, inner, from)})`).replace(/calc|px/g, '');
  assert.match(plain, /^[\d\s.+*/()-]+$/, name);
  return Function(`return ${plain}`)();
};

test('пятно плитки роли и на пределе сдвига не доходит до правой части', () => {
  const role = DIGEST.match(/\n\.card--role \{([^}]*)\}/)[1];
  const column = DIGEST.match(/grid-template-columns: calc\(var\(--space-10\) \* (\d+)\) minmax/)[1] * pixels(TOKENS, 'space-10');
  const zone = pixels(role, 'pointer-lean-zone');
  const reach = pixels(role, 'pointer-lean-reach');
  const side = pixels(TOKENS, 'card-padding') + column + pixels(TOKENS, 'space-8');
  assert.ok(zone < side, `зона ${zone}, график с ${side}`);
  assert.ok(reach > 0 && reach < zone / 4, 'слегка, а не за курсором');
  for (const theme of [TOKENS, TOKENS.slice(LIGHT_AT)]) {
    const radius = Math.min(pixels(theme, 'role-glow-width', TOKENS), zone - reach);
    assert.ok(reach + radius <= zone, `край пятна ${reach + radius}, зона ${zone}`);
  }
  assert.match(role, /--card-plan-shape: ellipse min\(var\(--role-glow-width\), var\(--pointer-lean-width\)\) var\(--role-glow-height\) at var\(--pointer-lean-at\);/);
  assert.match(CSS, /--pointer-lean-width: calc\(var\(--pointer-lean-zone\) - var\(--pointer-lean-reach\)\);/);
  assert.match(CSS, /--pointer-lean-at: var\(--pointer-lean-x, 0px\) calc\(100% \+ var\(--pointer-lean-y, 0px\)\);/, 'в покое — нижний левый угол');
});

test('угол плавно едет к курсору, встаёт на пределе и возвращается в угол, когда курсор ушёл', () => {
  const { card, send, frame, frames, lean, settle } = page();
  const host = card(50);
  send('pointerover', host, 440, 110);
  frame(0);
  assert.deepEqual(lean(host), [0, 0], 'начинает со своего места');
  frame(16);
  frame(32);
  assert.ok(lean(host)[0] > 0 && lean(host)[0] < 32, `в пути: ${lean(host)}`);
  settle(48);
  assert.deepEqual(lean(host), [32, -32]);
  assert.equal(frames.size, 0, 'на месте — кадров нет');
  send('pointerover', outside);
  frame(4000);
  frame(4016);
  assert.ok(lean(host)[0] > 0 && lean(host)[0] < 32, 'едет назад, а не прыгает');
  settle(4032);
  assert.deepEqual(lean(host), [0, 0]);
  assert.equal(frames.size, 0);
  assert.equal(host.children.length, 0, 'второго пятна нет');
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

test('уход на другую карточку и из окна возвращает угол', () => {
  const { card, send, lean, settle } = page();
  const [first, second] = [card(0), card(500)];
  send('pointermove', first, 390, 110);
  settle(0);
  send('pointermove', second, 890, 110);
  settle(3000);
  assert.deepEqual([lean(first), lean(second)], [[0, 0], [32, -32]]);
  send('pointerout', second, 0, 0, { relatedTarget: null });
  settle(6000);
  assert.deepEqual(lean(second), [0, 0]);
});

test('купол карточки идёт за курсором без предела угла; возврат в него — с его места', () => {
  const { card, send, frame, lean, settle } = page();
  const host = card(0, 'card--summary');
  send('pointerover', host, 200, 400);
  frame(0);
  assert.deepEqual(lean(host), [0, 0], 'курсор у своего места купола — сдвига нет');
  send('pointermove', host, 300, 200);
  settle(16);
  assert.deepEqual(lean(host), [100, -200]);
  send('pointerover', outside);
  frame(4000);
  frame(4016);
  const [back] = lean(host);
  assert.ok(back > 0 && back < 100);
  send('pointermove', host, 300, 200);
  frame(4032);
  assert.ok(lean(host)[0] >= back && lean(host)[0] < 100, `со своего места: ${back} → ${lean(host)[0]}`);
});

test('касание, меньше движения и меньше прозрачности — угол стоит', () => {
  const MOUSE = '(hover: hover) and (pointer: fine)';
  const run = (matching, pointerType) => {
    const { card, send, frames } = page({ matching });
    send('pointermove', card(0), 390, 110, { pointerType });
    return frames.size;
  };
  assert.equal(run([MOUSE], 'mouse'), 1, 'positive control');
  assert.equal(run([MOUSE], 'touch'), 0);
  assert.equal(run([], 'mouse'), 0);
  assert.equal(run([MOUSE, '(prefers-reduced-motion: reduce)'], 'mouse'), 0);
  assert.equal(run([MOUSE, '(prefers-reduced-transparency: reduce)'], 'mouse'), 0);
});

test('включённое на ходу «меньше движения» возвращает свечение сразу', () => {
  for (const kind of ['card--summary', 'pointer-lean-host--corner']) {
    const { card, send, frame, lean, settle, matches } = page();
    const host = card(0, kind);
    send('pointermove', host, 300, 200);
    settle(0);
    assert.notDeepEqual(lean(host), [0, 0], 'positive control');
    matches.add('(prefers-reduced-motion: reduce)');
    send('pointermove', host, 310, 200);
    frame(4000);
    assert.deepEqual(lean(host), [0, 0]);
  }
});

test('шаг к цели не зависит от частоты кадров', () => {
  const walk = (frames, elapsed) => Array.from({ length: frames }).reduce((spot) => followStep(spot, 1000, elapsed, 150), 0);
  assert.ok(Math.abs(walk(6, 16) - walk(12, 8)) < 1e-6);
  assert.equal(followStep(0, 10, 16, 0), 10, 'без токена времени пятно сразу на месте');
});

const styleOffences = (css) => [
  [/::after \{[^}]*pointer-events: none;/, 'перехватывает клики'],
  [/::after \{[^}]*z-index: -1;/, 'поверх содержимого'],
  [/\.pointer-lean-host--corner \{[^}]*isolation: isolate;/, 'уходит под карточку'],
  [/@media \(prefers-reduced-motion: reduce\), \(prefers-reduced-transparency: reduce\), not all and \(hover: hover\) \{[^{]*::after \{\s*display: none;/, 'не выключается'],
  [/:not\(\[data-plan-glow\^='above'\], \[data-plan-glow\^='below'\]\)::after \{[^}]*radial-gradient\(var\(--card-plan-shape\)/, 'нейтральное — не на месте угла или поверх цветного'],
  [/:hover::after \{\s*opacity: 1;\s*transition:/, 'не проявляется плавно'],
  [/^(?![\s\S]*(?<!:hover)::after \{[^}]*transition:)/, 'вспыхивает при смене данных'],
].filter(([rule]) => !rule.test(css)).map(([, name]) => name);

test('нейтральный угол под содержимым, клики не перекрывает, на цветной не ложится', () => {
  assert.deepEqual(styleOffences(CSS), []);
  assert.deepEqual(styleOffences(CSS.replace('pointer-events: none;', '')), ['перехватывает клики'], 'positive control');
  assert.deepEqual(styleOffences(CSS.replace('  opacity: 0;', '  opacity: 0;\n  transition: opacity 1s;')), ['вспыхивает при смене данных'], 'positive control');
  assert.deepEqual(styleOffences(CSS.replace('z-index: -1', 'z-index: 1')), ['поверх содержимого'], 'positive control');
});

test('каркас включает свечение: угол — у плиток ролей, купол за курсором — у «Главного вывода»', () => {
  assert.match(read('site/js/main.js'), /^\s+pointerGlow\(\);$/m);
  assert.match(read('site/js/main.js').match(/id: `role-\$\{index \+ 1\}`[^\n]*/)?.[0] ?? '', /pointer-lean-host pointer-lean-host--corner/);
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
const light = (name) => (TOKENS.slice(LIGHT_AT).match(new RegExp(`--${name}: ([^;]+);`)) ?? TOKENS.match(new RegExp(`--${name}: ([^;]+);`)))[1];
const share = (name) => parseFloat(light(name)) / 100;

test('светлая тема: второстепенный и зелёный текст в центре угла проходят AA, и когда он сдвинут под текст', () => {
  const [, r, g, b, alpha] = light('color-text-tertiary').match(/rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/).map(Number);
  const worst = (background, colour, strength) => {
    const under = mix(rgb(colour), rgb(background), strength);
    return Math.min(ratio(mix([r, g, b], under, alpha), under), ratio(rgb(light('color-positive-ink')), under));
  };
  const glows = [['pointer-glow-color', 'pointer-glow-strength'], ['color-negative', 'role-glow-below-strong'], ['role-glow-positive', 'plan-glow-strong']];
  for (const background of ['#FFFFFF', light('workspace-solid')]) {
    for (const [colour, strength] of glows) {
      const level = worst(background, light(colour), share(strength));
      assert.ok(Math.round(level * 100) / 100 >= 4.5, `${colour} на ${background}: ${level.toFixed(2)}`);
    }
  }
  assert.ok(worst(light('workspace-solid'), light('pointer-glow-color'), 0.55) < 4.5, 'positive control: плотность образца не прошла бы');
});

test('тёмная тема: красный текст в центре красного угла проходит AA, второстепенный — не ниже 3 : 1', () => {
  const token = (name) => TOKENS.slice(0, LIGHT_AT).match(new RegExp(`--${name}: ([^;]+);`))[1];
  const surface = rgb(token('color-surface'));
  const alpha = Number(token('color-text-tertiary').match(/([\d.]+)\)$/)[1]);
  const under = (colour, strength) => mix(rgb(colour), surface, strength);
  const red = (strength) => ratio(rgb(token('color-negative')), under(token('color-negative'), strength));
  const strengthOf = (name) => parseFloat(token(name)) / 100;
  assert.ok(red(strengthOf('role-glow-below-strong')) >= 4.5);
  assert.ok(red(0.26) < 4.5, 'positive control: плотнее не прошло бы');
  for (const [colour, strength] of [['pointer-glow-color', 'pointer-glow-strength'], ['color-negative', 'role-glow-below-strong']]) {
    const background = under(token(colour), strengthOf(strength));
    assert.ok(ratio(mix([255, 255, 255], background, alpha), background) >= 3, colour);
  }
});
