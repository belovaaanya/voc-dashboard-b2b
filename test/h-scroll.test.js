/** Горизонтальная прокрутка (components/h-scroll.js): «Топ проблем», антидрайверы и детализация. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { hScroll, markEdges, rememberScroll } from '../site/js/components/h-scroll.js';

installFakeDocument();

test('HS-1 вид затухания — модификатор полосы; по умолчанию затухают оба края', () => {
  const classes = (fade) => hScroll(document.createElement('table'), { className: 'x-scroll', fade }).attributes.class.split(' ');
  assert.deepEqual(classes(undefined), ['h-scroll', 'scroll-area', 'x-scroll']);
  assert.deepEqual(classes('end'), ['h-scroll', 'scroll-area', 'h-scroll--fade-end', 'x-scroll']);
  assert.deepEqual(classes('none'), ['h-scroll', 'scroll-area', 'h-scroll--fade-none', 'x-scroll']);
  assert.throws(() => hScroll(document.createElement('table'), { fade: 'start' }), /Нет вида затухания/);
});

test('HS-2 края — по положению прокрутки', () => {
  const track = document.createElement('div');
  Object.assign(track, { scrollLeft: 0, clientWidth: 500, scrollWidth: 2000 });
  markEdges(track);
  assert.deepEqual([track.dataset.fadeStart, track.dataset.fadeEnd], ['false', 'true']);
  track.scrollLeft = 700;
  markEdges(track);
  assert.deepEqual([track.dataset.fadeStart, track.dataset.fadeEnd], ['true', 'true']);
});

test('HS-3 перерисовка: прокрутка переходит на новую полосу, без полосы — ничего', () => {
  const root = document.createElement('div');
  const old = hScroll(document.createElement('table'), { className: 'x-scroll' });
  root.append(old);
  old.scrollLeft = 340;
  const restore = rememberScroll(root, '.x-scroll');
  const fresh = hScroll(document.createElement('table'), { className: 'x-scroll' });
  root.replaceChildren(fresh);
  assert.equal(restore(), fresh);
  assert.equal(fresh.scrollLeft, 340);
  assert.equal(rememberScroll(null, '.x-scroll')(), null);
});

test('HS-4 края следят за шириной и полосы, и содержимого: колонка названий меняет таблицу без прокрутки', () => {
  const observed = [];
  const saved = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { observe(node) { observed.push(node); } };
  try {
    const table = document.createElement('table');
    const track = hScroll(table);
    assert.deepEqual(observed, [track, table]);
  } finally {
    globalThis.ResizeObserver = saved;
  }
});
