import { EMPTY } from '../block.js';
import { areaPaths, chartDomain, countAxis, curveSamples, gapPaths, hitColumns, labelOrder, linePaths, pillStart, placeLabels, plotPoints, xLabelIndices } from '../chart-geometry.js';
import { legendItem, legendList } from '../components/legend.js';
import { segmented } from '../components/segmented.js';
import { element, svgNode } from '../dom.js';
import { formatCount, formatDate, formatDateRange, formatInterval, formatVoc } from '../format.js';
import { downloadAction, dynamicsSheets, exportFileName } from '../export.js';
import { planForSlice } from '../plan.js';
import { roundVoc } from '../round.js';
import { SCALE_OPTIONS, buildTimeSeries, recommendedScale } from '../timeseries.js';

/* График рисуется в пикселях сцены, а не в растянутом viewBox: иначе на узкой странице текст мельче роли (B-17) */
/* Сверху — место под подпись значения у точки на верхней границе шкалы (B-03) */
const MARGIN = { top: 26, right: 12, bottom: 28, left: 44 };
const POINT_RADIUS = 3;
/* Запас клипа под маркер с обводкой и под обводку линии на границе шкалы; ряды по x обрезаны точно (B-02, V-05) */
const PLOT_BLEED = POINT_RADIUS * 2;
/* Переход тона линии — по центру границы коридора (J-15): точка у границы не стоит на сером участке */
const ZONE_FADE = 16;
const LABEL_OFFSET = POINT_RADIUS + 4;
const LABEL_GAP = 2;
const LINE_SAMPLE = 3;
/* Подпись даты `дд.мм.гг` ролью type-axis; с запасом, чтобы соседние не слипались */
const DATE_LABEL_WIDTH = 44;
/* Справа — шкала числа оценок под столбики: поле по самой длинной подписи, не уже подписи «Оценки» */
const COUNT_CAPTION = 'Оценки';
const COUNT_CHAR_WIDTH = 7;
const COUNT_AXIS_GAP = 8;
/* Столбики занимают нижнюю треть: выше идёт линия VOC, и они не спорят с ней */
const VOLUME_SHARE = 0.34;
/* Плашки перекрестья у осей: высота — строка роли оси с полями, ширина даты — под `дд.мм.гг` */
const PILL_HEIGHT = 18;
const PILL_GAP = 4;
const DATE_PILL_WIDTH = 56;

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

const countAxisWidth = (axis) => Math.max(COUNT_CAPTION.length, formatCount(axis.max).length) * COUNT_CHAR_WIDTH + COUNT_AXIS_GAP;

function frameFor({ width, height }, counts) {
  const right = counts ? countAxisWidth(counts) : MARGIN.right;
  return {
    width,
    height,
    plot: { x: MARGIN.left, y: MARGIN.top, width: width - MARGIN.left - right, height: height - MARGIN.top - MARGIN.bottom },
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

/* Сетка макета — пунктирная сеть: линии шкалы, промежуточные между ними и вертикали у подписей дат (Figma 3204:2909) */
function appendGrid(svg, domain, plot, xs) {
  const grid = svgNode('g', 'chart-grid', { transform: `translate(${plot.x} ${plot.y})` });
  domain.ticks.forEach((tick, index) => {
    const y = yPosition(tick, domain, plot);
    grid.append(svgNode('line', null, { x1: 0, y1: y, x2: plot.width, y2: y }));
    const next = domain.ticks[index + 1];
    if (next !== undefined) {
      const middle = yPosition((tick + next) / 2, domain, plot);
      grid.append(svgNode('line', 'chart-grid__minor', { x1: 0, y1: middle, x2: plot.width, y2: middle }));
    }
    svg.append(svgText('chart-axis-label chart-axis-label--y', formatVoc(tick), { x: 0, y: plot.y + y, 'dominant-baseline': 'middle' }));
  });
  for (const x of xs) grid.append(svgNode('line', 'chart-grid__minor', { x1: x, y1: 0, x2: x, y2: plot.height }));
  svg.append(grid);
}

const edgeAnchor = (index, length) => (index === 0 ? 'start' : index === length - 1 ? 'end' : 'middle');

function appendXAxis(svg, series, points, frame, indices) {
  const labels = svgNode('g', 'chart-axis chart-axis--x', { transform: `translate(${frame.plot.x} 0)` });
  for (const index of indices) {
    labels.append(svgText('chart-axis-label', formatDate(series[index].from), {
      x: points[index].x,
      y: frame.height - 4,
      'text-anchor': edgeAnchor(index, series.length),
    }));
  }
  svg.append(labels);
}

/* Столбик объёма гаснет к оси (R-12): градиент в долях своего столбика, поэтому один на все */
function appendVolumeGradient(defs, id) {
  const gradient = svgNode('linearGradient', 'chart-gradient chart-gradient--volume', { id, x1: 0, x2: 0, y1: 0, y2: 1 });
  gradient.append(svgNode('stop', 'chart-gradient__strong', { offset: 0 }), svgNode('stop', 'chart-gradient__clear', { offset: 1 }));
  defs.append(gradient);
}

const countY = (count, axis, plot) => plot.height - (count / axis.max) * plot.height * VOLUME_SHARE;

/* Подписи шкалы оценок — справа от области, у верха столбиков: по ним читается высота столбика */
function appendCountAxis(svg, axis, frame) {
  const { plot } = frame;
  const labels = svgNode('g', 'chart-axis chart-axis--count');
  for (const tick of axis.ticks) {
    labels.append(svgText('chart-axis-label chart-axis-label--count', formatCount(tick), {
      x: frame.width, y: plot.y + countY(tick, axis, plot), 'dominant-baseline': 'middle',
    }));
  }
  labels.append(svgText('chart-axis-label chart-axis-label--count', COUNT_CAPTION, {
    x: frame.width, y: plot.y + countY(axis.max, axis, plot) - 14, 'dominant-baseline': 'middle',
  }));
  svg.append(labels);
}

function appendBars(group, series, points, plot, fillId, axis) {
  /* Столбик в четверть шага между точками: столбики фона, а не главный ряд (R-30) */
  const width = Math.max(2, Math.min(7, (plot.width / Math.max(series.length, 1)) * 0.25));
  const bars = svgNode('g', 'chart-bars', filled(fillId));
  series.forEach((bucket, index) => {
    if (!bucket.count) return;
    const height = plot.height - countY(bucket.count, axis, plot);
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
const stroked = (id) => ({ stroke: `url(#${id})` });

/* Тон линии меняется плавно по высоте, а не скачком на границе (J-15, Figma 3204:2951): красный → серый в коридоре → зелёный */
export function zoneStops(top, bottom, height) {
  const half = ZONE_FADE / 2;
  const inner = Math.min(half, (bottom - top) / 2);
  const offset = (y) => (height > 0 ? Math.min(1, Math.max(0, y / height)) : 0);
  return [[top - half, 'above'], [top + inner, 'in-plan'], [bottom - inner, 'in-plan'], [bottom + half, 'below']]
    .map(([y, zone]) => ({ offset: offset(y), zone }));
}

function appendZoneGradient(defs, id, plot, top, bottom) {
  const gradient = svgNode('linearGradient', 'chart-zones', { id, gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0, y1: 0, y2: plot.height });
  for (const { offset, zone } of zoneStops(top, bottom, plot.height)) {
    gradient.append(svgNode('stop', `chart-zones__stop chart-zones__stop--${zone}`, { offset }));
  }
  defs.append(gradient);
}

/* Заливка под линией до низа области, как у графиков терминалов (R-50): нейтральная, гаснет к оси; тон зоны несут линия и заливка у коридора */
function appendDepth(group, defs, points, plot, id, highest) {
  appendGradient(defs, id, 'depth', { strong: highest, clear: plot.height });
  appendPathGroup(group, areaPaths(points, plot.height), 'chart-area chart-area--depth', filled(id));
}

function appendSeries(group, defs, points, plan, domain, ids, plot) {
  const ys = points.filter(({ y }) => y !== null).map(({ y }) => y);
  const [highest, lowest] = [Math.min(...ys), Math.max(...ys)];
  appendPathGroup(group, gapPaths(points), 'chart-line chart-line--gap');
  if (!plan) {
    appendGradient(defs, ids.fillAbove, 'depth', { strong: highest, clear: plot.height });
    appendPathGroup(group, areaPaths(points, plot.height), 'chart-area', filled(ids.fillAbove));
    appendPathGroup(group, linePaths(points), 'chart-line chart-line--default');
    return;
  }

  const top = yPosition(plan.max, domain, plot);
  const bottom = yPosition(plan.min, domain, plot);
  appendDepth(group, defs, points, plot, ids.depth, highest);
  group.append(svgNode('rect', 'chart-plan-band', { x: 0, y: top, width: plot.width, height: bottom - top }));

  appendClip(defs, ids.above, plot, { y: -PLOT_BLEED, height: top + PLOT_BLEED });
  appendClip(defs, ids.below, plot, { y: bottom, height: plot.height - bottom + PLOT_BLEED });
  appendZoneGradient(defs, ids.zones, plot, top, bottom);
  appendGradient(defs, ids.fillAbove, 'positive', { strong: Math.min(highest, top), clear: top });
  appendGradient(defs, ids.fillBelow, 'negative', { strong: Math.max(lowest, bottom), clear: bottom });

  appendPathGroup(group, areaPaths(points, top), 'chart-area', { ...clipped(ids.above), ...filled(ids.fillAbove) });
  appendPathGroup(group, areaPaths(points, bottom), 'chart-area', { ...clipped(ids.below), ...filled(ids.fillBelow) });
  const lines = linePaths(points);
  appendPathGroup(group, lines, 'chart-line chart-line--glow', stroked(ids.zones));
  appendPathGroup(group, lines, 'chart-line chart-line--zones', stroked(ids.zones));
}

/* Подсказка встаёт над точкой и не закрывает её; не помещается над — встаёт под */
function showTooltip(tooltip, bucket, point, plot) {
  tooltip.textContent = `${formatInterval(bucket)} · VOC ${formatVoc(bucket.voc)} · ${formatCount(bucket.count)} оценок`;
  tooltip.style.setProperty('--tooltip-x', `${plot.x + point.x}px`);
  tooltip.style.setProperty('--tooltip-y', `${plot.y + point.y}px`);
  tooltip.classList.remove('chart-tooltip--below');
  tooltip.hidden = false;
  const room = tooltip.getBoundingClientRect().top - tooltip.parentElement.getBoundingClientRect().top;
  tooltip.classList.toggle('chart-tooltip--below', room < 0);
}

function pointTone(value, plan) {
  if (!plan) return 'default';
  if (value > plan.max) return 'above';
  if (value < plan.min) return 'below';
  return 'in-plan';
}

/* Рамки подписи вокруг точки: над ней, под ней (у точки ниже коридора — сначала под), справа, слева */
function labelBoxes(point, tone, anchor, size) {
  const left = { start: point.x, middle: point.x - size.width / 2, end: point.x - size.width }[anchor];
  const vertical = [
    { x: left, y: point.y - LABEL_OFFSET - size.height, anchor },
    { x: left, y: point.y + LABEL_OFFSET, anchor },
  ];
  if (tone === 'below') vertical.reverse();
  return [
    ...vertical,
    { x: point.x + LABEL_OFFSET, y: point.y - size.height / 2, anchor: 'start' },
    { x: point.x - LABEL_OFFSET - size.width, y: point.y - size.height / 2, anchor: 'end' },
  ].map((box) => ({ ...box, width: size.width, height: size.height }));
}

/* Подписи измеряются один раз все вместе: замер каждой позиции по отдельности перестраивал layout на каждой точке */
function placePointLabels(group, series, points, plan, plot) {
  const values = series.map(({ voc }) => voc);
  const finite = values.filter(Number.isFinite);
  const extremes = [Math.min(...finite), Math.max(...finite)];
  const order = labelOrder(values);
  const labels = order.map((index) => {
    const tone = pointTone(values[index], plan);
    const node = svgText(`chart-point-label chart-point-label--${tone}`, formatVoc(values[index]), { 'dominant-baseline': 'middle' });
    group.append(node);
    return { index, tone, node };
  });
  const measured = labels.map(({ node }) => node.getBBox());
  const placed = labels.map(({ index, tone }, at) => {
    const { width, height, y } = measured[at];
    return { boxes: labelBoxes(points[index], tone, edgeAnchor(index, series.length), { width, height }), extreme: extremes.includes(values[index]), middle: y + height / 2 };
  });
  const marks = points.filter(({ y }) => y !== null)
    .map(({ x, y }) => ({ x: x - POINT_RADIUS, y: y - POINT_RADIUS, width: POINT_RADIUS * 2, height: POINT_RADIUS * 2 }));
  const line = curveSamples(points, LINE_SAMPLE);
  const bounds = { x: 0, y: -MARGIN.top, width: plot.width, height: plot.height + MARGIN.top };
  placeLabels(placed, { marks, line, bounds, gap: LABEL_GAP }).forEach((choice, at) => {
    const { node } = labels[at];
    if (choice < 0) {
      node.remove();
      return;
    }
    const box = placed[at].boxes[choice];
    const x = { start: box.x, middle: box.x + box.width / 2, end: box.x + box.width }[box.anchor];
    node.setAttribute('x', x);
    node.setAttribute('y', box.y + box.height / 2 - placed[at].middle);
    node.setAttribute('text-anchor', box.anchor);
  });
}

function crosshairPill(className) {
  const node = svgNode('g', className);
  const rect = svgNode('rect', 'chart-crosshair__plate', { height: PILL_HEIGHT, rx: PILL_HEIGHT / 2 });
  const label = svgText('chart-crosshair__label', '', { 'dominant-baseline': 'middle', 'text-anchor': 'middle' });
  node.append(rect, label);
  const place = (x, y, width, text) => {
    rect.setAttribute('x', x);
    rect.setAttribute('y', y);
    rect.setAttribute('width', width);
    label.setAttribute('x', x + width / 2);
    label.setAttribute('y', y + PILL_HEIGHT / 2);
    label.textContent = text;
  };
  return { node, place };
}

/* Перекрестье интервала (R-50): пунктир по вертикали и горизонтали, значение и дата — плашками на осях */
function crosshairLayer(frame, plan) {
  const { plot } = frame;
  const layer = svgNode('g', 'chart-crosshair', { visibility: 'hidden', 'aria-hidden': 'true' });
  const guide = svgNode('line', 'chart-guide', { y1: -MARGIN.top, y2: plot.height });
  const level = svgNode('line', 'chart-guide chart-guide--level', { x1: 0, x2: plot.width });
  const value = crosshairPill('chart-crosshair__pill');
  const date = crosshairPill('chart-crosshair__pill chart-crosshair__pill--date');
  layer.append(guide, level, value.node, date.node);
  return {
    layer,
    show(bucket, point) {
      guide.setAttribute('x1', point.x);
      guide.setAttribute('x2', point.x);
      level.setAttribute('y1', point.y);
      level.setAttribute('y2', point.y);
      value.node.setAttribute('class', `chart-crosshair__pill chart-crosshair__pill--${pointTone(bucket.voc, plan)}`);
      const valueWidth = MARGIN.left - PILL_GAP;
      value.place(-plot.x, pillStart(point.y, PILL_HEIGHT, -plot.y, plot.height + PILL_HEIGHT / 2), valueWidth, formatVoc(bucket.voc));
      date.place(pillStart(point.x, DATE_PILL_WIDTH, -plot.x, frame.width - plot.x), plot.height + MARGIN.bottom - PILL_HEIGHT - 1, DATE_PILL_WIDTH, formatDate(bucket.from));
      layer.setAttribute('visibility', 'visible');
    },
    hide: () => layer.setAttribute('visibility', 'hidden'),
  };
}

function appendPoints(block, marks, series, points, tooltip, plan, context, plot, crosshair) {
  const hits = svgNode('g', 'chart-point-hits', { 'aria-hidden': 'true' });
  const group = svgNode('g', 'chart-points');
  /* Мишень — столбец во всю высоту до середины шага к соседям: интервал выбирается наведением на его вертикаль, а не только на кружок */
  const columns = hitColumns(points, plot.width);
  const reveals = new Map();
  series.forEach((bucket, index) => {
    const point = points[index];
    if (point.y === null) return;
    const circle = svgNode('circle', `chart-point chart-point--${pointTone(bucket.voc, plan)}`, {
      cx: point.x,
      cy: point.y,
      r: POINT_RADIUS,
    });
    const { left, right } = columns[index];
    const hit = svgNode('rect', 'chart-point-hit', { x: left, y: -MARGIN.top, width: right - left, height: plot.height + MARGIN.top });
    circle.setAttribute('tabindex', '0');
    circle.setAttribute('role', 'button');
    circle.setAttribute('data-focus-date', bucket.from);
    const selected = context.state.focus >= bucket.from && context.state.focus <= bucket.to;
    circle.classList.toggle('is-selected', selected);
    circle.setAttribute('aria-pressed', String(selected));
    circle.setAttribute('aria-label', `${formatInterval(bucket)}: VOC ${formatVoc(bucket.voc)}, ${formatCount(bucket.count)} оценок`);
    const reveal = () => {
      for (const other of group.querySelectorAll('.is-hovered')) other.classList.remove('is-hovered');
      circle.classList.add('is-hovered');
      crosshair.show(bucket, point);
      showTooltip(tooltip, bucket, point, plot);
    };
    /* Подсказка и вертикаль общие: уход мыши возвращает их точке в фокусе (клавиатура или клик), а не гасит */
    const hide = () => {
      circle.classList.remove('is-hovered');
      const focused = reveals.get(document.activeElement);
      if (focused) {
        focused();
        return;
      }
      tooltip.hidden = true;
      crosshair.hide();
    };
    reveals.set(circle, reveal);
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
      circle.classList.remove('is-hovered');
      tooltip.hidden = true;
      crosshair.hide();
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
    plan ? legendItem('VOC', null, 'zones') : legendItem('VOC', 'neutral', 'line'),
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
  const maxCount = Math.max(0, ...model.current.map(({ count }) => count));
  const counts = showCounts && maxCount > 0 ? countAxis(maxCount) : null;
  const frame = frameFor(size, counts);
  const { plot } = frame;
  const { current, previous, hasPrevious, plan, domain } = model;
  const currentPoints = plotPoints(current, { width: plot.width, height: plot.height, ...domain });
  const previousPoints = plotPoints(previous, { width: plot.width, height: plot.height, ...domain });

  const svg = svgNode('svg', 'chart-svg', {
    width: frame.width,
    height: frame.height,
    viewBox: `0 0 ${frame.width} ${frame.height}`,
    role: 'group',
    'aria-label': `Динамика VOC за ${formatDateRange(context.period.from, context.period.to)}`,
  });
  svg.append(svgNode('title', null));
  svg.firstChild.textContent = 'Динамика VOC, план, предыдущий период и количество оценок';
  const dated = xLabelIndices(plot.width, current.length, DATE_LABEL_WIDTH);
  appendGrid(svg, domain, plot, dated.map((index) => currentPoints[index].x));
  appendXAxis(svg, current, currentPoints, frame, dated);
  if (counts) appendCountAxis(svg, counts, frame);

  const defs = svgNode('defs');
  const prefix = `dynamics-${chartSequence += 1}`;
  const ids = Object.fromEntries(['series', 'marks', 'above', 'below', 'zones', 'fillAbove', 'fillBelow', 'volume', 'depth'].map((name) => [name, `${prefix}-${name}`]));
  const bled = { y: -PLOT_BLEED, height: plot.height + PLOT_BLEED * 2 };
  appendClip(defs, ids.series, plot, bled);
  appendClip(defs, ids.marks, plot, { y: -MARGIN.top, height: plot.height + MARGIN.top + PLOT_BLEED, sideBleed: PLOT_BLEED });
  const plotGroup = svgNode('g', 'chart-plot', { transform: `translate(${plot.x} ${plot.y})` });
  const series = svgNode('g', 'chart-series', { 'clip-path': `url(#${ids.series})` });
  const marks = svgNode('g', 'chart-marks', { 'clip-path': `url(#${ids.marks})` });
  if (counts) {
    appendVolumeGradient(defs, ids.volume);
    appendBars(series, current, currentPoints, plot, ids.volume, counts);
  }
  if (hasPrevious) appendPathGroup(series, linePaths(previousPoints), 'chart-line chart-line--previous');
  appendSeries(series, defs, currentPoints, plan, domain, ids, plot);
  const labels = svgNode('g', 'chart-point-labels', { 'aria-hidden': 'true' });
  marks.append(labels);
  const crosshair = crosshairLayer(frame, plan);
  appendPoints(block, marks, current, currentPoints, tooltip, plan, context, plot, crosshair);
  plotGroup.append(series, crosshair.layer, marks);
  svg.append(defs, plotGroup);

  /* Перерисовка по размеру сцены не сбрасывает фокус с точки, а подсказка не остаётся у её старого места */
  const focused = stage.contains(document.activeElement) ? document.activeElement.getAttribute('data-focus-date') : null;
  tooltip.hidden = true;
  stage.querySelector('.chart-svg')?.remove();
  stage.prepend(svg);
  placePointLabels(labels, current, currentPoints, plan, plot);
  if (focused) svg.querySelector(`[data-focus-date="${focused}"]`)?.focus();
}

/* Размер сцены известен только в документе: график рисуется после вставки, при смене размера и после загрузки шрифта — им мерены подписи */
export function observeStage(stage, draw) {
  let drawn = '';
  const redraw = (force = false) => {
    const size = { width: Math.round(stage.clientWidth), height: Math.round(stage.clientHeight) };
    const key = `${size.width}x${size.height}`;
    if (!size.width || !size.height || (key === drawn && !force)) return;
    drawn = key;
    draw(size);
  };
  const observer = new ResizeObserver(() => (stage.isConnected ? redraw() : observer.disconnect()));
  observer.observe(stage);
  redraw();
  if (document.fonts?.status === 'loading') document.fonts.ready.then(() => stage.isConnected && redraw(true));
}

function renderChart(block, context, scale, plan) {
  const model = chartModel(context, scale, plan);
  const chart = element('div', 'chart');
  chart.append(chartLegend(block, context, model.plan, model.hasPrevious));
  const stage = element('div', 'chart-stage');
  const tooltip = element('div', 'chart-tooltip glass');
  tooltip.hidden = true;
  stage.append(tooltip);
  chart.append(stage);
  return { chart, model, draw: () => observeStage(stage, (size) => drawChart(block, context, stage, tooltip, model, size)) };
}

export function renderDynamics(block, context) {
  block.setTitle('Динамика VOC');
  const period = { ...context.period, picker: context.periodControl };
  /* Выбор периода остаётся и у пустого блока: иначе из пустого local period не выйти */
  if (context.slice.length === 0) {
    block.setHead({ period });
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
  const { chart, draw, model } = renderChart(block, context, scale, plan);
  const download = downloadAction(() => exportFileName('Динамика VOC', context), () => dynamicsSheets(context, model, scale));
  block.setHead({ period, controls: scaleTabs(block, context, scale), actions: [expandAction(block, context), download] });
  block.setContent(chart);
  draw();
}
