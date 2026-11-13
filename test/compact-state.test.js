/**
 * J-39: пустая карточка метрики — одна короткая строка, пояснение в подсказке
 * и скрытым текстом; своя причина блока показывается сама.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installFakeDocument, readableText } from './fake-dom.js';

installFakeDocument();
const BLOCK = await import('../site/js/shell/block.js');
const { createBlock, EMPTY } = BLOCK;

const NBSP = ' ';
const text = (node) => readableText(node).replace(/\s+/g, ' ').trim();

test('CST-1 компактное «нет данных»: одна строка, пояснение в подсказке и для screen reader', () => {
  const block = createBlock({ id: 'voc-segment-3', title: 'VOC сегмента', compact: true });
  block.setState(EMPTY);
  const state = block.element.querySelector('.state');
  assert.ok(state.classList.contains('state--compact'));
  assert.equal(state.querySelector('.state__title').textContent, `Нет данных за${NBSP}период`);
  assert.equal(state.querySelector('.state__detail'), null, 'второго абзаца нет');
  assert.equal(state.attributes.title, 'Измените период или снимите часть фильтров.');
  assert.match(text(state), /период Измените период или снимите часть фильтров\.$/);
});

test('CST-1 своя причина блока — сама строка, без общего пояснения', () => {
  const block = createBlock({ id: 'voc-segment-3', title: 'VOC сегмента', compact: true });
  block.setState(EMPTY, 'Сегмента нет в выгрузке.');
  const state = block.element.querySelector('.state');
  assert.equal(state.querySelector('.state__title').textContent, `Сегмента нет в${NBSP}выгрузке.`);
  assert.equal(state.attributes.title, undefined);
});

test('CST-1 positive control: обычная карточка — заголовок и пояснение двумя абзацами', () => {
  const block = createBlock({ id: 'dynamics', title: 'Динамика VOC' });
  block.setState(EMPTY);
  const state = block.element.querySelector('.state');
  assert.ok(!state.classList.contains('state--compact'));
  assert.equal(state.querySelector('.state__title').textContent, `Нет данных за${NBSP}выбранный период`);
  assert.equal(state.querySelector('.state__detail').textContent, 'Измените период или снимите часть фильтров.');
});

test('CST-2 компактны все карточки метрик и только они', () => {
  const rows = readFileSync(new URL('../site/js/main.js', import.meta.url), 'utf8').split('\n').filter((row) => /^\s*\{ id: '/.test(row));
  /* J-189: в сетке шапки стоят и распределение с выводом — компактны только плитки card--metric */
  for (const row of rows) assert.equal(row.includes('compact: true'), row.includes("'card--metric "), row.trim().slice(0, 60));
});

test('CST-3 ошибка в компактной карточке оставляет свой заголовок, причина — в подсказке', () => {
  const { ERROR } = BLOCK;
  const block = createBlock({ id: 'voc-channel', title: 'VOC канала', compact: true });
  block.setState(ERROR, 'ratings.json: HTTP 404');
  const state = block.element.querySelector('.state');
  assert.equal(state.querySelector('.state__title').textContent, `Данные не${NBSP}загрузились`);
  assert.equal(state.attributes.title, 'ratings.json: HTTP 404');
});

test('CST-4 блок внутри группы — h3 под заголовком группы, отдельный блок — h2', () => {
  assert.equal(createBlock({ id: 'x', title: 'Антидрайверы', level: 3 }).element.querySelector('.card__title').tag, 'h3');
  assert.equal(createBlock({ id: 'y', title: 'Главный вывод' }).element.querySelector('.card__title').tag, 'h2');
  const main = readFileSync(new URL('../site/js/main.js', import.meta.url), 'utf8');
  assert.match(main, /createBlock\(\{ \.\.\.spec, level: GROUPED_HOSTS\.includes\(spec\.host\) \? 3 : 2 \}\)/);
  assert.match(main, /GROUPED_HOSTS = \['main', 'rail-main', 'drivers', 'problems', 'full'\]/);
});

test('CST-5 анимация D-56 берёт тело блока, а не тело группы вокруг него (J-40)', async () => {
  const { snapshotCards } = await import('../site/js/ui/motion.js');
  const inner = { contains: (node) => node === 'click', innerHTML: 'a' };
  const group = { contains: (node) => node === 'click', innerHTML: 'b' };
  assert.equal(snapshotCards([inner], 'click').acted, inner);
  assert.equal(snapshotCards([group, inner], 'click').acted, group, 'positive control: порядок документа без фильтра дал бы группу');
  assert.match(readFileSync(new URL('../site/js/ui/motion.js', import.meta.url), 'utf8'), /CARD_BODIES = '\.card__body:not\(\.card--group > \.card__body\)'/);
});
