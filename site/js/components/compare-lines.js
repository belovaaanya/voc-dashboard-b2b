/*
  Две линии VOC одного периода с закрашенным просветом: где первая группа выше — одна заливка, где ниже — другая.
  Группы различают яркость и пунктир, а не цвет; `coloured` — тон просвета, который подтверждён: `positive`, `negative` или null;
  просвет в другую сторону остаётся серым
*/

import { areaPaths, chartDomain, gapPaths, linePaths, plotPoints } from '../core/chart-geometry.js';
import { bindShortWords, formatBucket, formatDate, formatDayRange, formatDelta, formatRatings, formatVoc } from '../core/format.js';
import { element, svgNode } from '../ui/dom.js';
import { chartTooltip, showChartTooltip } from './chart-tooltip.js';
import { legendItem, legendList } from './legend.js';
import { observeStage } from './stage-observer.js';

const KEYS = ['inside', 'outside'];

/** Ключ двух групп: `names` и `shapes` — `{ inside, outside }`; форма знака — как у ряда. */
export function compareLegend(names, shapes) {
  return legendList(KEYS.map((key) => {
    const item = legendItem(names[key], null, shapes[key]);
    item.classList.add(`compare-key--${key}`);
    return item;
  }));
}

const MARGIN = { top: 12, right: 16, bottom: 24, left: 40 };
const LABEL_WIDTH = 96;
const EVENT_GAP = 8;
const POINT = { inside: 4, outside: 3 };

function bucketName({ from, to }, scale) {
  if (scale === 'week') return formatDayRange(from, to);
  return scale === 'day' ? formatDate(from) : formatBucket(from, scale);
}

function clipOf(id, paths) {
  const clip = svgNode('clipPath', null, { id });
  for (const d of paths) clip.append(svgNode('path', null, { d }));
  return clip;
}

/* Просвет между линиями: где раскатка выше — одна заливка, где ниже — другая; вторая линия обрезает площадь первой */
function appendGap(plotGroup, defs, lines, height, coloured) {
  const sides = [
    { id: 'compare-gap-above', area: areaPaths(lines.inside, height), clip: areaPaths(lines.outside, 0), tone: 'positive' },
    { id: 'compare-gap-below', area: areaPaths(lines.inside, 0), clip: areaPaths(lines.outside, height), tone: 'negative' },
  ];
  for (const { id, area, clip, tone } of sides) {
    defs.append(clipOf(id, clip));
    const group = svgNode('g', `compare-lines__gap tone--${coloured === tone ? tone : 'neutral'}`, { 'clip-path': `url(#${id})` });
    for (const d of area) group.append(svgNode('path', null, { d }));
    plotGroup.append(group);
  }
}

function tooltipContent(point, { scale, names }) {
  const line = (key) => element('span', 'chart-tooltip__value', point[key].voc === null ? `${names[key]}: нет оценок` : `${names[key]}: ${formatVoc(point[key].voc)} · ${formatRatings(point[key].count)}`);
  return [
    element('span', 'chart-tooltip__title', bucketName(point, scale)),
    ...KEYS.map(line),
    ...(point.delta === null ? [] : [element('span', 'chart-tooltip__hint', `Разница ${formatDelta(point.delta)}`)]),
  ];
}

/* Подпись уходит от линии туда, где места больше */
function appendEvent(body, { at, text }, count, plot) {
  const x = (at * plot.width) / Math.max(1, count - 1);
  const left = x > plot.width / 2;
  body.append(svgNode('line', 'compare-lines__event', { x1: x, y1: 0, x2: x, y2: plot.height }),
    svgText(bindShortWords(text), { x: x + (left ? -EVENT_GAP : EVENT_GAP), y: 0, 'text-anchor': left ? 'end' : 'start', 'dominant-baseline': 'hanging' }));
}

const svgText = (text, attributes) => {
  const node = svgNode('text', 'chart-axis-label', attributes);
  node.textContent = text;
  return node;
};

export function drawCompare(stage, tooltip, data, { width, height }) {
  const { points, scale, coloured, label } = data;
  /* Перерисовка по размеру: фокус остаётся на своём шаге, подсказка не висит на старом месте */
  const focused = stage.contains?.(document.activeElement) ? document.activeElement.getAttribute('data-step') : null;
  tooltip.hidden = true;
  stage.querySelector('svg')?.remove();
  const plot = { width: width - MARGIN.left - MARGIN.right, height: height - MARGIN.top - MARGIN.bottom };
  const domain = chartDomain(points.map(({ inside }) => inside), points.map(({ outside }) => outside));
  const lines = Object.fromEntries(KEYS.map((key) => [key, plotPoints(points.map((point) => point[key]), { ...plot, ...domain })]));
  const svg = svgNode('svg', 'chart-svg', { width, height });
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', label);
  const defs = svgNode('defs');
  const body = svgNode('g', null, { transform: `translate(${MARGIN.left} ${MARGIN.top})` });
  const grid = svgNode('g', 'chart-grid');
  for (const tick of domain.ticks) {
    const y = plot.height - ((tick - domain.min) / (domain.max - domain.min)) * plot.height;
    grid.append(svgNode('line', null, { x1: 0, y1: y, x2: plot.width, y2: y }));
    svg.append(svgText(formatVoc(tick), { x: 0, y: MARGIN.top + y, 'dominant-baseline': 'middle' }));
  }
  body.append(grid);
  appendGap(body, defs, lines, plot.height, coloured);
  for (const key of ['outside', 'inside']) {
    const group = svgNode('g', `compare-lines__series compare-key--${key}`);
    for (const d of linePaths(lines[key])) group.append(svgNode('path', 'compare-lines__line', { d }));
    for (const d of gapPaths(lines[key])) group.append(svgNode('path', 'compare-lines__bridge', { d }));
    for (const { x, y } of lines[key]) if (y !== null) group.append(svgNode('circle', 'compare-lines__point', { cx: x, cy: y, r: POINT[key] }));
    body.append(group);
  }
  if (data.event) appendEvent(body, data.event, points.length, plot);
  const every = Math.max(1, Math.ceil((points.length * LABEL_WIDTH) / plot.width));
  const column = plot.width / Math.max(1, points.length - 1);
  points.forEach((point, index) => {
    const { x } = lines.inside[index];
    const anchor = index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle';
    if (index % every === 0) svg.append(svgText(formatBucketLabel(point, scale), { x: MARGIN.left + x, y: height - 4, 'text-anchor': anchor }));
    const from = Math.max(0, x - column / 2);
    const hit = svgNode('rect', 'compare-lines__hit', { x: from, y: 0, width: Math.min(plot.width, x + column / 2) - from, height: plot.height, tabindex: 0, role: 'img', 'data-step': index });
    const content = () => tooltipContent(point, data);
    hit.setAttribute('aria-label', content().map(({ textContent }) => textContent).join('. '));
    const tops = KEYS.map((key) => lines[key][index].y).filter((y) => y !== null);
    const show = () => {
      guide.setAttribute('x1', x);
      guide.setAttribute('x2', x);
      guide.removeAttribute('visibility');
      showChartTooltip(tooltip, { x: MARGIN.left + x, y: MARGIN.top + Math.max(plot.height / 2, ...tops), content: content() });
    };
    const hide = () => {
      guide.setAttribute('visibility', 'hidden');
      tooltip.hidden = true;
    };
    hit.addEventListener('mouseenter', show);
    hit.addEventListener('focus', show);
    hit.addEventListener('mouseleave', hide);
    hit.addEventListener('blur', hide);
    body.append(hit);
  });
  const guide = svgNode('line', 'compare-lines__guide', { y1: 0, y2: plot.height, visibility: 'hidden' });
  grid.append(guide);
  svg.append(defs, body);
  stage.append(svg);
  if (focused !== null) svg.querySelector(`[data-step="${focused}"]`)?.focus();
}

/* На оси — начало недели: диапазон целиком — в подсказке */
const formatBucketLabel = (point, scale) => (scale === 'week' ? formatDate(point.from) : bucketName(point, scale));

/** `points`: `{ from, to, inside, outside, delta }`, у групп — `{ voc, count }`; `event` — `{ at, text }`: событие на оси шагов; `draw()` — после вставки в документ. */
export function compareChart(data) {
  const stage = element('div', 'chart-stage compare-lines');
  const tooltip = chartTooltip();
  stage.append(tooltip);
  return { node: stage, draw: () => observeStage(stage, (size) => drawCompare(stage, tooltip, data, size)) };
}
