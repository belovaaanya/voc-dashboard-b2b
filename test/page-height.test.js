/* Удержание высоты страницы при перерисовке — site/js/ui/page-height.js (J-187, J-195) */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdPageHeight, releasePageHeight } from '../site/js/ui/page-height.js';

/* Окно у низа страницы: содержимое после перерисовки короче того, что видно */
function pageAtBottom({ content, scrollY, innerHeight, scrollbar = 0 }) {
  const listeners = new Set();
  const root = { style: { minHeight: '' }, clientHeight: innerHeight - scrollbar };
  Object.defineProperty(root, 'scrollHeight', { get: () => Math.max(content.height, Number.parseFloat(root.style.minHeight) || 0) });
  const body = { getBoundingClientRect: () => ({ bottom: content.height - view.scrollY }) };
  const view = {
    document: { documentElement: root, body }, scrollY, innerHeight,
    addEventListener: (type, listener) => listeners.add(listener),
    removeEventListener: (type, listener) => listeners.delete(listener),
    scroll: (y) => { view.scrollY = Math.min(y, root.scrollHeight - root.clientHeight); listeners.forEach((listener) => listener({ type: 'scroll' })); },
  };
  return { root, view, listeners };
}

test('укоротившаяся страница у низа окна не прижимает прокрутку: высота отпускается до низа окна', () => {
  const content = { height: 3000 };
  const { root, view, listeners } = pageAtBottom({ content, scrollY: 2000, innerHeight: 1000 });
  holdPageHeight(view);
  assert.equal(root.style.minHeight, '3000px');
  content.height = 2900;
  releasePageHeight(view);
  assert.equal(root.style.minHeight, '3000px', 'низ окна остаётся на странице — прокрутка не прижимается');
  view.scroll(1950);
  assert.equal(root.style.minHeight, '3000px', 'прокрутка высоту не пишет, пока низ окна ниже содержимого');
  view.scroll(1800);
  assert.equal(root.style.minHeight, '', 'страница снова своей высоты');
  assert.equal(listeners.size, 0, 'слушатель снят');
});

test('страница, которая и так закрывает окно, отпускается сразу; вложенные удержания отпускает последнее', () => {
  const content = { height: 3000 };
  const { root, view, listeners } = pageAtBottom({ content, scrollY: 0, innerHeight: 1000 });
  holdPageHeight(view);
  holdPageHeight(view);
  releasePageHeight(view);
  assert.equal(root.style.minHeight, '3000px', 'первое отпускание вложенного удержания высоту держит');
  releasePageHeight(view);
  assert.equal(root.style.minHeight, '');
  assert.equal(listeners.size, 0);
});

test('новое удержание поверх хвоста возвращает исходную высоту, а не хвост', () => {
  const content = { height: 3000 };
  const { root, view } = pageAtBottom({ content, scrollY: 2000, innerHeight: 1000 });
  root.style.minHeight = '';
  holdPageHeight(view);
  content.height = 2500;
  releasePageHeight(view);
  assert.equal(root.style.minHeight, '3000px');
  holdPageHeight(view);
  content.height = 3200;
  releasePageHeight(view);
  assert.equal(root.style.minHeight, '', 'исходная высота — пустая');
});

test('горизонтальная полоса прокрутки не растит хвост: низ окна — clientHeight', () => {
  const content = { height: 3000 };
  const { root, view } = pageAtBottom({ content, scrollY: 2015, innerHeight: 1000, scrollbar: 15 });
  holdPageHeight(view);
  content.height = 2900;
  releasePageHeight(view);
  assert.equal(root.style.minHeight, '3000px');
  view.scroll(5000);
  view.scroll(5000);
  assert.equal(root.style.minHeight, '3000px', 'прокрутка вниз упирается в прежний низ');
  view.scroll(0);
});

test('содержимое, догрузившееся после отпускания, снимает хвост: прокрутка вниз не пишет высоту на каждом кадре', () => {
  const content = { height: 3000 };
  const { root, view, listeners } = pageAtBottom({ content, scrollY: 2000, innerHeight: 1000 });
  const observers = [];
  view.ResizeObserver = class {
    constructor(callback) { this.callback = callback; this.observed = []; observers.push(this); }
    observe(node) { this.observed.push(node); }
    disconnect() { this.observed = []; }
  };
  holdPageHeight(view);
  content.height = 2500;
  releasePageHeight(view);
  assert.equal(root.style.minHeight, '3000px');
  assert.deepEqual(observers[0].observed, [view.document.body], 'хвост следит за размером body');
  content.height = 4000;
  observers[0].callback();
  assert.equal(root.style.minHeight, '', 'выросшее содержимое закрывает окно — удержание снято');
  assert.equal(listeners.size, 0, 'слушатель прокрутки снят');
  assert.deepEqual(observers[0].observed, [], 'наблюдатель отключён');
});
