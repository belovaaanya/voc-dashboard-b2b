/* Блок «Путь до оценки»: связки «экран → триггер», сфера и список — docs/blocks-rating-path.md */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, readableText } from './fake-dom.js';
import { rating, ratingsWithMarks } from './helpers/ratings.js';

installFakeDocument();
globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };
globalThis.requestAnimationFrame ??= () => 1;
const { EMPTY, createBlock } = await import('../site/js/shell/block.js');
const { renderRatingPath } = await import('../site/js/blocks/rating-path.js');
const { ABOVE, BELOW, MAX_LINKS, MIN_LINK_RATINGS, NEAR, TOP_LINKS, screenKey, listedLinks, ratingPath, sideOf, strengthOf, triggerKey } = await import('../site/js/core/rating-path.js');
const { arcBetween, facing, projectPoint, sphereLayout } = await import('../site/js/core/sphere.js');

const marks = (count, value) => Array.from({ length: count }, () => value);
const many = (count, value, screen, operations) => ratingsWithMarks(marks(count, value), { operations, ...(screen ? { screen: screen } : {}) });
/* Срез: 40 двоек после чата, 100 пятёрок после главной, 60 четвёрок без экрана — среднее (80 + 500 + 240) / 200 = 4,1 */
const ROWS = [...many(40, 2, 'CHAT', ['Поддержка']), ...many(100, 5, 'MAIN', ['Вход']), ...many(60, 4, null, ['Вход'])];
const context = (slice = ROWS) => ({ slice, label: (dimension, code) => `${code}*` });

test('ядро: среднее — по всему срезу, сдвиг связки — её недобор на оценки среза', () => {
  const path = ratingPath(ROWS);
  assert.equal(path.average, 4.1);
  assert.equal(path.known, 140, 'оценки без экрана — в среднем, но не в связках');
  const chat = path.links.find(({ screen }) => screen === 'CHAT');
  assert.deepEqual([chat.count, chat.voc], [40, 2]);
  assert.ok(Math.abs(chat.shift - (40 * (2 - 4.1)) / 200) < 1e-9);
  const entry = path.nodes.find(({ key }) => key === triggerKey('Вход'));
  assert.deepEqual([entry.count, entry.voc], [100, 5], 'точка — только по оценкам с экраном');
});

test('ядро: связка от порога оценок; повтор триггера не удваивает, несколько триггеров — по связке на каждый', () => {
  assert.equal(ratingPath(many(MIN_LINK_RATINGS - 1, 5, 'A', ['Т'])).links.length, 0);
  assert.equal(ratingPath(many(MIN_LINK_RATINGS, 5, 'A', ['Т'])).links.length, 1);
  const path = ratingPath(many(MIN_LINK_RATINGS, 5, 'A', ['Т1', 'Т2', 'Т1']));
  assert.deepEqual(path.links.map(({ trigger, count }) => [trigger, count]), [['Т1', MIN_LINK_RATINGS], ['Т2', MIN_LINK_RATINGS]]);
  assert.equal(path.nodes.find(({ key }) => key === screenKey('A')).count, MIN_LINK_RATINGS, 'оценка в точке экрана — один раз');
});

test('ядро: при избытке связок сильнейшие по сдвигу остаются, даже если редкие', () => {
  const common = Array.from({ length: MAX_LINKS + 10 }, (_, index) => many(60, 5, `A${index}`, ['Т'])).flat();
  const path = ratingPath([...common, ...many(MIN_LINK_RATINGS, 1, 'RARE', ['Т'])]);
  assert.equal(path.strong, MAX_LINKS + 11);
  assert.equal(path.links.length, MAX_LINKS);
  assert.ok(path.links.some(({ screen }) => screen === 'RARE'));
});

test('ядро: сторона и сила тона — по отклонению от среднего, около среднего тона нет', () => {
  assert.deepEqual([4.0, 4.48, 4.5, 4.52, 4.9].map((value) => sideOf(value, 4.5)), [BELOW, NEAR, NEAR, NEAR, ABOVE]);
  assert.equal(strengthOf(4.5, 4.5), 0);
  assert.equal(strengthOf(1, 4.5), 1);
});

test('ядро: список — вниз по умолчанию, вверх в режиме «Высокие», у точки — все её связки от низкого VOC', () => {
  const { links } = ratingPath(ROWS);
  assert.deepEqual(listedLinks(links, { average: 4.1, side: BELOW }).map(({ screen }) => screen), ['CHAT']);
  assert.deepEqual(listedLinks(links, { average: 4.1, side: ABOVE }).map(({ screen }) => screen), ['MAIN']);
  assert.deepEqual(listedLinks(links, { node: screenKey('MAIN') }).map(({ screen }) => screen), ['MAIN']);
  const near = many(100, 4, 'NEAR', ['Т']);
  const mixed = ratingPath([...near, ...many(30, 1, 'LOW', ['Т']), ...many(90, 5, 'HIGH', ['Т'])]);
  const names = (side) => listedLinks(mixed.links, { average: mixed.average, side }).map(({ screen }) => screen);
  assert.deepEqual(names(null), ['LOW', 'NEAR', 'HIGH'], 'без режима — все связки: список заменяет сферу без мыши');
  assert.deepEqual([names(BELOW), names(ABOVE)], [['LOW'], ['HIGH']], 'режим — та же граница, что у подсветки');
});

test('сфера: точки на сфере и без случайности, связанные ближе несвязанных', () => {
  const edges = [[0, 1, 4], [2, 3, 4]];
  const points = sphereLayout(4, edges);
  assert.deepEqual(points, sphereLayout(4, edges));
  for (const point of points) assert.ok(Math.abs(Math.hypot(...point) - 1) < 1e-9);
  const gap = (a, b) => Math.hypot(...points[a].map((value, axis) => value - points[b][axis]));
  assert.ok(gap(0, 1) < gap(0, 2) && gap(2, 3) < gap(1, 3));
});

test('сфера: поворот к точке ставит её в центр ближней стороны; дуга лежит на сфере и соединяет концы', () => {
  for (const point of [[1, 0, 0], [0, 0, -1], [0.6, 0.48, -0.64]]) {
    const spot = projectPoint(point, facing(point, { yaw: 9 }));
    assert.ok(Math.abs(spot.x) < 1e-9 && Math.abs(spot.y) < 1e-9 && spot.z > 0.999, JSON.stringify(spot));
  }
  const arc = arcBetween([1, 0, 0], [0, 1, 0]);
  for (const point of arc) assert.ok(Math.abs(Math.hypot(...point) - 1) < 1e-9);
  assert.ok(Math.abs(arc.at(-1)[1] - 1) < 1e-9);
  assert.ok(arcBetween([1, 0, 0], [-1, 0, 0]).flat().every(Number.isFinite), 'противоположные точки — без NaN');
});

const rendered = (slice) => {
  const block = createBlock({ id: 'rating-path', title: 'Путь до оценки' });
  renderRatingPath(block, context(slice));
  return block.element;
};

test('rating-path: пустой срез — EMPTY; нет экрана и мало оценок — разные тексты', () => {
  const block = createBlock({ id: 'rating-path', title: 'Путь до оценки' });
  const states = [];
  block.setState = (state) => states.push(state);
  renderRatingPath(block, context([]));
  assert.deepEqual(states, [EMPTY]);
  assert.match(readableText(rendered([rating({ channel: 'АБМ' })])), /Нет экрана клиента.*device_screen_name/s);
  assert.match(readableText(rendered([rating({ channel: 'НИБ' })])), /page_urlpath_full/);
  assert.match(readableText(rendered([rating({ screen: 'A' })])), /Мало оценок для связок/);
});

test('rating-path: строка списка — подписи, VOC, оценки и сдвиг; выбор снимается повторным кликом', () => {
  const card = rendered(ROWS);
  const row = () => card.querySelector('.rating-path__row');
  const text = readableText(row());
  for (const part of ['CHAT*', 'Триггер: Поддержка*', '2,00', '40', '−0,420']) assert.ok(text.includes(part), `${part}: ${text}`);
  row().click();
  assert.equal(row().getAttribute('aria-pressed'), 'true');
  row().click();
  assert.equal(row().getAttribute('aria-pressed'), 'false');
});

test('rating-path: режим «Высокие» меняет список', () => {
  const card = rendered(ROWS);
  card.querySelectorAll('.segmented__tab').find((tab) => tab.dataset.label === 'Высокие').click();
  assert.match(readableText(card.querySelector('.rating-path__title')), /повышают/);
  assert.ok(readableText(card.querySelector('.rating-path__list')).includes('MAIN*'));
});

/* Сцене нужен размер, кадрам — очередь: без них сфера не рисуется и проверять нечего */
function drawnSphere(run, { reduced = true } = {}) {
  const saved = { frame: globalThis.requestAnimationFrame, observer: globalThis.ResizeObserver, media: globalThis.matchMedia };
  const frames = [];
  let observed = null;
  globalThis.requestAnimationFrame = (step) => frames.push(step);
  globalThis.matchMedia = () => ({ matches: reduced });
  globalThis.ResizeObserver = class { constructor(redraw) { this.redraw = redraw; } observe(stage) { observed = { stage, redraw: this.redraw }; } disconnect() {} };
  try {
    const card = rendered(ROWS);
    document.body.append(card);
    Object.assign(observed.stage, { clientWidth: 600, clientHeight: 600 });
    observed.redraw();
    const flush = () => frames.splice(0).forEach((step) => step(0));
    const point = (key) => card.querySelectorAll('.rating-path__node').find(({ dataset }) => dataset.key === key);
    run({ card, stage: observed.stage, flush, frames, point, at: (key) => point(key).getAttribute('transform') });
    card.remove();
  } finally {
    Object.assign(globalThis, { requestAnimationFrame: saved.frame, ResizeObserver: saved.observer, matchMedia: saved.media });
  }
}
const pointer = (target, x, extra = {}) => ({ target, button: 0, buttons: 1, clientX: x, clientY: 0, pointerId: 1, pointerType: 'mouse', ...extra });

test('rating-path: стрелка и перетаскивание вращают сферу, отпущенная за сценой кнопка — нет', () => drawnSphere(({ stage, flush, at }) => {
  const key = screenKey('CHAT');
  let last = at(key);
  const moved = () => { flush(); const now = at(key); const changed = now !== last; last = now; return changed; };
  stage.dispatch('keydown', { key: 'ArrowLeft' });
  assert.ok(moved(), 'стрелка');
  stage.dispatch('pointerdown', pointer(stage, 0));
  stage.dispatch('pointermove', pointer(stage, 60));
  assert.ok(moved(), 'перетаскивание');
  stage.dispatch('pointermove', pointer(stage, 120, { buttons: 0 }));
  assert.ok(!moved(), 'кнопка не нажата');
}));

test('rating-path: клик по точке показывает её связки, Escape со сферы и из списка снимает выбор', () => drawnSphere(({ card, stage, flush, point }) => {
  const key = screenKey('MAIN');
  const pick = () => {
    stage.dispatch('pointerdown', pointer(point(key), 0));
    stage.dispatch('pointerup', pointer(point(key), 0));
    flush();
  };
  const content = card.querySelector('.rating-path');
  const selected = () => point(key).classList.contains('is-selected');
  pick();
  assert.ok(selected());
  assert.equal(card.querySelectorAll('.rating-path__row').length, 1);
  assert.equal(content.dispatch('keydown', { key: 'Escape' }).defaultPrevented, true);
  flush();
  assert.ok(!selected());
  assert.equal(card.querySelectorAll('.rating-path__row').length, 2);
  assert.equal(content.dispatch('keydown', { key: 'Escape' }).defaultPrevented, false, 'без выбора Escape остаётся странице');
}));

test('rating-path: поворот к выбору — с движением, при reduced motion — одним кадром', () => {
  for (const reduced of [true, false]) {
    drawnSphere(({ card, flush, frames }) => {
      card.querySelector('.rating-path__row').click();
      flush();
      assert.equal(frames.length, reduced ? 0 : 1, `reduced: ${reduced}`);
    }, { reduced });
  }
});
