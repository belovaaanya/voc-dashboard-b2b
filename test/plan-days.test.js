import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ABOVE_PLAN, BELOW_PLAN, IN_PLAN, planDays } from '../site/js/plan.js';
import { rating } from './helpers/ratings.js';
import { installFakeDocument } from './fake-dom.js';

const PLANS = [{ channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4, max: 4.5 }];
const day = (date, ...marks) => marks.map((mark) => rating({ appeal_date: date, mark }));

test('J-85 дни считаются по VOC дня против коридора, границы включительно (D-22)', () => {
  const days = planDays([
    ...day('2026-05-01', 3), ...day('2026-05-02', 4), ...day('2026-05-03', 4, 5), ...day('2026-05-04', 5),
  ], PLANS, 'АБМ');
  assert.deepEqual({ below: days[BELOW_PLAN], in: days[IN_PLAN], above: days[ABOVE_PLAN], total: days.total }, { below: 1, in: 2, above: 1, total: 4 });
});

test('J-85 день без оценок или без записи плана не считается ни в какую сторону', () => {
  const days = planDays([...day('2026-04-30', 1), ...day('2026-05-01', 5)], PLANS, 'АБМ');
  assert.equal(days.total, 1);
  assert.equal(days[ABOVE_PLAN], 1);
  assert.equal(planDays(day('2026-05-01', 5), [], 'АБМ').total, 0, 'positive control: без плана дней нет');
  assert.equal(planDays(day('2026-05-01', 5), PLANS, 'НИБ').total, 0, 'план другого канала не применяется');
});

test('J-87 плитка: числа с подписями в порядке референса, затем кольцо; дуги идут в том же порядке', async () => {
  installFakeDocument();
  const { renderPlanDays } = await import('../site/js/blocks/plan-days.js');
  let content;
  const block = { setHead() {}, setState() { throw new Error('state'); }, setContent(node) { content = node; } };
  const slice = [...day('2026-05-01', 3), ...day('2026-05-02', 3), ...day('2026-05-03', 5), ...day('2026-05-04', 4)];
  renderPlanDays(block, { slice, state: { channel: 'АБМ' }, reference: { plan: PLANS } });
  const [legend, ring] = content.children;
  assert.deepEqual(legend.children.map((item) => [item.children[0].textContent, item.children[1].textContent]), [['2', 'Ниже плана'], ['1', 'Выше плана'], ['1', 'В плане']]);
  const arcs = ring.children.filter((node) => node.getAttribute('class')?.startsWith('plan-days__arc'));
  assert.deepEqual(arcs.map((arc) => arc.getAttribute('class').split('--')[1]), ['below', 'above', 'in']);
  assert.equal(arcs[2].getAttribute('stroke'), 'url(#plan-days-in)', 'серая часть — с градиентом');
  assert.equal(arcs[0].getAttribute('stroke'), 'url(#plan-days-below)', 'J-90: красная часть — с градиентом');
  assert.equal(arcs[1].getAttribute('stroke'), null, 'зелёная — сплошная');
  const stops = ring.children[0].children.flatMap((gradient) => gradient.children.map((stop) => stop.getAttribute('class')));
  assert.ok(stops.includes('plan-days__gradient-start plan-days__gradient-start--below'), 'positive control: стоп красной дуги есть');
});

test('J-90 красная дуга: сверху цвет подписи «Антидрайвер», к низу полупрозрачная; CSS не перекрывает градиент', () => {
  const css = readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  const tokens = readFileSync(new URL('../site/css/tokens.css', import.meta.url), 'utf8');
  assert.match(css, /\.plan-days__gradient-start--below\s*\{\s*stop-color:\s*var\(--color-negative\)/);
  assert.match(css, /\.plan-days__gradient-end--below\s*\{\s*stop-color:\s*var\(--plan-days-below-end\)/);
  assert.match(tokens, /--plan-days-below-end:\s*color-mix\(in srgb, var\(--color-negative\) var\(--tone-rim\), transparent\)/);
  assert.doesNotMatch(css, /\.plan-days__arc--below\s*\{[^}]*stroke:/, 'stroke в CSS сильнее атрибута и убрал бы градиент');
});

test('J-87 длинные числа плитки уходят на новую строку, а не наезжают друг на друга', () => {
  const css = readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  const legend = css.match(/\.plan-days__legend \{[^}]*\}/)?.[0] ?? '';
  const item = css.match(/\.plan-days__item \{[^}]*\}/)?.[0] ?? '';
  assert.match(legend, /flex-wrap:\s*wrap/, 'ряд чисел переносится');
  assert.match(item, /min-width:\s*min-content/, 'колонка не уже своего числа');
});
