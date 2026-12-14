/* R-50: пятна стекла шапки — плитка размером с окно в его координатах, без перерисовок прилипшей шапки */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignHeaderAmbient, ambientOffset } from '../site/js/shell/header-ambient.js';

test('плитка пятен — размер окна, сдвиг — положение левого края полосы стекла и верха шапки в окне', () => {
  assert.deepEqual(ambientOffset({ windowWidth: 1600, windowHeight: 1000, headerLeft: 112, headerTop: 28, glassInset: 1400 }), {
    '--ambient-attachment': 'scroll',
    '--ambient-size': '1600px 1000px',
    '--ambient-position': '1288px -28px',
  });
});

function fakePage({ glassLeft = '-1400px' } = {}) {
  const listeners = {};
  const observed = [];
  const writes = [];
  const box = { left: 112, top: 28 };
  const header = {
    parentElement: { id: 'page' },
    getBoundingClientRect: () => ({ ...box }),
    style: { setProperty: (name, value) => writes.push([name, value]) },
  };
  const win = {
    document: { documentElement: { clientWidth: 1600, clientHeight: 1000 }, body: { id: 'body' } },
    addEventListener: (type, listener, options) => { listeners[type] = { listener, options }; },
    frames: new Map(),
    nextFrame: 0,
    requestAnimationFrame(callback) { this.nextFrame += 1; this.frames.set(this.nextFrame, callback); return this.nextFrame; },
    cancelAnimationFrame(id) { this.frames.delete(id); },
    runFrame() { const due = [...this.frames.values()]; this.frames.clear(); for (const callback of due) callback(); },
    getComputedStyle: (node, pseudo) => ({ left: pseudo === '::before' ? glassLeft : 'auto' }),
    ResizeObserver: class {
      constructor(callback) { this.callback = callback; }
      observe(node) { observed.push(node); }
    },
  };
  return { header, win, box, listeners, observed, writes };
}

test('прокрутка до прилипания двигает пятна, после прилипания — ни одной записи стиля', () => {
  const page = fakePage();
  alignHeaderAmbient(page.header, page.win);
  assert.deepEqual(page.writes, [['--ambient-attachment', 'scroll'], ['--ambient-size', '1600px 1000px'], ['--ambient-position', '1288px -28px']]);
  assert.equal(page.listeners.scroll.options.passive, true);
  assert.deepEqual(page.observed, [page.header, page.header.parentElement, page.win.document.body, page.win.document.documentElement], 'сворачивание меню сдвигает шапку без resize окна');

  page.writes.length = 0;
  page.box.top = 0;
  page.listeners.scroll.listener();
  assert.deepEqual(page.writes, [['--ambient-position', '1288px 0px']]);

  page.writes.length = 0;
  for (let frame = 0; frame < 5; frame += 1) page.listeners.scroll.listener();
  assert.deepEqual(page.writes, [], 'запись стиля на кадре прокрутки перерисовала бы шапку');
});

test('resize окна меняет плитку', () => {
  const page = fakePage();
  alignHeaderAmbient(page.header, page.win);
  page.writes.length = 0;
  Object.assign(page.win.document.documentElement, { clientWidth: 1280, clientHeight: 900 });
  page.listeners.resize.listener();
  assert.deepEqual(page.writes, [['--ambient-size', '1280px 900px']]);
});

test('полоса шапки — только у прилипшей шапки: на месте шапка — часть панели рабочей области', async () => {
  const page = fakePage();
  const stuck = [];
  page.header.toggleAttribute = (name, force) => stuck.push([name, force]);
  alignHeaderAmbient(page.header, page.win);
  assert.deepEqual(stuck.at(-1), ['data-stuck', false], 'на месте — без полосы');
  page.box.top = 0;
  page.listeners.scroll.listener();
  assert.deepEqual(stuck.at(-1), ['data-stuck', true], 'прилипла — плотная полоса закрывает содержимое');
  const shell = (await import('node:fs')).readFileSync(new URL('../site/css/shell.css', import.meta.url), 'utf8');
  assert.match(shell, /#header\[data-stuck\]::before \{\s*opacity: 1;/);
});

test('о прилипании сообщается один раз на каждую смену', () => {
  const page = fakePage();
  const calls = [];
  alignHeaderAmbient(page.header, page.win, { onStuck: (stuck) => calls.push(stuck) });
  for (const top of [10, 0, 0, 0, 5]) {
    page.box.top = top;
    page.listeners.scroll.listener();
  }
  assert.deepEqual(calls, [true, false]);
});

test('конец перехода меню мерит место шапки заново: снятый transform не меняет размер', () => {
  const page = fakePage();
  alignHeaderAmbient(page.header, page.win);
  page.writes.length = 0;
  page.box.left = 280;
  assert.ok(page.listeners.navmotionend, 'positive control: шапка слушает конец перехода');
  page.listeners.navmotionend.listener();
  assert.deepEqual(page.writes, [['--ambient-position', '1120px -28px']]);
});

test('на кадрах перехода меню пятна идут за шапкой, после конца — ни одного кадра', () => {
  const page = fakePage();
  alignHeaderAmbient(page.header, page.win);
  page.writes.length = 0;
  page.listeners.navmotionstart.listener();
  page.listeners.navmotionstart.listener();
  assert.equal(page.win.frames.size, 1, 'повторное начало посреди перехода не заводит второй цикл');
  for (const left of [150, 200, 280]) {
    page.box.left = left;
    page.win.runFrame();
  }
  assert.deepEqual(page.writes, [['--ambient-position', '1250px -28px'], ['--ambient-position', '1200px -28px'], ['--ambient-position', '1120px -28px']]);
  page.listeners.navmotionend.listener();
  assert.equal(page.win.frames.size, 0, 'конец перехода снимает покадровый замер');
});
