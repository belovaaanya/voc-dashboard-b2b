import { EMPTY } from '../block.js';
import { areaPaths, chartDomain, gapPaths, labelOrder, linePaths, plotPoints } from '../chart-geometry.js';
import { legendItem, legendList } from '../components/legend.js';
import { segmented } from '../components/segmented.js';
import { element, svgNode } from '../dom.js';
import { formatCount, formatDate, formatDateRange, formatVoc } from '../format.js';
import { planForSlice } from '../plan.js';
import { roundVoc } from '../round.js';
import { SCALE_OPTIONS, buildTimeSeries, recommendedScale } from '../timeseries.js';

/* График рисуется в пикселях сцены, а не в растянутом viewBox: иначе на узкой странице текст мельче роли (B-17) */
/* Сверху — место под подпись значения у точки на верхней границе шкалы (B-03) */
const MARGIN = { top: 26, right: 12, bottom: 28, left: 44 };
const POINT_RADIUS = 3;
const HIT_RADIUS = 10;
/* Запас клипа под маркер с обводкой и под обводку линии на границе шкалы; ряды по x обрезаны точно (B-02, V-05) */
const PLOT_BLEED = POINT_RADIUS * 2;
const LABEL_OFFSET = POINT_RADIUS + 4;
const LABEL_GAP = 2;
const LINE_SAMPLE = 3;
/* Подсказка встаёт над точкой и не закрывает её; у верхнего края места нет — под точкой */
const TOOLTIP_ROOM = 64;

let selectedScale = null;
let showCounts = true;
let chartSequence = 0;

function svgText(className, text, attributes) {
  const node = svgNode('text', className, attributes);
  node.textContent = text;
  return node;
}

function scaleTabs(block, context, scale) {
  return segmented({
    label: 'Масштаб графика',
    options: SCALE_OPTIONS,
    selected: scale,
    onSelect: (value) => {
      selectedScale = value;
      renderDynamics(block, context);
    },
  });
}

function expandAction(block, context) {
  const expanded = block.isExpanded();
  const setExpanded = (value) => {
    block.setExpanded(value, () => setExpanded(false));
    renderDynamics(block, context);
  };
  /* Escape сворачивает с контекстом последней отрисовки, а не той, в которой карточку развернули */
  if (expanded) block.setExpanded(true, () => setExpanded(false));
  return {
    id: 'expand',
    label: expanded ? 'Свернуть график' : 'Развернуть график',
    icon: expanded ? 'collapse' : 'expand',
    onClick: () => setExpanded(!expanded),
  };
}

function shownSeries(ratings, period, scale) {
  return buildTimeSeries(ratings, period, scale).map((point) => ({
    ...point,
    voc: roundVoc(point.voc),
  }));
}

function frameFor({ width, height }) {
  return {
    width,
    height,
    plot: { x: MARGIN.left, y: MARGIN.top, width: width - MARGIN.left - MARGIN.right, height: height - MARGIN.top - MARGIN.bottom },
  };
}

function yPosition(value, domain, plot) {
  return plot.height - ((value - domain.min) / (domain.max - domain.min)) * plot.height;
}

function appendClip(defs, id, plot, { y, height, sideBleed = 0 }) {
  const clip = svgNode('clipPath', null, { id });
  clip.append(svgNode('rect', null, { x: -sideBleed, y, width: plot.width + sideBleed * 2, height: Math.max(0, height) }));
  defs.append(clip);
}

/* Заливка тянется от линии к краю коридора и гаснет к нему (Figma 3204:2892) */
function appendGradient(defs, id, tone, { strong, clear }) {
  const gradient = svgNode('linearGradient', `chart-gradient chart-gradient--${tone}`, {
    id, gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0, y1: strong, y2: strong === clear ? clear + 1 : clear,
  });
  gradient.append(svgNode('stop', 'chart-gradient__strong', { offset: 0 }), svgNode('stop', 'chart-gradient__clear', { offset: 1 }));
  defs.append(gradient);
}

function appendGrid(svg, domain, plot) {
  const grid = svgNode('g', 'chart-grid', { transform: `translate(${plot.x} ${plot.y})` });
  for (const tick of domain.ticks) {
    const y = yPosition(tick, domain, plot);
    grid.append(svgNode('line', null, { x1: 0, y1: y, x2: plot.width, y2: y }));
    svg.append(svgText('chart-axis-label chart-axis-label--y', formatVoc(tick), { x: 0, y: plot.y + y, 'dominant-baseline': 'middle' }));
  }
  svg.append(grid);
}

function labelIndices(length, limit = 7) {
  if (length <= limit) return Array.from({ length }, (_, index) => index);
  return [...new Set(Array.from({ length: limit }, (_, index) => Math.round((index * (length - 1)) / (limit - 1))))];
}

function bucketLabel(bucket) {
  return bucket.from === bucket.to ? formatDate(bucket.from) : formatDateRange(bucket.from, bucket.to);
}

const edgeAnchor = (index, length) => (index === 0 ? 'start' : index === length - 1 ? 'end' : 'middle');

function appendXAxis(svg, series, points, frame) {
  const labels = svgNode('g', 'chart-axis chart-axis--x', { transform: `translate(${frame.plot.x} 0)` });
  for (const index of labelIndices(series.length)) {
    labels.append(svgText('chart-axis-label', formatDate(series[index].from), {
      x: points[index].x,
      y: frame.height - 4,
      'text-anchor': edgeAnchor(index, series.length),
    }));
  }
  svg.append(labels);
}

function appendBars(group, series, points, plot) {
  const maxCount = Math.max(...series.map(({ count }) => count), 1);
  const width = Math.max(2, Math.min(18, (plot.width / Math.max(series.length, 1)) * 0.55));
  const bars = svgNode('g', 'chart-bars');
  series.forEach((bucket, index) => {
    if (!bucket.count) return;
    const height = (bucket.count / maxCount) * plot.height * 0.34;
    bars.append(svgNode('rect', 'chart-bar', {
      x: points[index].x - width / 2,
      y: plot.height - height,
      width,
      height,
      rx: Math.min(2, width / 2),
    }));
  });
  group.append(bars);
}

function appendPathGroup(group, paths, className, attributes = {}) {
  const layer = svgNode('g', null, attributes);
  for (const path of paths) layer.append(svgNode('path', className, { d: path }));
  group.append(layer);
}

const clipped = (id) => ({ 'clip-path': `url(#${id})` });
const filled = (id) => ({ fill: `url(#${id})` });

function appendSeries(group, defs, points, plan, domain, ids, plot) {
  const ys = points.filter(({ y }) => y !== null).map(({ y }) => y);
  const [highest, lowest] = [Math.min(...ys), Math.max(...ys)];
  appendPathGroup(group, gapPaths(points), 'chart-line chart-line--gap');
  if (!plan) {
    appendGradient(defs, ids.fillAbove, 'positive', { strong: highest, clear: plot.height });
    appendPathGroup(group, areaPaths(points, plot.height), 'chart-area', filled(ids.fillAbove));
    appendPathGroup(group, linePaths(points), 'chart-line chart-line--default');
    return;
  }

  const top = yPosition(plan.max, domain, plot);
  const bottom = yPosition(plan.min, domain, plot);
  group.append(svgNode('rect', 'chart-plan-band', { x: 0, y: top, width: plot.width, height: bottom - top }));

  appendClip(defs, ids.above, plot, { y: -PLOT_BLEED, height: top + PLOT_BLEED });
  appendClip(defs, ids.inPlan, plot, { y: top, height: bottom - top });
  appendClip(defs, ids.below, plot, { y: bottom, height: plot.height - bottom + PLOT_BLEED });
  appendGradient(defs, ids.fillAbove, 'positive', { strong: Math.min(highest, top), clear: top });
  appendGradient(defs, ids.fillBelow, 'negative', { strong: Math.max(lowest, bottom), clear: bottom });

  appendPathGroup(group, areaPaths(points, top), 'chart-area', { ...clipped(ids.above), ...filled(ids.fillAbove) });
  appendPathGroup(group, areaPaths(points, bottom), 'chart-area', { ...clipped(ids.below), ...filled(ids.fillBelow) });
  const lines = linePaths(points);
  appendPathGroup(group, lines, 'chart-line chart-line--above', clipped(ids.above));
  appendPathGroup(group, lines, 'chart-line chart-line--in-plan', clipped(ids.inPlan));
  appendPathGroup(group, lines, 'chart-line chart-line--below', clipped(ids.below));
}

function showTooltip(tooltip, bucket, point, plot) {
  tooltip.textContent = `${bucketLabel(bucket)} · VOC ${formatVoc(bucket.voc)} · ${formatCount(bucket.count)} оценок`;
  tooltip.style.setProperty('--tooltip-x', `${plot.x + point.x}px`);
  tooltip.style.setProperty('--tooltip-y', `${plot.y + point.y}px`);
  tooltip.classList.toggle('chart-tooltip--below', plot.y + point.y < TOOLTIP_ROOM);
  tooltip.hidden = false;
}

function pointTone(value, plan) {
  if (!plan) return 'default';
  if (value > plan.max) return 'above';
  if (value < plan.min) return 'below';
  return 'in-plan';
}

const boxesOverlap = (a, b) => a.x < b.x + b.width + LABEL_GAP && b.x < a.x + a.width + LABEL_GAP
  && a.y < b.y + b.height + LABEL_GAP && b.y < a.y + a.height + LABEL_GAP;

/* Линия как препятствие для подписей — точками через несколько пикселей вдоль пути */
function lineObstacles(group, paths) {
  const probe = svgNode('path');
  group.append(probe);
  const boxes = [];
  for (const d of paths) {
    probe.setAttribute('d', d);
    const length = probe.getTotalLength();
    for (let at = 0; at <= length; at += LINE_SAMPLE) {
      const { x, y } = probe.getPointAtLength(at);
      boxes.push({ x: x - 1, y: y - 1, width: 2, height: 2 });
    }
  }
  probe.remove();
  return boxes;
}

/* Над точкой, под ней (у точки ниже коридора — сначала под), справа, слева */
function labelPositions(point, tone, anchor) {
  const vertical = [
    { y: point.y - LABEL_OFFSET, baseline: 'text-after-edge', anchor },
    { y: point.y + LABEL_OFFSET, baseline: 'text-before-edge', anchor },
  ];
  if (tone === 'below') vertical.reverse();
  return [
    ...vertical.map((position) => ({ ...position, x: point.x })),
    { x: point.x + LABEL_OFFSET, y: point.y, baseline: 'middle', anchor: 'start' },
    { x: point.x - LABEL_OFFSET, y: point.y, baseline: 'middle', anchor: 'end' },
  ];
}

/*
  Подпись не ложится на линию, маркер и другую подпись; не нашлось места — не показывается. Порядок — labelOrder,
  а минимуму и максимуму ряда, если иначе некуда, разрешено лечь на линию: при коллизии остаётся экстремум (B-03)
*/
function placePointLabels(group, series, points, plan, plot) {
  const values = series.map(({ voc }) => voc);
  const finite = values.filter(Number.isFinite);
  const extremes = [Math.min(...finite), Math.max(...finite)];
  const marks = points.filter(({ y }) => y !== null)
    .map(({ x, y }) => ({ x: x - POINT_RADIUS, y: y - POINT_RADIUS, width: POINT_RADIUS * 2, height: POINT_RADIUS * 2 }));
  const line = lineObstacles(group, [...linePaths(points), ...gapPaths(points)]);
  for (const index of labelOrder(values)) {
    const point = points[index];
    const tone = pointTone(values[index], plan);
    const label = svgText(`chart-point-label chart-point-label--${tone}`, formatVoc(values[index]));
    group.append(label);
    const positions = labelPositions(point, tone, edgeAnchor(index, series.length));
    const tryPositions = (obstacles) => positions.some(({ x, y, baseline, anchor }) => {
      label.setAttribute('x', x);
      label.setAttribute('y', y);
      label.setAttribute('dominant-baseline', baseline);
      label.setAttribute('text-anchor', anchor);
      const box = label.getBBox();
      const inside = box.x >= 0 && box.y >= -MARGIN.top && box.x + box.width <= plot.width && box.y + box.height <= plot.height;
      return inside && !obstacles.some((other) => boxesOverlap(box, other));
    });
    const fits = tryPositions([...marks, ...line]) || (extremes.includes(values[index]) && tryPositions(marks));
    if (fits) marks.push(label.getBBox());
    else label.remove();
  }
}

function appendPoints(block, marks, series, points, tooltip, plan, context, plot) {
  const hits = svgNode('g', 'chart-point-hits', { 'aria-hidden': 'true' });
  const group = svgNode('g', 'chart-points');
  series.forEach((bucket, index) => {
    const point = points[index];
    if (point.y === null) return;
    const circle = svgNode('circle', `chart-point chart-point--${pointTone(bucket.voc, plan)}`, {
      cx: point.x,
      cy: point.y,
      r: POINT_RADIUS,
    });
    /* Мишень шире точки макета: по точке в 6 px мышью не попасть */
    const hit = svgNode('circle', 'chart-point-hit', { cx: point.x, cy: point.y, r: HIT_RADIUS });
    circle.setAttribute('tabindex', '0');
    circle.setAttribute('role', 'button');
    circle.setAttribute('data-focus-date', bucket.from);
    const selected = context.state.focus >= bucket.from && context.state.focus <= bucket.to;
    circle.classList.toggle('is-selected', selected);
    circle.setAttribute('aria-pressed', String(selected));
    circle.setAttribute('aria-label', `${bucketLabel(bucket)}: VOC ${formatVoc(bucket.voc)}, ${formatCount(bucket.count)} оценок`);
    const reveal = () => showTooltip(tooltip, bucket, point, plot);
    const hide = () => {
      if (document.activeElement !== circle) tooltip.hidden = true;
    };
    const select = () => {
      const focus = selected ? null : bucket.from;
      context.setState({ ...context.state, focus });
      block.element.querySelector(`[data-focus-date="${bucket.from}"]`)?.focus();
    };
    for (const target of [circle, hit]) {
      target.addEventListener('mouseenter', reveal);
      target.addEventListener('mouseleave', hide);
      target.addEventListener('click', select);
    }
    circle.addEventListener('focus', reveal);
    circle.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      select();
    });
    circle.addEventListener('blur', () => {
      tooltip.hidden = true;
    });
    hits.append(hit);
    group.append(circle);
  });
  marks.append(hits, group);
}

function chartLegend(block, context, plan, hasPrevious) {
  const legend = element('div', 'chart-legend');
  const counts = element('button', 'chart-toggle', `Оценки: ${formatCount(context.slice.length)}`);
  counts.type = 'button';
  counts.setAttribute('aria-pressed', String(showCounts));
  counts.addEventListener('click', () => {
    showCounts = !showCounts;
    renderDynamics(block, context);
  });
  legend.append(counts, legendList([
    plan ? legendItem('VOC', null, 'zones') : legendItem('VOC', 'positive', 'line'),
    plan && legendItem('План', 'plan', 'band'),
    hasPrevious && legendItem('Прошлый период', 'neutral', 'dash'),
  ].filter(Boolean)));
  return legend;
}

function chartModel(context, scale, plan) {
  const current = shownSeries(context.slice, context.period, scale);
  const previous = shownSeries(context.previousSlice, context.previousPeriod, scale);
  const shownPlan = plan ? { ...plan, min: roundVoc(plan.min), max: roundVoc(plan.max) } : null;
  return {
    current,
    previous,
    hasPrevious: previous.some(({ voc }) => voc !== null),
    plan: shownPlan,
    domain: chartDomain(current, previous, shownPlan),
  };
}

function drawChart(block, context, stage, tooltip, model, size) {
  const frame = frameFor(size);
  const { plot } = frame;
  const { current, previous, hasPrevious, plan, domain } = model;
  const currentPoints = plotPoints(current, { width: plot.width, height: plot.height, ...domain });
  const previousPoints = plotPoints(previous, { width: plot.width, height: plot.height, ...domain });

  const svg = svgNode('svg', 'chart-svg', {
    width: frame.width,
    height: frame.height,
    viewBox: `0 0 ${frame.width} ${frame.height}`,
    role: 'img',
    'aria-label': `Динамика VOC за ${formatDateRange(context.period.from, context.period.to)}`,
  });
  svg.append(svgNode('title', null));
  svg.firstChild.textContent = 'Динамика VOC, план, предыдущий период и количество оценок';
  appendGrid(svg, domain, plot);
  appendXAxis(svg, current, currentPoints, frame);

  const defs = svgNode('defs');
  const prefix = `dynamics-${chartSequence += 1}`;
  const ids = Object.fromEntries(['series', 'marks', 'above', 'inPlan', 'below', 'fillAbove', 'fillBelow'].map((name) => [name, `${prefix}-${name}`]));
  const bled = { y: -PLOT_BLEED, height: plot.height + PLOT_BLEED * 2 };
  appendClip(defs, ids.series, plot, bled);
  appendClip(defs, ids.marks, plot, { y: -MARGIN.top, height: plot.height + MARGIN.top + PLOT_BLEED, sideBleed: PLOT_BLEED });
  const plotGroup = svgNode('g', 'chart-plot', { transform: `translate(${plot.x} ${plot.y})` });
  const series = svgNode('g', 'chart-series', { 'clip-path': `url(#${ids.series})` });
  const marks = svgNode('g', 'chart-marks', { 'clip-path': `url(#${ids.marks})` });
  if (showCounts) appendBars(series, current, currentPoints, plot);
  if (hasPrevious) appendPathGroup(series, linePaths(previousPoints), 'chart-line chart-line--previous');
  appendSeries(series, defs, currentPoints, plan, domain, ids, plot);
  const labels = svgNode('g', 'chart-point-labels', { 'aria-hidden': 'true' });
  marks.append(labels);
  appendPoints(block, marks, current, currentPoints, tooltip, plan, context, plot);
  plotGroup.append(series, marks);
  svg.append(defs, plotGroup);

  stage.querySelector('.chart-svg')?.remove();
  stage.prepend(svg);
  placePointLabels(labels, current, currentPoints, plan, plot);
}

/* Размер сцены известен только в документе: график рисуется после вставки и перерисовывается при смене размера */
function observeStage(stage, draw) {
  let drawn = '';
  const redraw = () => {
    const size = { width: Math.round(stage.clientWidth), height: Math.round(stage.clientHeight) };
    const key = `${size.width}x${size.height}`;
    if (!size.width || !size.height || key === drawn) return;
    drawn = key;
    draw(size);
  };
  const observer = new ResizeObserver(() => (stage.isConnected ? redraw() : observer.disconnect()));
  observer.observe(stage);
  redraw();
}

function renderChart(block, context, scale, plan) {
  const model = chartModel(context, scale, plan);
  const chart = element('div', 'chart');
  chart.append(chartLegend(block, context, model.plan, model.hasPrevious));
  const stage = element('div', 'chart-stage');
  const tooltip = element('div', 'chart-tooltip');
  tooltip.hidden = true;
  stage.append(tooltip);
  chart.append(stage);
  return { chart, draw: () => observeStage(stage, (size) => drawChart(block, context, stage, tooltip, model, size)) };
}

export function renderDynamics(block, context) {
  block.setTitle('Динамика VOC');
  if (context.slice.length === 0) {
    block.setHead();
    block.setState(EMPTY);
    return;
  }

  const scale = selectedScale ?? recommendedScale(context.period);
  const plan = planForSlice(context.reference?.plan, {
    channel: context.state.channel,
    from: context.period.from,
    to: context.period.to,
    filters: context.state.filters,
  });
  block.setHead({ period: context.period, controls: scaleTabs(block, context, scale), actions: expandAction(block, context) });
  const { chart, draw } = renderChart(block, context, scale, plan);
  block.setContent(chart);
  draw();
}
