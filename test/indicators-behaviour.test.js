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
  assert.equal(readableText(up), 'рост 0,09, рост к предыдущему периоду');
  assert.equal(toneOf(delta({ text: '1,5 %', direction: 'up', tone: 'negative' })), 'tone--negative');
  assert.equal([...delta({ text: '-0,17', tone: 'negative', arrow: false }).children].some((child) => child.tag === 'svg'), false);
});

test('C-04 дельта со стрелкой — без знака: стрелка и есть знак, направление для screen reader названо словом', () => {
  const visible = (node) => [...node.children].filter((child) => child.tag === 'span' && child.attributes.class !== 'visually-hidden').map((child) => child.textContent);
  assert.deepEqual(['+0,02', '−3 928', '+1,1 п. п.', '-0,005'].map((text, index) => visible(delta({ text, direction: index % 2 ? 'down' : 'up' }))),
    [['0,02'], ['3 928'], ['1,1 п. п.'], ['0,005']]);
  assert.equal(readableText(delta({ text: '−541', direction: 'down' })), 'падение 541');
  assert.equal(readableText(delta({ text: '0,00', direction: 'flat' })), 'без изменений 0,00');
  /* Без стрелки направление несёт только знак; число-не-изменение (`plain`) не трогаем */
  assert.equal(readableText(delta({ text: '−0,17', direction: 'down', arrow: false })), '−0,17');
  assert.equal(readableText(delta({ text: '12,5 %', direction: 'down', plain: true })), '12,5 %');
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

test('sparkline planFill: красная заливка у линии — только когда линия ниже плана, обрезана по заливке и не шире шестнадцати px', () => {
  const nodes = (root) => [root, ...[...(root.children ?? [])].flatMap(nodes)];
  const edgeOf = (values) => {
    const svg = sparkline(values, { tone: 'neutral', wide: true, fill: true, planFill: true, band: { min: 4.8, max: 4.9 }, domain: { min: 4.5, max: 5 } });
    return { all: nodes(svg), edge: nodes(svg).filter((node) => node.attributes?.class === 'plan-edge') };
  };
  const { all, edge: [edge] } = edgeOf([4.7, 4.6, 4.7]);
  const clip = all.find((node) => `url(#${node.attributes?.id})` === edge.attributes['clip-path']);
  assert.equal(clip.tag, 'clipPath');
  assert.ok(all.some((node) => `url(#${node.attributes?.id})` === clip.attributes['clip-path']), 'обрезка по краю коридора');
  const widths = [...edge.children].map((line) => Number(line.attributes['stroke-width']));
  assert.deepEqual(widths, [...widths].sort((a, b) => a - b));
  assert.equal(widths.at(-1), 32, 'половина обводки — 16 px от линии');
});

test('C-05 sparkline crispBand: коридор плана без размытия и скругления, границы — линиями на шкале', () => {
  const nodes = (root) => [root, ...[...(root.children ?? [])].flatMap(nodes)];
  const of = (root, name) => nodes(root).filter((node) => node.attributes?.class?.split(' ').includes(name));
  const options = { tone: 'neutral', wide: true, glow: true, band: { min: 4.88, max: 4.95 }, domain: { min: 4.86, max: 4.96 }, zones: false };
  const soft = sparkline([4.86, 4.9], options);
  assert.ok(of(soft, 'sparkline__band')[0].attributes.rx, 'без crispBand коридор прежний — скруглённый');
  assert.equal(of(soft, 'sparkline__band-edge').length, 0);
  const crisp = sparkline([4.86, 4.9], { ...options, crispBand: true });
  const [band] = of(crisp, 'sparkline__band');
  assert.ok(classes(band).includes('sparkline__band--crisp'));
  assert.equal(band.attributes.rx, undefined);
  const edges = of(crisp, 'sparkline__band-edge');
  const top = Number(band.attributes.y);
  const bottom = top + Number(band.attributes.height);
  assert.deepEqual(edges.map(({ attributes }) => Number(attributes.y1)).map((y) => Math.round(y * 1e6)), [top, bottom].map((y) => Math.round(y * 1e6)));
  /* Ровный коридор — одна полоса без слоёв прогрессивного размытия; обычный — размытая и чёткая копии под масками */
  assert.equal(of(crisp, 'plan-band').length, 0, 'crispBand без размытия');
  assert.equal(of(soft, 'plan-band').length, 2, 'positive control: обычный коридор — размытый и чёткий слои');
});

test('C-05 sparkline: label вернул null — точка без подписи, labelBelow — подпись под точкой', () => {
  const nodes = (root) => [root, ...[...(root.children ?? [])].flatMap(nodes)];
  const wrap = sparkline([4.86, 4.9, 4.88], { tone: 'neutral', wide: true, glow: true,
    label: (value, index) => (index === 1 ? null : String(value)), labelBelow: (index) => index === 2 });
  const labels = nodes(wrap).filter((node) => node.attributes?.class?.split(' ').includes('sparkline-labels__value'));
  assert.deepEqual(labels.map((node) => node.textContent), ['4.86', '4.88']);
  assert.deepEqual(labels.map((node) => classes(node).includes('sparkline-labels__value--below')), [false, true]);
  assert.ok(classes(wrap).includes('sparkline-labels--below'));
  const plain = sparkline([4.86, 4.9], { tone: 'neutral', wide: true, label: String });
  assert.ok(!classes(plain).includes('sparkline-labels--below'), 'без labelBelow место снизу не резервируется');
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

test('D-52 тренд топа проблем — не мельче месяца; J-13 heatmap берёт шаг группы', () => {
  const antidrivers = read('site/js/blocks/antidrivers.js');
  /* Шаг карты — общий шаг группы аналитики (context.step), «Кварталы» не заменяются; без группы — автоматический */
  assert.match(antidrivers, /const scale = context\.step \?\? groupStep\(null, viewContext\.period, context\.analyst\)/);
  assert.doesNotMatch(antidrivers, /scaleTabs|fitStep/);
  assert.match(antidrivers, /buildHeatmap\([^\n]*\bscale\b/);
  assert.match(antidrivers, /buildCategoryHeatmap\([^\n]*\bscale\b/, 'карта ДКО — тем же шагом');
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

test('коридор плана скруглён везде: ровный flatBand и ступенька тоже, радиус — токен', () => {
  const nodes = (root) => [root, ...[...(root.children ?? [])].flatMap(nodes)];
  const bandsOf = (root) => nodes(root).filter((node) => node.attributes?.class?.split(' ').includes('sparkline__band'));
  const flat = sparkline([4.86, 4.9], { tone: 'neutral', wide: true, band: { min: 4.88, max: 4.95 }, flatBand: true });
  assert.ok(Number(bandsOf(flat)[0].attributes.rx) > 0, 'flatBand скруглён');
  const stepped = sparkline([4.8, 4.9, 4.85], { tone: 'neutral', wide: true, bands: [{ min: 4.8, max: 4.9 }, { min: 4.82, max: 4.92 }, { min: 4.84, max: 4.94 }], flatBand: true });
  const steps = bandsOf(stepped);
  assert.equal(steps.length, 3, 'positive control: три ступени');
  for (const step of steps) assert.ok(Number(step.attributes.ry) > 0, 'у каждой ступени свои скруглённые углы');
  const tokens = read('site/css/tokens.css');
  for (const name of ['--radius-plan-band', '--radius-plan-band-line', '--radius-plan-band-key']) assert.match(tokens, new RegExp(`${name}:\\s*\\d+px`));
  assert.match(read('site/js/blocks/dynamics.js'), /rect: \{[^}]*rx: radius, ry: radius \}, className: 'chart-plan-band'/, 'полоса графика — rx и ry из токена');
});

test('коридор плана: прогрессивное размытие — слева мягко, справа чётко, маски дополняют друг друга, размытие только по вертикали', async () => {
  const { planBandLayers } = await import('../site/js/components/sparkline.js');
  const nodes = (root) => [root, ...[...(root.children ?? [])].flatMap(nodes)];
  const { defs, layers } = planBandLayers({ id: 't', rect: { x: 0, y: 10, width: 100, height: 20 }, className: 'chart-plan-band', fill: 'url(#g)', fade: [0.12, 0.8], deviation: 5, region: { x: 0, y: -100, width: 100, height: 300 } });
  assert.equal(layers.length, 2, 'positive control: размытый и чёткий слои');
  const [soft, crisp] = layers;
  assert.equal(soft.attributes.mask, 'url(#t-soft)');
  assert.equal(crisp.attributes.mask, 'url(#t-crisp)');
  assert.equal(soft.children[0].attributes.filter, 'url(#t-blur)');
  assert.equal(crisp.children[0].attributes.filter, undefined, 'справа полоса без размытия — граница плана чёткая');
  const all = defs.flatMap(nodes);
  const blur = all.find((node) => node.attributes?.class === 'plan-band__deviation');
  assert.equal(blur.attributes.stdDeviation, '0 5', 'по горизонтали не размывается: в растянутой линии радиус по X расплылся бы');
  const stops = (id) => [...all.find((node) => node.attributes?.id === id).children].map((stop) => Number(stop.attributes['stop-opacity']));
  const left = stops('t-soft-ramp');
  const right = stops('t-crisp-ramp');
  assert.ok(left.length > 2, 'переход — частые стопы, а не скачок');
  assert.equal(left[0], 1);
  assert.equal(left.at(-1), 0);
  left.forEach((value, index) => assert.ok(Math.abs(value + right[index] - 1) < 1e-9, `стоп ${index}: шва нет`));
  const ramp = all.find((node) => node.attributes?.id === 't-soft-ramp');
  assert.deepEqual([Number(ramp.attributes.x1), Number(ramp.attributes.x2)], [12, 80], 'переход — долями длины полосы');
  /* Сам коридор графика и мини-линий — через общий помощник, ровные коридоры — без него */
  assert.match(read('site/js/blocks/dynamics.js'), /planBandLayers\(\{/);
  const flat = sparkline([4.86, 4.9], { tone: 'neutral', wide: true, band: { min: 4.88, max: 4.95 }, flatBand: true });
  assert.equal(nodes(flat).filter((node) => node.attributes?.class?.split(' ').includes('plan-band')).length, 0, 'flatBand без размытия');
});
