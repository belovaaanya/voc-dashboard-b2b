import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ABOVE_PLAN, BELOW_PLAN, IN_PLAN, planDays } from '../site/js/core/plan.js';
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

test('J-87 плитка: строки в порядке референса — точка, подпись, число; затем кольцо; дуги идут в том же порядке', async () => {
  installFakeDocument();
  const { renderPlanDays } = await import('../site/js/blocks/plan-days.js');
  let content;
  const block = { setHead() {}, setState() { throw new Error('state'); }, setContent(node) { content = node; } };
  const slice = [...day('2026-05-01', 3), ...day('2026-05-02', 3), ...day('2026-05-03', 5), ...day('2026-05-04', 4)];
  /* Дни плана — в разделе «Для аналитика» за неполный месяц; на главной на их месте всегда конверсия */
  renderPlanDays(block, { slice, state: { channel: 'АБМ' }, reference: { plan: PLANS }, analyst: true });
  const [legend, slot] = content.children;
  const [ring] = slot.children;
  assert.deepEqual([...legend.children].map((item) => [item.children[1].textContent, item.children[2].textContent]), [['Ниже плана', '2'], ['Выше плана', '1'], ['В плане', '1']]);
  assert.ok([...legend.children].every((item) => item.children[0].classList.contains('legend-item__marker--large')), 'первой стоит точка ключа легенды');
  assert.deepEqual([...legend.children].map((item) => item.children[0].children[0].attributes.class), ['legend-item__dot tone--negative', 'legend-item__dot tone--positive', 'legend-item__dot tone--plan-in']);
  const arcs = ring.style.getPropertyValue('--plan-days-arcs');
  assert.deepEqual([...arcs.matchAll(/--plan-days-(\w+)-start/g)].map((match) => match[1]), ['below', 'above', 'in']);
  assert.equal(ring.getAttribute('aria-hidden'), 'true');
  for (const status of ['below', 'above', 'in']) assert.match(arcs, new RegExp(`--plan-days-${status}-end`), `${status}: дуга гаснет к концу`);
});

const sectors = async (counts) => {
  installFakeDocument();
  const { ringSectors } = await import('../site/js/blocks/plan-days.js');
  const days = { below: 0, above: 0, in: 0, ...counts };
  days.total = days.below + days.above + days.in;
  return ringSectors(days);
};

test('J-106 геометрия кольца: первая дуга от верхней точки, следующие накапливают пройденное', async () => {
  assert.deepEqual(await sectors({ below: 2, above: 1, in: 1 }), [
    { status: 'below', from: 0, to: 50 },
    { status: 'above', from: 50, to: 75 },
    { status: 'in', from: 75, to: 100 },
  ]);
});

test('J-106 геометрия кольца: нулевая часть пропускается и не сдвигает следующую', async () => {
  assert.deepEqual(await sectors({ below: 3, in: 1 }), [{ status: 'below', from: 0, to: 75 }, { status: 'in', from: 75, to: 100 }]);
  assert.deepEqual(await sectors({ in: 4 }), [{ status: 'in', from: 0, to: 100 }], 'единственная часть — всё кольцо от верхней точки');
  assert.deepEqual(await sectors({ above: 1, in: 1 }), [{ status: 'above', from: 0, to: 50 }, { status: 'in', from: 50, to: 100 }], 'без красной зелёная начинается сверху');
});

test('J-106 дуги закрывают кольцо без щели при любом раскладе', async () => {
  const arcs = await sectors({ below: 1, above: 1, in: 1 });
  assert.equal(arcs.at(-1).to, 100, 'округление не оставляет щели у верхней точки');
  arcs.slice(1).forEach((arc, index) => assert.equal(arc.from, arcs[index].to));
  const short = await sectors({ below: 29, in: 1 });
  assert.ok(Math.abs(short[1].to - short[1].from - 100 / 30) < 1e-9, 'J-93: короткая серая дуга заканчивается у верхней точки');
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

test('J-106 у всех дуг насыщенное начало и почти прозрачный конец; короткая дуга различима в обеих темах (J-93)', () => {
  const tokens = readFileSync(new URL('../site/css/tokens.css', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  const lightStart = tokens.indexOf(":root[data-theme='light']");
  assert.ok(lightStart > 0, 'positive control: блок светлой темы найден');
  const fade = Number(tokens.match(/--tone-ring-end:\s*([\d.]+)%/)[1]) / 100;
  for (const [status, tone] of [['below', 'negative'], ['above', 'positive'], ['in', 'neutral']]) {
    assert.match(tokens, new RegExp(`--plan-days-${status}-start:\\s*var\\(--color-${tone}\\)`));
    assert.match(tokens, new RegExp(`--plan-days-${status}-end:\\s*color-mix\\(in srgb, var\\(--color-${tone}\\) var\\(--tone-ring-end\\), transparent\\)`));
  }
  const color = (source, name) => hexToRgb(source.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, 'i'))[1]);
  for (const [theme, source] of [['тёмная', tokens.slice(0, lightStart)], ['светлая', tokens.slice(lightStart)]]) {
    const surface = color(source, 'color-surface');
    const tone = color(source, 'color-neutral');
    assert.ok(contrast(over(tone, surface, 1), surface) >= 1.5, `${theme}: начало серой дуги различимо на карточке`);
    assert.ok(contrast(over(tone, surface, fade), surface) < 1.5, `${theme}: positive control — конец дуги заметно прозрачнее`);
  }
  assert.match(css, /background:\s*conic-gradient\(var\(--plan-days-arcs\)\)/);
  assert.match(css, /mask:\s*radial-gradient/);
});

test('J-198 строки плитки — столбиком: точка, подпись, число; числа одной колонкой справа', () => {
  const css = readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  const legend = css.match(/\.plan-days__legend \{[^}]*\}/)?.[0] ?? '';
  const item = css.match(/\.plan-days__item \{[^}]*\}/)?.[0] ?? '';
  const count = css.match(/\.plan-days__count \{[^}]*\}/)?.[0] ?? '';
  const ring = css.match(/\.plan-days__ring \{[^}]*\}/)?.[0] ?? '';
  const layout = css.match(/\.plan-days \{[^}]*\}/)?.[0] ?? '';
  const caption = css.match(/\.plan-days__caption \{[^}]*\}/)?.[0] ?? '';
  assert.match(legend, /display:\s*grid/, 'общие колонки для всех строк');
  assert.match(item, /grid-template-columns:\s*subgrid/, 'строка берёт колонки легенды — числа вровень');
  assert.match(layout, /grid-template-columns:\s*max-content minmax\(0, var\(--plan-days-ring\)\)/, 'легенда своей ширины, кольцо — остаток не больше токена');
  assert.match(ring, /width:\s*100%/, 'кольцо во всю ячейку');
  assert.match(caption, /white-space:\s*nowrap/, 'подпись не переносится');
  assert.match(count, /justify-self:\s*end/, 'число прижато вправо');
  const shell = readFileSync(new URL('../site/css/shell.css', import.meta.url), 'utf8');
  assert.match(shell, /font-variant-numeric:\s*tabular-nums !important/, 'цифры одной ширины — глобальным правилом каркаса (tabular-nums-copy)');
  assert.doesNotMatch(count, /--type-value/, 'число не крупным кеглем значения');
});
