/**
 * Поведение индикаторов (C-04, C-05): тон, текст для screen reader и разметка компонентов на минимальном DOM.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installFakeDocument, readableText } from './fake-dom.js';
import { createBlock } from '../site/js/shell/block.js';
import { DELTA_SHAPES, GROWTH, badgeNode, deltaNode, trendDotNode } from '../site/js/blocks/metric-card.js';
import { shareTrend } from '../site/js/blocks/verbatim-cards.js';
import { delta, signTone } from '../site/js/components/delta.js';
import { legendItem, legendList, legendMarker } from '../site/js/components/legend.js';
import { sparkline } from '../site/js/components/sparkline.js';
import { icon, withStars } from '../site/js/ui/icons.js';
import { sparklineScale } from '../site/js/core/timeseries.js';

installFakeDocument();
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const classes = (node) => node.attributes.class.split(' ');
const toneOf = (node) => classes(node).find((name) => name.startsWith('tone--'));

test('C-04 дельта: тон из направления или явный, стрелка скрыта, направление названо словом', () => {
  const up = delta({ text: '+0,09', direction: 'up', caption: 'рост к предыдущему периоду' });
  assert.deepEqual([classes(up)[0], toneOf(up)], ['delta', 'tone--positive']);
  assert.equal([...up.children].find((child) => child.tag === 'svg').attributes['aria-hidden'], 'true');
  assert.equal(readableText(up), '+0,09, рост к предыдущему периоду');
  assert.equal(toneOf(delta({ text: '1,5 %', direction: 'up', tone: 'negative' })), 'tone--negative');
  assert.equal([...delta({ text: '-0,17', tone: 'negative', arrow: false }).children].some((child) => child.tag === 'svg'), false);
});

test('C-04 тон вклада по знаку: неизвестный и нулевой вклад — нейтральный', () => {
  assert.deepEqual([-0.1, 0.2, 0, null, undefined, Number.NaN].map(signTone), ['negative', 'positive', 'neutral', 'neutral', 'neutral', 'neutral']);
});

test('C-04 тон по смыслу роста: бейдж плана, низкие оценки, число оценок, доля жалобы', () => {
  const plan = { min: 4.85, max: 4.95 };
  assert.deepEqual([4.9, 4.97, 4.8].map((value) => { const node = badgeNode(value, plan); return [node.textContent, toneOf(node)]; }), [
    ['В плане', 'tone--quiet'], ['Выше плана', 'tone--positive'], ['Ниже плана', 'tone--negative'],
  ]);
  const tone = (value, growth) => toneOf(deltaNode(value, { shape: DELTA_SHAPES.count, growth }));
  assert.deepEqual([tone(11, GROWTH.bad), tone(-6, GROWTH.bad), tone(557, GROWTH.volume), tone(-40, GROWTH.volume), tone(3, GROWTH.good)], [
    'tone--negative', 'tone--positive', 'tone--neutral', 'tone--negative', 'tone--positive',
  ]);
  assert.equal(toneOf(trendDotNode(11, { shape: DELTA_SHAPES.count, growth: GROWTH.bad })), 'tone--negative');
  assert.deepEqual([0.5, -0.5, 0].map((value) => shareTrend(value).tone), ['negative', 'positive', 'neutral']);
});

test('C-04 звезда — иконка, скрытая от screen reader, а слово «звёзд» — текстом; заголовок карточки идёт через withStars', () => {
  const nodes = withStars('Доля 5★');
  assert.equal(nodes[0], 'Доля 5');
  assert.equal(nodes[1].attributes['aria-hidden'], 'true');
  assert.equal(nodes[2].textContent, ' звёзд');
  const heading = createBlock({ title: 'Доля 5★' }).element.querySelector('.card__title');
  assert.equal(readableText(heading), 'Доля 5 звёзд');
  assert.match(read('site/js/blocks/distribution.js'), /node\.append\(\.\.\.withStars\(text\)\)/);
});

test('J-182 слово после звезды склоняется по числу перед ней', () => {
  assert.equal(withStars('1★')[2].textContent, ' звезда');
  assert.equal(withStars('Оценки 2★ и 4★')[2].textContent, ' звезды');
  assert.equal(withStars('Оценки 2★ и 4★')[5].textContent, ' звезды');
  assert.equal(withStars('Доля 11★')[2].textContent, ' звёзд');
  assert.equal(withStars('★')[1].textContent, ' звёзд');
});

test('C-04 иконка декоративна: aria-hidden и вне порядка фокуса', () => {
  const arrow = icon('trend-up');
  assert.deepEqual([arrow.attributes['aria-hidden'], arrow.attributes.focusable], ['true', 'false']);
});

test('C-05 легенда: форма индикатора повторяет отметку ряда, список читается по пунктам', () => {
  const band = legendItem('План', 'plan', 'band');
  assert.equal(band.attributes.role, 'listitem');
  assert.deepEqual(classes(band.children[0].children[0]), ['legend-item__band', 'tone--plan']);
  assert.deepEqual(classes(legendItem('VOC', null, 'zones').children[0].children[0]), ['legend-item__zones']);
  assert.equal(legendList([band]).attributes.role, 'list');
  assert.throws(() => legendItem('VOC', 'positive', 'arrow'));
});

test('C-05 знак ключа без подписи: крупная точка «Дней плана» — модификатором поля, тон — классом', () => {
  const marker = legendMarker('plan-in', 'dot', { large: true });
  assert.deepEqual(classes(marker), ['legend-item__marker', 'legend-item__marker--large']);
  assert.equal(marker.attributes['aria-hidden'], 'true');
  assert.deepEqual(classes(marker.children[0]), ['legend-item__dot', 'tone--plan-in']);
  assert.deepEqual(classes(legendMarker('negative')), ['legend-item__marker']);
});

test('C-05 sparkline: линия — по участкам без пропусков, каждая точка ряда — кружком, пропуск — без кружка', () => {
  const svg = sparkline([4.8, null, 4.7, 4.9], { tone: 'negative' });
  assert.deepEqual([...svg.children].map((child) => child.tag), ['defs', 'path', 'path', 'circle', 'circle', 'circle']);
  assert.equal(toneOf(svg), 'tone--negative');
});

test('R-50 sparkline: под участком линии — заливка своим градиентом, гаснущая к низу', () => {
  const svg = sparkline([4.8, null, 4.7, 4.9], { tone: 'negative' });
  const [defs, area, line] = svg.children;
  const gradient = defs.children[0];
  assert.equal(area.attributes.class, 'sparkline__area');
  assert.equal(area.attributes.fill, `url(#${gradient.attributes.id})`);
  assert.match(area.attributes.d, / Z$/);
  assert.equal(line.attributes.class, 'sparkline__line');
  const other = sparkline([4.8, 4.9], { tone: 'positive' });
  assert.notEqual(other.children[0].children[0].attributes.id, gradient.attributes.id, 'id градиента у каждого sparkline свой');
});

test('D-52 шаг sparkline — самый мелкий, при котором точек не больше 16', () => {
  const cases = [
    ['2026-05-01', '2026-05-01', 'day'],
    ['2026-05-01', '2026-05-16', 'day'],
    ['2026-05-01', '2026-05-17', 'week'],
    ['2026-05-01', '2026-05-31', 'week'],
    ['2026-01-01', '2026-04-30', 'month'],
    ['2025-06-01', '2026-05-31', 'month'],
    ['2024-06-01', '2026-05-31', 'quarter'],
  ];
  for (const [from, to, scale] of cases) assert.equal(sparklineScale({ from, to }), scale, `${from}–${to}`);
});

test('D-52 тренд топа проблем — не мельче месяца; J-13 heatmap имеет ручной масштаб', () => {
  const antidrivers = read('site/js/blocks/antidrivers.js');
  assert.match(antidrivers, /const scale = heatmapScale\(context\.period, viewContext\.period\)/);
  assert.match(antidrivers, /recommendedScale\(viewPeriod\)/);
  assert.match(antidrivers, /buildHeatmap\([^\n]*\bscale\b/);
  /* J-128: ДКО переехал в «Топ проблем» — своей карты у антидрайверов нет */
  assert.doesNotMatch(antidrivers, /buildCategoryHeatmap/);
});

test('C-04 delta plain: число цвета текста, тоном только стрелка', () => {
  installFakeDocument();
  assert.match(delta({ text: '1,5 %', direction: 'up', tone: 'negative', plain: true }).attributes.class, /\bdelta--plain\b/);
  assert.doesNotMatch(delta({ text: '+0,04', direction: 'up' }).attributes.class, /delta--plain/);
  const css = readFileSync(new URL('../site/css/components/indicators.css', import.meta.url), 'utf8');
  assert.match(css, /\.delta--plain\s*\{[^}]*color:\s*var\(--color-text-strong\)/);
  /* J-70: стрелка — знак тона, цвет как у текста тона (ink): чистый зелёный светлой темы на белом знаком не читается */
  assert.match(css, /\.delta--plain \.delta__arrow\s*\{[^}]*color:\s*var\(--tone-ink, var\(--tone\)\)/);
});
