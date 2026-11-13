/*
  Переход бокового меню без раскладки страницы на каждом кадре: панель едет transform, меню меняет только
  свою ширину, колонка ставится один раз — docs/ui-shell.md (боковое меню), D-56
*/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = { dataset: {} };
globalThis.document = { documentElement: root };
const ends = [];
globalThis.dispatchEvent = (event) => ends.push(event.type);
const TOKENS = { '--nav-width': '232px', '--nav-width-collapsed': '64px', '--motion-base': '220ms', '--ease-standard': 'ease' };
globalThis.getComputedStyle = () => ({ getPropertyValue: (name) => TOKENS[name] ?? '' });
let reduce = false;
globalThis.matchMedia = (query) => ({ matches: reduce && query.includes('reduce') });
const { animateNav } = await import('../site/js/shell/nav-motion.js');

function animated(width) {
  const runs = [];
  const node = {
    width,
    getBoundingClientRect: () => ({ width: node.width }),
    animate(keyframes, timing) {
      let settle;
      const run = { keyframes, timing, cancelled: false, finished: new Promise((resolve) => { settle = resolve; }), cancel() { run.cancelled = true; } };
      run.end = () => settle();
      runs.push(run);
      return run;
    },
  };
  return { node, runs };
}

const toggle = (collapse) => () => {
  if (collapse) root.dataset.nav = 'collapsed';
  else delete root.dataset.nav;
};

test('раскрытие: меню растёт по ширине, панель едет transform от узкой колонки, колонка ставится в конце', async () => {
  root.dataset.nav = 'collapsed';
  const nav = animated(64);
  const workspace = animated(1000);
  animateNav(nav.node, workspace.node, toggle(false));
  assert.equal(root.dataset.nav, undefined, 'состояние меню — с первого кадра (J-256)');
  assert.ok('navMotion' in root.dataset, 'на время перехода колонка узкая');
  assert.deepEqual(nav.runs[0].keyframes, [{ width: '64px' }, { width: '232px' }]);
  assert.deepEqual(workspace.runs[0].keyframes, [{ transform: 'translateX(0px)' }, { transform: 'translateX(168px)' }]);
  assert.deepEqual(Object.keys(workspace.runs[0].keyframes[0]), ['transform'], 'панель — только transform: без layout на кадре');
  assert.equal(workspace.runs[0].timing.duration, 220);
  nav.runs[0].end();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal('navMotion' in root.dataset, false, 'конец перехода ставит итоговую колонку');
  assert.ok(nav.runs[0].cancelled && workspace.runs[0].cancelled, 'анимации сняты вместе с переходом, без кадра между ними');
  assert.deepEqual(ends, ['navmotionstart', 'navmotionend'], 'начало и конец перехода объявлены: стекло шапки идёт за панелью');
});

test('сворачивание: панель уже разложена по узкой колонке и едет обратно к ней', () => {
  delete root.dataset.nav;
  const nav = animated(232);
  const workspace = animated(1000);
  animateNav(nav.node, workspace.node, toggle(true));
  assert.deepEqual(nav.runs[0].keyframes, [{ width: '232px' }, { width: '64px' }]);
  assert.deepEqual(workspace.runs[0].keyframes, [{ transform: 'translateX(168px)' }, { transform: 'translateX(0px)' }]);
});

test('повторное нажатие посреди перехода едет от видимой ширины и снимает прошлый переход', () => {
  root.dataset.nav = 'collapsed';
  const nav = animated(64);
  const workspace = animated(1000);
  animateNav(nav.node, workspace.node, toggle(false));
  nav.node.width = 150;
  animateNav(nav.node, workspace.node, toggle(true));
  assert.ok(nav.runs[0].cancelled, 'прошлый переход снят');
  assert.deepEqual(nav.runs[1].keyframes, [{ width: '150px' }, { width: '64px' }]);
  assert.deepEqual(workspace.runs[1].keyframes[0], { transform: 'translateX(86px)' });
  nav.runs[1].end();
});

test('prefers-reduced-motion: сразу итоговое состояние, без анимаций и без узкой колонки', () => {
  reduce = true;
  delete root.dataset.navMotion;
  root.dataset.nav = 'collapsed';
  const nav = animated(64);
  const workspace = animated(1000);
  try {
    animateNav(nav.node, workspace.node, toggle(false));
  } finally {
    reduce = false;
  }
  assert.equal(root.dataset.nav, undefined);
  assert.equal(nav.runs.length + workspace.runs.length, 0);
  assert.equal('navMotion' in root.dataset, false);
});

const SHELL = readFileSync(new URL('../site/css/shell.css', import.meta.url), 'utf8');
const appRule = (css) => css.match(/\n\.app \{[^}]*\}/)[0];

test('CSS: сетка меню не анимирует колонку, переход держит узкую колонку и обрезает уехавшую панель', () => {
  assert.doesNotMatch(appRule(SHELL), /transition/, 'переход grid-template-columns раскладывал страницу на каждом кадре');
  assert.match(SHELL, /:root\[data-nav-motion\] \.app \{[^}]*grid-template-columns: var\(--nav-width-collapsed\)[^}]*overflow-x: clip/);
});

test('positive control: возвращённый переход колонки ловится', () => {
  const broken = SHELL.replace(/(\n\.app \{[^}]*align-items: start;)/, '$1\n  transition: grid-template-columns var(--motion-base) var(--ease-standard);');
  assert.throws(() => assert.doesNotMatch(appRule(broken), /transition/));
});
