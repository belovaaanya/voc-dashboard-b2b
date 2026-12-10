/*
  Жест таймлайна на всём main.js: период применяется на каждом кадре, в истории — одна запись на жест,
  тяжёлые блоки ждут отпускания с прежним содержимым — docs/blocks-dynamics.md, docs/ui-shell.md#скорость
*/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FakeElement } from './fake-dom.js';
import { installBrowser } from './helpers/dashboard-harness.js';

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');
/* Вид главной («Для продакта») — в режиме разработчика */
const { document, go, search } = installBrowser({ hostname: 'localhost', search: '?page=voc' });
/* Шкала рисуется только с размером сцены: у минимального DOM он нулевой */
for (const [name, value] of [['clientWidth', 500], ['clientHeight', 64]]) {
  const base = Object.getOwnPropertyDescriptor(FakeElement.prototype, name);
  Object.defineProperty(FakeElement.prototype, name, {
    get() { return this.classList?.contains('chart-timeline__stage') ? value : base.get.call(this); },
    configurable: true,
  });
}
/* История с записями и Back: harness только переписывает адрес */
const browserHistory = globalThis.history;
const entries = [];
let index = -1;
globalThis.history = {
  pushState(state, title, url) {
    browserHistory.pushState(state, title, url);
    entries.splice(index + 1, Infinity, search());
    index += 1;
  },
  replaceState(state, title, url) {
    browserHistory.replaceState(state, title, url);
    if (index < 0) index = 0;
    entries[index] = search();
  },
  back() {
    index -= 1;
    setTimeout(() => go(entries[index]), 0);
  },
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));
const loading = () => document.body.querySelectorAll('.state--loading').length > 0 || !document.body.querySelector('.card');
const settle = async () => {
  for (let attempt = 0; attempt < 30000 && loading(); attempt += 1) await tick();
  for (let attempt = 0; attempt < 20; attempt += 1) await tick();
};
await import(pathToFileURL(path.join(SITE, 'js', 'main.js')));
await settle();

const card = (modifier) => document.body.querySelector(`.${modifier}`);
const handle = (edge) => card('card--dynamics').querySelector(`.chart-timeline__handle[data-edge="${edge}"]`);
const frame = async () => {
  await tick();
  await tick();
};

test('стрелка на ручке: период применяется кадром, тяжёлые блоки ждут отпускания, в истории одна запись', async () => {
  const before = { entries: index, search: search() };
  const timeline = card('card--dynamics').querySelector('.chart-timeline');
  const insights = card('card--insights').children[1];
  const antidrivers = card('card--antidrivers').querySelector('.card__body');
  const antidriversContent = antidrivers.children[0];
  assert.ok(handle('to'), 'positive control: шкала нарисована');
  handle('to').focus();
  handle('to').dispatch('keydown', { key: 'ArrowLeft', shiftKey: true });
  await frame();
  assert.notEqual(search(), before.search, 'кадр применил период и записал его в адрес');
  assert.match(search(), /dynamics-to=/);
  assert.equal(index, before.entries + 1, 'первый кадр жеста — новая запись');
  assert.equal(card('card--dynamics').querySelector('.chart-timeline'), timeline, 'перерисовка графика берёт ту же шкалу');
  assert.equal(document.activeElement, handle('to'), 'фокус остаётся на ручке');
  assert.equal(antidrivers.children[0], antidriversContent, 'антидрайверы на кадрах жеста стоят с прежним содержимым');
  assert.equal(antidrivers.inert, true, 'прежнее содержимое без действий: его обработчики помнят прошлый срез');
  assert.equal(document.body.querySelectorAll('.state--loading').length, 0, 'без скелета');

  const groupPicker = () => document.body.querySelector('.card__period--local');
  const headAfterFirst = groupPicker();
  assert.ok(headAfterFirst, 'positive control: у шапки графика есть выбор периода');
  assert.ok(card('card--dynamics').querySelector('.card__period--local'), 'выбор периода — в шапке «Динамики VOC», не в строке группы');
  handle('to').dispatch('keydown', { key: 'ArrowLeft', shiftKey: true });
  await frame();
  assert.equal(index, before.entries + 1, 'следующие кадры заменяют запись');
  const during = search();

  handle('to').dispatch('keyup', { key: 'ArrowLeft' });
  await settle();
  assert.equal(index, before.entries + 1, 'отпускание — та же одна запись');
  assert.equal(search(), during);
  assert.equal(antidrivers.inert, false, 'после отпускания антидрайверы пересчитаны');
  assert.notEqual(groupPicker(), headAfterFirst, 'отпускание рисует шапку графика заново');
  assert.notEqual(antidrivers.children[0], antidriversContent, 'positive control: антидрайверы перерисованы новым периодом');
  assert.equal(insights.inert, false);
  assert.equal(document.activeElement, handle('to'), 'фокус на ручке новой шкалы');
  assert.notEqual(card('card--dynamics').querySelector('.chart-timeline'), timeline, 'отпускание того же состояния, что последний кадр, рисует новую шкалу');
  assert.equal(card('card--dynamics').querySelector('.chart-timeline__reset').disabled, false, '«Вернуть общий период» доступна после жеста');
});

test('жест, вернувшийся к прежнему диапазону, снимает свою запись', async () => {
  await settle();
  const before = { entries: index, search: search() };
  handle('to').focus();
  handle('to').dispatch('keydown', { key: 'ArrowRight' });
  await frame();
  assert.equal(index, before.entries + 1, 'positive control: кадр добавил запись');
  handle('to').dispatch('keydown', { key: 'ArrowLeft' });
  handle('to').dispatch('keyup', { key: 'ArrowLeft' });
  await settle();
  assert.equal(index, before.entries, 'Back не ведёт на промежуточный диапазон');
  assert.equal(search(), before.search);
  assert.notEqual(entries[before.entries + 1], before.search, 'снятая запись не переписана в копию прежней: Forward не стоит на месте');
});

test('Back посреди жеста: следующий жест рисует шапку группы на первом кадре', async () => {
  await settle();
  const shared = new URLSearchParams(search());
  for (const key of [...shared.keys()]) if (key.startsWith('dynamics-')) shared.delete(key);
  const start = `?${shared}`;
  go(start);
  await settle();
  handle('to').focus();
  handle('to').dispatch('keydown', { key: 'ArrowLeft', shiftKey: true });
  await frame();
  go(start);
  await settle();
  assert.equal(document.body.querySelector('.card__period--local'), null, 'positive control: Back вернул общий период');
  handle('to').focus();
  handle('to').dispatch('keydown', { key: 'ArrowLeft', shiftKey: true });
  await frame();
  assert.ok(document.body.querySelector('.card__period--local'), 'шапка группы нарисована своим периодом, а не застряла в прошлом жесте');
  handle('to').dispatch('keyup', { key: 'ArrowLeft' });
  await settle();
});
