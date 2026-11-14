/**
 * J-67, J-89: свечение карточек сегментов по плану. «Сильно» — отклонение за границу
 * коридора больше его ширины; сравнение по округлённым значениям, границы включительно (D-22).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { FakeElement, installFakeDocument } from './fake-dom.js';
import { ratingsWithMarks } from './helpers/ratings.js';

installFakeDocument();
const { planGlow } = await import('../site/js/core/plan.js');
const { vocSegment } = await import('../site/js/blocks/voc-segment.js');

const PLAN = { min: 4.80, max: 4.90 };

test('J-67 уровни: в плане, ниже, сильно ниже, выше, сильно выше', () => {
  assert.equal(planGlow(4.85, PLAN), 'in');
  assert.equal(planGlow(4.80, PLAN), 'in', 'граница включительно');
  assert.equal(planGlow(4.90, PLAN), 'in');
  assert.equal(planGlow(4.79, PLAN), 'below');
  assert.equal(planGlow(4.70, PLAN), 'below', 'ровно на ширину ниже — ещё не «сильно»');
  assert.equal(planGlow(4.69, PLAN), 'below-strong');
  assert.equal(planGlow(4.91, PLAN), 'above');
  assert.equal(planGlow(5.00, PLAN), 'above', 'ровно на ширину выше — ещё не «сильно»');
  assert.equal(planGlow(5.01, { min: 4.80, max: 4.90 }), 'above-strong');
});

test('J-67 сравнение — по показанному значению (D-22): 4,694 показывается как 4,69', () => {
  assert.equal(planGlow(4.694, PLAN), 'below-strong');
  assert.equal(planGlow(4.696, PLAN), 'below', '4,70 на экране — не «сильно ниже»');
});

test('J-67 коридор из одного числа — без «сильных» уровней; без плана — без свечения (D-04)', () => {
  assert.equal(planGlow(3.00, { min: 4.8, max: 4.8 }), 'below');
  assert.equal(planGlow(5.00, { min: 4.8, max: 4.8 }), 'above');
  assert.equal(planGlow(4.5, null), null);
  assert.equal(planGlow(null, PLAN), null);
});

/* Достаточная выборка (D-25): иначе стекла статуса нет, и уровень не проверить */
const enough = (marks) => marks.flatMap((mark) => Array(420).fill(mark));

function renderCard(marks, reference) {
  const card = new FakeElement('article');
  const block = { element: card, setHead() {}, setState() {}, setTitle() {}, setContent() {} };
  const context = {
    segments: ['ММБ'], state: { channel: 'АБМ', filters: {} }, period: { from: '2026-05-01', to: '2026-05-31' },
    reference, label: (_d, code) => code, select: () => ({ rows: ratingsWithMarks(enough(marks)), previous: [] }), setState() {},
  };
  vocSegment(0)(block, context);
  return { card, block, context };
}

const reference = { plan: [{ channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4, max: 4.5 }] };

test('J-67 карточка сегмента ставит уровень на себя и гасит его, когда плана или данных нет', () => {
  assert.equal(renderCard([3], reference).card.dataset.planGlow, 'below-strong', 'VOC 3,00 при коридоре 4,00–4,50');
  assert.equal(renderCard([4], reference).card.dataset.planGlow, 'in');
  const { card, block, context } = renderCard([5], reference);
  assert.equal(card.dataset.planGlow, 'above');
  vocSegment(0)(block, { ...context, reference: {} });
  assert.equal(card.dataset.planGlow, undefined, 'плана нет — свечение снято');
  vocSegment(0)(block, { ...context, select: () => ({ rows: [], previous: [] }) });
  assert.equal(card.dataset.planGlow, undefined, 'нет данных — свечение снято');
});

test('стекло по статусу плана (J-89): свечение тона снизу, рамка тона и блик, под содержимым, гаснет при служебном состоянии', () => {
  const css = readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  const tokens = readFileSync(new URL('../site/css/tokens.css', import.meta.url), 'utf8');
  const section = css.slice(css.indexOf('── Свечение сегмента по плану'), css.indexOf('/* ── Кликабельная карточка'));
  const selectors = section.match(/^\.card--metric\[data-plan-glow[^{,\n]*/gm) ?? [];
  assert.ok(selectors.length >= 6, 'positive control: правила свечения найдены');
  for (const selector of selectors) assert.match(selector, /:not\(:has\(\.state\)\)/, 'без служебного состояния: ошибка не светится планом');
  assert.match(section, /--plan-tone:\s*var\(--color-positive\)/, 'выше плана — зелёный');
  assert.match(section, /\[data-plan-glow='in'\][^{]*::before\s*\{\s*background:\s*var\(--plan-wash-neutral\)/, 'в плане — нейтральная текстура, без цвета');
  assert.match(section, /\[data-plan-glow='in'\][^{]*::after\s*\{\s*background:\s*var\(--glass-sheen\)\s*;\s*\}/, 'в плане — у рамки только блик, без тона');
  assert.match(section, /::after\s*\{[^}]*background:\s*var\(--glass-sheen\),\s*radial-gradient\(var\(--plan-rim-shape\)/, 'рамка тона и блик по верхней кромке');
  assert.match(section, /\[data-plan-glow='below-strong'\][^{]*\{\s*--plan-tone:\s*var\(--color-negative\)/, 'ниже плана — красный');
  assert.match(tokens, /--plan-glow-shape:[^;]*at 50% 1\d\d%;/, 'свечение поднимается снизу, из-под карточки');
  assert.match(section, /z-index:\s*-1/, 'свечение под содержимым');
  assert.doesNotMatch(section, /^\s*(background|box-shadow|border-color):[^;]*var\(--card-/m, 'фон и рамку карточки держат наведение и выбор');
  const rule = (selector) => section.match(new RegExp(`(?<!,)\\n${selector.replace(/[.[\]():]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
  const root = rule('.card--metric[data-plan-glow]:not(:has(.state))');
  assert.match(root, /isolation:\s*isolate/, 'слои с z-index -1 не уходят под фон карточки и соседние блоки');
  assert.match(root, /position:\s*relative/, 'слои привязаны к карточке');
  const layers = rule('.card--metric[data-plan-glow]:not(:has(.state))::before,\n.card--metric[data-plan-glow]:not(:has(.state))::after');
  assert.match(layers, /pointer-events:\s*none/, 'свечение не перехватывает клик по карточке');
  assert.match(layers, /border-radius:\s*inherit/, 'углы слоёв — как у карточки');
  const rim = rule('.card--metric[data-plan-glow]:not(:has(.state))::after');
  assert.match(rim, /-webkit-mask-composite:\s*xor/, 'WebKit вырезает середину рамки');
  assert.match(rim, /(^|\s)mask:[^;]*content-box exclude/, 'остальные браузеры вырезают середину рамки');
  assert.match(rim, /-webkit-mask:[^;]*content-box/, 'без маски рамка залила бы всю карточку');
  /* Единственное исключение — непрозрачная заливка маски: она задаёт форму, а не цвет */
  const masks = section.match(/^\s*(?:-webkit-)?mask:[^;]*;/gm) ?? [];
  assert.equal(masks.length, 2, 'positive control: обе строки маски найдены');
  for (const mask of masks) assert.deepEqual([...new Set(mask.match(/#[0-9a-f]+/gi))], ['#000'], 'в маске только непрозрачная форма');
  const withoutMasks = masks.reduce((text, mask) => text.replace(mask, ''), section);
  assert.doesNotMatch(withoutMasks, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i, 'в правилах свечения нет литералов цвета');
});

test('J-101 наведение на цветную карточку — в её тоне, в плане — обычное', () => {
  const css = readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  const rule = css.match(/\.card--metric\[data-plan-glow\]:not\(\[data-plan-glow='in'\]\):not\(:has\(\.state\)\):has\(\.metric__toggle:hover, \.metric__toggle:focus-visible\)\s*\{([^}]*)\}/);
  assert.ok(rule, 'правило наведения найдено и исключает «в плане» и служебное состояние');
  assert.match(rule[1], /--plan-glow:\s*var\(--plan-glow-hover\)/);
  assert.match(rule[1], /border-color:\s*color-mix\(in srgb, var\(--plan-tone\)/, 'рамка тона, а не белая');
  assert.doesNotMatch(rule[1], /background/, 'серый подсвет фона остаётся от общего правила');
});

test('J-67 сила отклонения названа словом в кольце (D-26)', async () => {
  const { planDotNode } = await import('../site/js/blocks/metric-card.js');
  assert.equal(planDotNode(4.69, PLAN).getAttribute('aria-label'), 'Сильно ниже плана');
  assert.equal(planDotNode(4.75, PLAN).getAttribute('aria-label'), 'Ниже плана');
  assert.equal(planDotNode(5.01, PLAN).getAttribute('aria-label'), 'Сильно выше плана');
  assert.equal(planDotNode(4.95, PLAN).getAttribute('aria-label'), 'Выше плана');
  assert.equal(planDotNode(4.85, PLAN).title, 'В плане');
});

test('стекло по статусу плана — и у большой карточки канала; без плана или данных атрибута нет', async () => {
  const { renderVocChannel } = await import('../site/js/blocks/voc-channel.js');
  const card = new FakeElement('article');
  const block = { element: card, setHead() {}, setState() {}, setTitle() {}, setContent() {} };
  const render = (marks, ref) => renderVocChannel(block, { slice: ratingsWithMarks(enough(marks)), previousSlice: [], state: { channel: 'АБМ', filters: {} },
    period: { from: '2026-05-01', to: '2026-05-31' }, reference: ref, label: (_d, code) => code, dimensions: [] });
  render([3], reference);
  assert.equal(card.dataset.planGlow, 'below-strong');
  render([4], reference);
  assert.equal(card.dataset.planGlow, 'in');
  render([4], {});
  assert.equal(card.dataset.planGlow, undefined, 'плана нет — стекло без статуса');
  render([], reference);
  assert.equal(card.dataset.planGlow, undefined, 'нет данных — стекло без статуса');
  const css = readFileSync(new URL('../site/css/blocks/conclusion.css', import.meta.url), 'utf8');
  assert.match(css, /\.card--summary\[data-conclusion-tone\]:not\(:has\(\.state\)\)::after\s*\{[^}]*var\(--glass-sheen\)/, 'главный вывод — тем же стеклом: рамка тона и блик');
});

test('мало оценок — без свечения статуса: бейдж плана и пометка выборки остаются', async () => {
  const card = new FakeElement('article');
  let note = null;
  let content = null;
  const block = { element: card, setHead(head = {}) { note = head.note; }, setState() {}, setTitle() {}, setContent: (node) => { content = node; } };
  vocSegment(0)(block, {
    segments: ['КИБ'], state: { channel: 'АБМ', filters: {} }, period: { from: '2026-05-01', to: '2026-05-31' },
    reference, label: (_d, code) => code, select: () => ({ rows: ratingsWithMarks(Array(12).fill(3)), previous: [] }), setState() {},
  });
  assert.equal(card.dataset.planGlow, undefined, '12 оценок не светятся так же, как 4 207');
  assert.ok(note, 'бейдж «Ниже плана» остаётся');
  assert.ok(content.querySelector('.metric__warning'), 'пометка «Мало оценок» остаётся');
  const { renderVocChannel } = await import('../site/js/blocks/voc-channel.js');
  const big = new FakeElement('article');
  renderVocChannel({ element: big, setHead() {}, setState() {}, setTitle() {}, setContent() {} }, { slice: ratingsWithMarks(Array(12).fill(3)), previousSlice: [],
    state: { channel: 'АБМ', filters: {} }, period: { from: '2026-05-01', to: '2026-05-31' }, reference, label: (_d, code) => code, dimensions: [] });
  assert.equal(big.dataset.planGlow, undefined, 'у карточки канала — то же правило');
});
