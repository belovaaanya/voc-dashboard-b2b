import { EMPTY } from '../block.js';
import {
  buildHeatmap,
  HIGHLIGHT_DAMAGE,
  HIGHLIGHT_NONE,
  HIGHLIGHT_PLAN,
  highlightHeatmap,
  rankAntidrivers,
} from '../antidrivers.js';
import { legendItem, legendList } from '../components/legend.js';
import { DIMENSIONS } from '../dimensions.js';
import { element } from '../dom.js';
import { formatCount, formatDate, formatDateRange, formatDelta, formatImpact, formatVoc, plural } from '../format.js';
import { anomalyWindow, earliestDate, isWorkingDay } from '../anomalies.js';
import { planForSlice } from '../plan.js';
import { roundDelta } from '../round.js';
import { segmented } from '../components/segmented.js';
import { recommendedScale } from '../timeseries.js';

const DIMENSION_KEYS = ['product', 'trigger', 'cp', 'domain'];

let selectedAntidriverDimension = 'product';
let selectedHeatmapHighlight = HIGHLIGHT_NONE;

const HIGHLIGHT_OPTIONS = [
  { value: HIGHLIGHT_NONE, label: 'Без подсветки' },
  { value: HIGHLIGHT_PLAN, label: 'План' },
  { value: HIGHLIGHT_DAMAGE, label: 'Damage' },
];

function controls(block, context, dimensions, comparison) {
  const wrap = element('span', 'antidriver-controls');
  if (context.state.focus) {
    const clear = element('button', 'antidriver-focus-clear', `Дата ${formatDate(context.state.focus)} ×`);
    clear.type = 'button';
    clear.setAttribute('aria-label', [`Сбросить выбранную дату ${formatDate(context.state.focus)}`, comparison].filter(Boolean).join('. '));
    if (comparison) clear.title = comparison;
    clear.addEventListener('click', () => context.setState({ ...context.state, focus: null }));
    wrap.append(clear);
  }
  wrap.append(
    segmented({
      label: 'Разрез антидрайверов',
      options: dimensions.map(({ key, title }) => ({ value: key, label: title })),
      selected: selectedAntidriverDimension,
      onSelect: (value) => {
        selectedAntidriverDimension = value;
        renderAntidrivers(block, context);
      },
    }),
  );
  return wrap;
}

/* Отклонение режима подсветки — строкой подсказки, а не в ячейке: в ячейке только VOC (R-18) */
function highlightCaption(highlight) {
  if (selectedHeatmapHighlight === HIGHLIGHT_PLAN) {
    if (highlight.value === null) return { line: 'Плана нет', spoken: 'плана нет' };
    const shown = formatDelta(roundDelta(highlight.value));
    const distance = formatVoc(Math.abs(highlight.value));
    if (highlight.value < 0) return { line: `Дельта к плану ${shown}`, spoken: `ниже плана на ${distance}` };
    if (highlight.value > 0) return { line: `Дельта к плану ${shown}`, spoken: `выше плана на ${distance}` };
    return { line: 'В плане', spoken: 'в плане' };
  }
  if (selectedHeatmapHighlight === HIGHLIGHT_DAMAGE && highlight.value !== null) {
    const shown = formatImpact(highlight.value);
    return { line: `Damage ${shown}`, spoken: `damage ${shown}` };
  }
  return { line: null, spoken: null };
}

function showTooltip(tooltip, view, cell, lines) {
  tooltip.replaceChildren(...lines.map((line, index) => element('span', index ? 'heatmap-tooltip__line' : 'heatmap-tooltip__title', line)));
  tooltip.hidden = false;
  const box = cell.getBoundingClientRect();
  const frame = view.getBoundingClientRect();
  /* Подсказка над центром ячейки, но не шире карты: у крайних колонок прижимается к краю */
  const half = tooltip.offsetWidth / 2;
  const center = box.left - frame.left + box.width / 2;
  tooltip.style.setProperty('--tooltip-x', `${Math.min(Math.max(center, half), frame.width - half)}px`);
  tooltip.style.setProperty('--tooltip-y', `${box.top - frame.top}px`);
}

function heatmapCell(context, row, column, cell, highlight, tooltip, view) {
  const label = context.label(selectedAntidriverDimension, row.key);
  const interval = column.from === column.to ? formatDate(column.from) : formatDateRange(column.from, column.to);
  const value = formatVoc(cell.voc);
  const tone = cell.voc === null ? 'empty' : highlight.tone;
  const node = element('span', tone ? `heatmap-cell heatmap-cell--${tone}` : 'heatmap-cell');
  if (highlight.tone) node.style.setProperty('--heat-strength', `${Math.round(highlight.strength * 100)}%`);
  node.append(element('span', 'heatmap-cell__value', value));
  const caption = cell.voc === null ? { line: null, spoken: null } : highlightCaption(highlight);

  /* Оценка с упоминанием элемента считается один раз: группа дедуплицирована по voc_ccode (D-09) */
  const ratings = `${formatCount(cell.mentions)} ${plural(cell.mentions, ['оценка', 'оценки', 'оценок'])} с упоминанием`;
  const facts = [`VOC ${value}`, ratings, caption.spoken].filter(Boolean);
  node.setAttribute('tabindex', '0');
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', `${label}, ${interval}: ${facts.join(', ')}`);
  const lines = [`${label} · ${interval}`, `VOC ${value}`, ratings, caption.line].filter(Boolean);
  const show = () => showTooltip(tooltip, view, node, lines);
  const hide = () => {
    tooltip.hidden = true;
  };
  node.addEventListener('pointerenter', show);
  node.addEventListener('focus', show);
  node.addEventListener('pointerleave', hide);
  node.addEventListener('blur', hide);
  return node;
}

function sameCorridor(plans) {
  const [first, ...rest] = plans;
  return rest.every((plan) => plan.min === first.min && plan.max === first.max) ? first : null;
}

function heatmapLegend(items, note) {
  const legend = element('div', 'heatmap-legend');
  if (items.length) legend.append(legendList(items));
  legend.append(element('p', 'heatmap-legend__note', note));
  return legend;
}

function legendFor(columnPlans) {
  if (selectedHeatmapHighlight === HIGHLIGHT_DAMAGE) {
    return heatmapLegend(
      [legendItem('Damage', 'heat-bad')],
      'на сколько VOC интервала ниже, чем если бы все оценки элемента были 5; чем больше damage, тем краснее',
    );
  }
  if (selectedHeatmapHighlight !== HIGHLIGHT_PLAN) return null;
  const plans = columnPlans.filter(Boolean);
  if (!plans.length) return heatmapLegend([], 'Для среза нет планового коридора — подсветка по плану недоступна');
  const corridor = sameCorridor(plans);
  const target = corridor ? `коридора плана ${formatVoc(corridor.min)}–${formatVoc(corridor.max)}` : 'коридора плана интервала';
  const gaps = plans.length < columnPlans.length ? '; интервалы без плана не подсвечены' : '';
  return heatmapLegend(
    [legendItem('Ниже плана', 'heat-bad'), legendItem('В плане', 'heat-neutral'), legendItem('Выше плана', 'heat-good')],
    `VOC элемента против ${target}: чем выше плана, тем зеленее; чем ниже плана, тем краснее${gaps}`,
  );
}

function heatmapView(context, heatmap, rerender) {
  const view = element('div', 'antidriver-heatmap');
  view.id = 'antidrivers-heatmap';
  const columnPlans = heatmap.columns.map(({ from, to }) =>
    planForSlice(context.reference?.plan, { channel: context.state.channel, from, to, filters: context.state.filters }),
  );
  const highlights = highlightHeatmap(heatmap, selectedHeatmapHighlight, columnPlans);

  const toolbar = element('div', 'heatmap-toolbar');
  const highlightTabs = segmented({
    label: 'Подсветка тепловой карты',
    options: HIGHLIGHT_OPTIONS,
    selected: selectedHeatmapHighlight,
    onSelect: (value) => {
      selectedHeatmapHighlight = value;
      rerender();
    },
  });
  toolbar.append(highlightTabs);
  const legend = legendFor(columnPlans);
  if (legend) toolbar.append(legend);
  view.append(toolbar);

  /* Подсказка — вне прокрутки карты: иначе у верхней строки её срезал бы край области прокрутки */
  const tooltip = element('div', 'heatmap-tooltip');
  tooltip.setAttribute('aria-hidden', 'true');
  tooltip.hidden = true;

  const scroll = element('div', 'heatmap-scroll scroll-area');
  /* Фокус на скрытой колонке прокручивает карту к ней: подсказка переезжает к ячейке, а гаснет только без фокуса */
  scroll.addEventListener('scroll', () => {
    const focused = scroll.contains(document.activeElement) ? document.activeElement : null;
    if (focused?.classList.contains('heatmap-cell')) focused.dispatchEvent(new Event('focus'));
    else tooltip.hidden = true;
  });
  const table = element('table', 'heatmap');
  const head = element('thead');
  const headRow = element('tr');
  /* Колонка подписей без заголовка, как в макете; имя колонки — для screen reader */
  const corner = element('th', 'heatmap__row-title');
  corner.append(element('span', 'visually-hidden', 'Элемент'));
  headRow.append(corner);
  for (const column of heatmap.columns) {
    headRow.append(element('th', 'heatmap__date', formatDate(column.from)));
  }
  head.append(headRow);

  const body = element('tbody');
  heatmap.rows.forEach((row, rowIndex) => {
    const tr = element('tr');
    tr.append(element('th', 'heatmap__row-title', context.label(selectedAntidriverDimension, row.key)));
    row.cells.forEach((cell, index) => {
      const td = element('td');
      td.append(heatmapCell(context, row, heatmap.columns[index], cell, highlights[rowIndex][index], tooltip, view));
      tr.append(td);
    });
    body.append(tr);
  });
  table.append(head, body);
  scroll.append(table);
  view.append(scroll, tooltip);
  return view;
}

function comparisonUnavailable(focused) {
  const state = element('div', 'antidriver-unavailable');
  state.setAttribute('role', 'status');
  state.append(
    element('p', 'state__title', focused ? 'Сравнить не с чем' : 'Нет данных предыдущего периода'),
    element(
      'p',
      'state__detail',
      focused ? 'До выбранной даты в выгрузке нет рабочих дней с оценками.' : 'Выберите период, для которого доступно сравнение.',
    ),
  );
  return state;
}

function noContribution() {
  const state = element('div', 'antidriver-unavailable');
  state.setAttribute('role', 'status');
  state.append(
    element('p', 'state__title', 'Изменений нет'),
    element('p', 'state__detail', 'Вклад элементов выбранного разреза равен нулю.'),
  );
  return state;
}

/** Выбранный день сравнивается с окном своего коридора, как строка «Инсайтов» (`D-50`). */
export function focusedContext(context) {
  const focus = context.state.focus;
  if (!focus) return context;
  const day = context.select({ from: focus, to: focus });
  const { from, to } = anomalyWindow(focus);
  const start = earliestDate(context.rows);
  const baseline = start > to ? null : context.select({ from: from < start ? start : from, to });
  return {
    ...context,
    slice: day.rows,
    previousSlice: baseline?.rows.filter((row) => isWorkingDay(row.appeal_date)) ?? [],
    period: day.period,
    previousPeriod: baseline?.period ?? null,
  };
}

export function renderAntidrivers(block, context) {
  block.setTitle('Антидрайверы');
  const period = { ...context.period, picker: context.periodControl };
  /* Выбор периода остаётся и у пустого блока: иначе из пустого local period не выйти */
  if (context.slice.length === 0) {
    block.setHead({ period });
    block.setState(EMPTY);
    return;
  }

  const viewContext = focusedContext(context);
  const dimensions = DIMENSION_KEYS.map((key) => DIMENSIONS.find((dimension) => dimension.key === key)).filter(Boolean);
  if (!dimensions.some(({ key }) => key === selectedAntidriverDimension)) {
    selectedAntidriverDimension = dimensions[0].key;
  }
  const dimension = dimensions.find(({ key }) => key === selectedAntidriverDimension);
  const project = (row) => dimension.values(row, viewContext.reference);
  const ranking = rankAntidrivers(viewContext.previousSlice, viewContext.slice, project);

  const comparison = viewContext.state.focus && viewContext.previousPeriod
    ? `Сравнение с рабочими днями ${formatDateRange(viewContext.previousPeriod.from, viewContext.previousPeriod.to)}`
    : undefined;
  /* В шапке — период блока; выбранный день и окно его сравнения — на кнопке сброса даты */
  block.setHead({ period, controls: controls(block, viewContext, dimensions, comparison) });
  if (viewContext.slice.length === 0) {
    block.setState(EMPTY);
    return;
  }
  if (ranking.delta === null) {
    block.setContent(comparisonUnavailable(Boolean(context.state.focus)));
    return;
  }
  if (ranking.items.length === 0) {
    block.setContent(noContribution());
    return;
  }

  /* Строки карты — в порядке вклада: сверху главный антидрайвер */
  const heatmap = buildHeatmap(viewContext.slice, viewContext.period, recommendedScale(viewContext.period), project, ranking.items.map(({ key }) => key));
  block.setContent(heatmapView(viewContext, heatmap, () => renderAntidrivers(block, context)));
}
