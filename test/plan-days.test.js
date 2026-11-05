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

const renderRing = async (counts) => {
  installFakeDocument();
  const { renderPlanDays } = await import('../site/js/blocks/plan-days.js');
  let content;
  const block = { setHead() {}, setState() { throw new Error('state'); }, setContent(node) { content = node; } };
  const marks = { below: 3, above: 5, in: 4 };
  const dates = Array.from({ length: 31 }, (_, index) => `2026-05-${String(index + 1).padStart(2, '0')}`);
  const statuses = Object.entries(counts).flatMap(([status, count]) => Array(count).fill(status));
  const slice = statuses.flatMap((status, index) => day(dates[index], marks[status]));
  renderPlanDays(block, { slice, state: { channel: 'АБМ' }, reference: { plan: PLANS } });
  const ring = content.children[1];
  return ring.children
    .filter((node) => node.getAttribute('class')?.startsWith('plan-days__arc'))
    .map((arc) => ({
      status: arc.getAttribute('class').split('--')[1],
      dash: arc.getAttribute('stroke-dasharray').split(' ').map(Number),
      offset: Number(arc.getAttribute('stroke-dashoffset')),
      length: Number(arc.getAttribute('pathLength')),
    }));
};

test('J-87 геометрия кольца: первая дуга от верхней точки, следующие накапливают пройденное', async () => {
  const arcs = await renderRing({ below: 2, above: 1, in: 1 });
  assert.deepEqual(arcs, [
    { status: 'below', dash: [50, 50], offset: 25, length: 100 },
    { status: 'above', dash: [25, 75], offset: -25, length: 100 },
    { status: 'in', dash: [25, 75], offset: -50, length: 100 },
  ], 'окружность SVG начинается справа: сдвиг на четверть ставит начало наверх');
  for (const { dash } of arcs) assert.equal(dash[0] + dash[1], 100, 'штрих и пропуск закрывают окружность');
  assert.equal(arcs.reduce((sum, { dash }) => sum + dash[0], 0), 100, 'дуги закрывают всё кольцо');
});

test('J-87 геометрия кольца: нулевая часть пропускается и не сдвигает следующую', async () => {
  const arcs = await renderRing({ below: 3, in: 1 });
  assert.deepEqual(arcs.map(({ status, dash, offset }) => [status, dash[0], offset]), [['below', 75, 25], ['in', 25, -50]]);
  const single = await renderRing({ in: 4 });
  assert.deepEqual(single.map(({ status, dash, offset }) => [status, dash, offset]), [['in', [100, 0], 25]], 'единственная часть — всё кольцо от верхней точки');
  const late = await renderRing({ above: 1, in: 1 });
  assert.deepEqual(late.map(({ status, offset }) => [status, offset]), [['above', 25], ['in', -25]], 'без красной зелёная начинается сверху');
});

test('J-93 расклад 29 и 1: короткая серая дуга заканчивается у верхней точки', async () => {
  const arcs = await renderRing({ below: 29, in: 1 });
  assert.equal(arcs.length, 2);
  const [below, gray] = arcs;
  assert.ok(Math.abs(below.dash[0] - (29 * 100) / 30) < 1e-9);
  assert.ok(Math.abs(gray.dash[0] - 100 / 30) < 1e-9);
  assert.ok(Math.abs(gray.offset - below.offset + below.dash[0]) < 1e-9, 'серая начинается там, где кончилась красная');
  const percentFromRight = (arc, along) => (((along - arc.offset) % 100) + 100) % 100;
  assert.ok(Math.abs(percentFromRight(gray, gray.dash[0]) - 75) < 1e-9, 'конец серой — верхняя точка: 75 % окружности от правой');
});

/* Доля тона над поверхностью карточки: у верхней точки стоит только начало градиента. Приближение: фон карточки — градиент, берётся его базовый `--color-surface`; порог 1,5 отделяет прежние 12 %, это не норма контраста */
const luminance = (rgb) => {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const hexToRgb = (hex) => hex.match(/[0-9a-f]{2}/gi).map((part) => parseInt(part, 16));
const contrast = (left, right) => {
  const [high, low] = [luminance(left), luminance(right)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
};
const over = (tone, surface, share) => tone.map((value, index) => surface[index] + (value - surface[index]) * share);

test('J-93 серая дуга у верхней точки различима в обеих темах, градиент сохранён', () => {
  const tokens = readFileSync(new URL('../site/css/tokens.css', import.meta.url), 'utf8');
  const lightStart = tokens.indexOf(":root[data-theme='light']");
  assert.ok(lightStart > 0, 'positive control: блок светлой темы найден');
  const percent = (name) => Number(tokens.match(new RegExp(`--${name}:\\s*([\\d.]+)%`))[1]) / 100;
  const share = (name) => percent(tokens.match(new RegExp(`--${name}:\\s*color-mix\\(in srgb, var\\(--color-neutral\\) var\\(--([\\w-]+)\\), transparent\\)`))[1]);
  const start = share('plan-days-in-start');
  const end = share('plan-days-in-end');
  assert.ok(start < end, 'серая часть остаётся градиентом');
  const color = (source, name) => hexToRgb(source.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'))[1]);
  for (const [theme, source] of [['тёмная', tokens.slice(0, lightStart)], ['светлая', tokens.slice(lightStart)]]) {
    const surface = color(source, 'color-surface');
    const tone = color(source, 'color-neutral');
    assert.ok(contrast(over(tone, surface, start), surface) >= 1.5, `${theme}: начало градиента различимо на карточке`);
    assert.ok(contrast(over(tone, surface, 0.12), surface) < 1.5, `${theme}: positive control — прежние 12 % порог не проходят`);
  }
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
