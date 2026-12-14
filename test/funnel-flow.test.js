import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument } from './fake-dom.js';

installFakeDocument();
const { FLOW_CORE, FLOW_LAYERS, FLOW_VIEW, funnelChip, funnelFlow, funnelLayout, funnelShare, funnelStep, funnelSummary } = await import('../site/js/components/funnel-flow.js');

const tops = (d) => [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(([, , y]) => Number(y));

test('FUNNEL-1 слои: внешние шире внутреннего на свою долю и помещаются в строку потока', () => {
  const svg = funnelFlow([1, 0.5, 0.1], [1, 1, 1], { id: 'f' });
  const [far, near, core] = [...svg.querySelectorAll('*')].filter((node) => node.tagName === 'PATH').map((node) => Math.min(...tops(node.getAttribute('d'))));
  const mid = FLOW_VIEW.height / 2;
  assert.ok(Math.abs(mid - core - (FLOW_CORE * FLOW_VIEW.height) / 2) < 1e-9, 'самая толстая ступень — FLOW_CORE строки');
  assert.ok(Math.abs((mid - near) / (mid - core) - (1 + FLOW_LAYERS[1])) < 1e-9);
  assert.ok(Math.abs((mid - far) / (mid - core) - (1 + FLOW_LAYERS[0])) < 1e-9);
  assert.ok(far < near && near < core, 'внешний слой шире ближнего, ближний — шире внутреннего');
  assert.ok(far >= 0, 'внешний слой не выходит за рамку');
});

test('FUNNEL-2 тоны по колонкам — от первой известной ступени: светлый у неё, тёмный у последней', () => {
  const svg = funnelFlow([null, 1, 0.5, 0.2], [1, 1, 1, 1], { id: 'f' });
  const tones = svg.querySelectorAll('.funnel-flow__stop').map((stop) => Number(stop.attributes.class.match(/--(\d)/)[1]));
  assert.deepEqual(tones, [0, 0, 2, 2, 4, 4]);
  assert.equal(svg.querySelector('.funnel-flow__core').getAttribute('fill'), 'url(#f-fill)');
  assert.equal(funnelFlow([null, null], [1, 1], { id: 'f' }).children.length, 0, 'без чисел потока нет');
});

test('FUNNEL-3 чип: инверсный в потоке, рамкой вне потока; итог без изменения — без правой части', () => {
  const classes = (node) => node.attributes.class.split(' ');
  assert.deepEqual(classes(funnelChip(['1 %'])), ['funnel-chip', 'inverse-card']);
  assert.deepEqual(classes(funnelChip(['1 %', null], { quiet: true, compact: true })), ['funnel-chip', 'funnel-chip--quiet', 'funnel-chip--compact']);
  assert.equal(funnelSummary({ value: '1 %', context: 'x' }).querySelector('.funnel-summary__change'), null);
  const change = document.createElement('span');
  const summary = funnelSummary({ value: '1 %', context: 'x', change, base: 'к прошлому месяцу' });
  assert.equal(summary.querySelector('.funnel-summary__base').textContent, 'к прошлому месяцу');
});

test('FUNNEL-4 ступень: число, чип, подпись, второстепенная строка — только если задана; ответвление помечено', () => {
  const classes = (node) => [...node.children].map((child) => child.attributes.class);
  const full = funnelStep({ name: 'Полное', figure: ['7'], chip: funnelChip(['1 %']), caption: 'Имя', note: '5 % от прежней', branch: true });
  assert.deepEqual(classes(full), ['visually-hidden', 'funnel-step__count', 'funnel-step__chip-place', 'funnel-step__label', 'funnel-step__note']);
  assert.equal(full.querySelector('.funnel-step__label').getAttribute('aria-hidden'), 'true', 'подпись не озвучивается вторым разом после полного названия');
  assert.equal(full.title, 'Полное', 'без своей подсказки — полное название');
  assert.ok(full.attributes.class.split(' ').includes('funnel-step--branch'));
  const bare = funnelStep({ figure: [], caption: 'Имя' });
  assert.deepEqual(classes(bare), ['funnel-step__count', 'funnel-step__chip-place', 'funnel-step__label']);
  assert.equal(bare.attributes.class, 'funnel-step');
});

test('FUNNEL-5 раскладка: список ступеней озвучивается, каркас заглушки — нет', () => {
  const layout = (options) => funnelLayout({ flow: funnelFlow([1], [1]), steps: [funnelStep({ figure: ['1'], caption: 'a' })], className: 'x', ...options });
  const list = layout().querySelector('.funnel__steps');
  assert.equal(list.getAttribute('role'), 'list');
  assert.ok(!list.getAttribute('aria-hidden'));
  assert.equal(layout({ decorative: true }).querySelector('.funnel__steps').getAttribute('aria-hidden'), 'true');
  assert.deepEqual(layout({ notes: true }).attributes.class.split(' '), ['funnel', 'funnel--notes', 'x']);
});

test('FUNNEL-6 доля: меньше 1 % — два знака, с 1 % — один', () => {
  const text = (value) => funnelShare(value).replace(/\s/g, ' ');
  assert.deepEqual([0.29, 0.999, 1, 6.34].map(text), ['0,29 %', '1,00 %', '1,0 %', '6,3 %']);
});
