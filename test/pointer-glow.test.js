/** Свечение за курсором на карточках `.pointer-glow-host`: один обработчик, координаты — в rAF, тон — по плану. */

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
  const card = (left) => {
    const host = Object.assign(new FakeElement('section'), { className: 'card pointer-glow-host' });
    host.getBoundingClientRect = () => { rects.reads += 1; return { left, top: 100, width: 400, height: 300 }; };
    host.closest = (selector) => (selector === '.pointer-glow-host' ? host : null);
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
  return { card, send, frame, frames, layers, lit, spot, matches, rects, view };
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
  [/\[data-plan-glow\^='below'\][^{]*\{[^}]*--card-plan-tone-negative, var\(--color-negative\)/, 'ниже плана — не красное'],
  [/\[data-conclusion-tone='positive'\][^{]*\{[^}]*--card-plan-tone-positive,/, 'рост VOC — не зелёное'],
  [/\[data-conclusion-tone='negative'\][^{]*\{[^}]*--card-plan-tone-negative,/, 'снижение VOC — не красное'],
].filter(([rule]) => !rule.test(css)).map(([, name]) => name);

test('слой под содержимым, клики не перекрывает, тон — по плану', () => {
  assert.deepEqual(styleOffences(CSS), []);
  assert.deepEqual(styleOffences(CSS.replace('pointer-events: none;', '')), ['перехватывает клики'], 'positive control');
  assert.deepEqual(styleOffences(CSS.replace('z-index: -2', 'z-index: 1')), ['поверх содержимого или свечения плана'], 'positive control');
});

test('каркас включает свечение, плитки ролей «Главной» и «Главный вывод» — его карточки', () => {
  assert.match(read('site/js/main.js'), /^\s+pointerGlow\(\);$/m);
  assert.match(read('site/js/main.js').match(/id: `role-\$\{index \+ 1\}`[^\n]*/)?.[0] ?? '', /pointer-glow-host/);
  assert.match(read('site/js/main.js').match(/id: 'summary'[^\n]*/)?.[0] ?? '', /modifier: 'card--summary pointer-glow-host'/);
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

test('«Главный вывод»: второстепенный текст на пятне — AA в светлой теме и не ниже 3 : 1 в тёмной', () => {
  const dark = (name) => TOKENS.slice(0, LIGHT_AT).match(new RegExp(`--${name}: ([^;]+);`))?.[1];
  const scope = { light: (name) => TOKENS.slice(LIGHT_AT).match(new RegExp(`--${name}: ([^;]+);`))?.[1] ?? dark(name), dark };
  const resolve = (token, name) => {
    const value = token(name);
    const reference = value.match(/^var\(--([\w-]+)\)$/)?.[1];
    return reference ? resolve(token, reference) : value;
  };
  const level = (token, background, tone, strength) => {
    const [r, g, b, alpha] = token('color-text-tertiary').match(/[\d.]+/g).map(Number);
    const under = mix(rgb(resolve(token, `summary-pointer-${tone}`)), rgb(background), strength);
    return ratio(mix([r, g, b], under, alpha), under);
  };
  const share = (token, name) => parseFloat(token(name)) / 100;
  for (const [tone, name] of [['positive', 'summary-pointer-positive-strength'], ['negative', 'summary-pointer-strength']]) {
    assert.ok(level(scope.light, '#FFFFFF', tone, share(scope.light, name)) >= 4.5, `светлая, ${tone}`);
    assert.ok(level(scope.light, scope.light('workspace-solid'), tone, share(scope.light, name)) >= 4.5, `светлая, подложка, ${tone}`);
    assert.ok(level(scope.dark, dark('color-surface'), tone, share(dark, name)) >= 3, `тёмная, ${tone}`);
  }
  assert.ok(level(scope.light, '#FFFFFF', 'negative', 0.5) < 4.5, 'positive control');
});

test('«Главный вывод» передаёт пятну свои оттенок, плотность и размер', () => {
  const card = read('site/css/blocks/conclusion.css').match(/^\.card--summary \{[^}]*\}/m)[0];
  for (const [hook, token] of [
    ['card-plan-tone-positive', 'summary-pointer-positive'],
    ['card-plan-tone-negative', 'summary-pointer-negative'],
    ['card-pointer-positive-strength', 'summary-pointer-positive-strength'],
    ['card-pointer-tone-strength', 'summary-pointer-strength'],
    ['card-pointer-width', 'summary-pointer-width'],
  ]) {
    assert.ok(card.includes(`--${hook}: var(--${token});`), hook);
    assert.ok(CSS.includes(`var(--${hook}, `), `компонент не читает --${hook}`);
  }
});
