import { EMPTY } from '../block.js';
import {
  buildHeatmap,
  HIGHLIGHT_DAMAGE,
  HIGHLIGHT_NONE,
  HIGHLIGHT_PLAN,
  highlightHeatmap,
  rankAntidrivers,
} from '../antidrivers.js';
import { chartDomain } from '../chart-geometry.js';
import { signTone } from '../components/delta.js';
import { legendItem, legendList } from '../components/legend.js';
import { sparkline } from '../components/sparkline.js';
import { DIMENSIONS } from '../dimensions.js';
import { element } from '../dom.js';
import { icon } from '../icons.js';
import { formatCount, formatDate, formatDateRange, formatDelta, formatImpact, formatVoc, plural } from '../format.js';
import { anomalyWindow, earliestDate, isWorkingDay } from '../anomalies.js';
import { planForSlice } from '../plan.js';
import { roundDelta, roundImpact } from '../round.js';
import { segmented } from '../components/segmented.js';
import { recommendedScale, sparklineScale } from '../timeseries.js';

const DIMENSION_KEYS = ['product', 'trigger', 'cp', 'domain'];

let selectedAntidriverDimension = 'product';
let selectedAntidriverView = 'ranking';
let focusedAntidriver = null;
let focusHeatmapOnRender = false;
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
      label: 'Вид антидрайверов',
      options: [
        { value: 'ranking', label: 'Топ проблем' },
        { value: 'heatmap', label: 'Тепловая карта' },
      ],
      selected: selectedAntidriverView,
      onSelect: (value) => {
        selectedAntidriverView = value;
        renderAntidrivers(block, context);
      },
    }),
    segmented({
      label: 'Разрез антидрайверов',
      options: dimensions.map(({ key, title }) => ({ value: key, label: title })),
      selected: selectedAntidriverDimension,
      onSelect: (value) => {
        selectedAntidriverDimension = value;
        focusedAntidriver = null;
        renderAntidrivers(block, context);
      },
    }),
  );
  return wrap;
}

/* Шкала VOC с минимальным размахом графика: шум в сотые не рисуется обрывом */
function trendLine(cells, tone) {
  const values = cells.map(({ voc }) => voc);
  return sparkline(values, { tone, domain: chartDomain(values.map((voc) => ({ voc }))) });
}

function levelChange(previous, current) {
  const detail = element('span', 'antidriver-row__detail', `VOC ${formatVoc(previous)}`);
  detail.append(element('span', 'visually-hidden', ' до'), icon('trend-flat', 'icon-inline antidriver-row__step'), formatVoc(current));
  return detail;
}

function rankingRow(block, context, item, index, trend) {
  const label = context.label(selectedAntidriverDimension, item.key);
  const tone = signTone(item.impact);
  const row = element('button', `antidriver-row antidriver-row--${tone}`);
  row.type = 'button';
  row.setAttribute('aria-controls', 'antidrivers-heatmap');
  row.setAttribute('aria-expanded', 'false');
  row.setAttribute(
    'aria-label',
    `${index + 1}. ${label}. Вклад ${formatImpact(roundImpact(item.impact))} VOC, ${tone === 'negative' ? 'тянет VOC вниз' : 'поддерживает VOC'}. Открыть тепловую карту`,
  );
  row.append(element('span', 'antidriver-row__rank', String(index + 1)));

  const copy = element('span', 'antidriver-row__copy');
  copy.append(
    element('span', 'antidriver-row__title', label),
    levelChange(item.previousLevel, item.currentLevel),
  );
  row.append(copy, trendLine(trend.cells, tone));

  const impact = element('span', 'antidriver-row__impact', formatImpact(roundImpact(item.impact)));
  impact.append(element('span', 'visually-hidden', tone === 'negative' ? ', тянет VOC вниз' : ', поддерживает VOC'));
  row.append(impact);
  row.addEventListener('click', () => {
    row.setAttribute('aria-expanded', 'true');
    focusedAntidriver = item.key;
    focusHeatmapOnRender = true;
    selectedAntidriverView = 'heatmap';
    renderAntidrivers(block, context);
  });
  return row;
}

function rankingView(block, context, ranking, trends) {
  const view = element('div', 'antidriver-ranking');
  /* Ответ «кто главный» — основным текстом с выделенным названием, как в главном выводе (requirements 3.3) */
  const summary = element('p', 'antidriver-summary');
  if (ranking.hasAntidrivers) {
    summary.append(
      element('span', 'antidriver-summary__name tone--negative', context.label(selectedAntidriverDimension, ranking.items[0].key)),
      ' — главный антидрайвер текущего периода',
    );
  } else {
    summary.textContent = 'Отрицательного вклада нет — ниже элементы с минимальным положительным вкладом';
  }
  view.append(summary);

  const list = element('div', 'antidriver-list');
  ranking.items.forEach((item, index) => {
    const trend = trends.rows.find(({ key }) => key === item.key);
    list.append(rankingRow(block, context, item, index, trend));
  });
  view.append(list);
  return view;
}

function highlightCaption(highlight) {
  if (selectedHeatmapHighlight === HIGHLIGHT_PLAN) {
    if (highlight.value === null) return { detail: null, spoken: 'плана нет' };
    const shown = formatDelta(roundDelta(highlight.value));
    const distance = formatVoc(Math.abs(highlight.value));
    if (highlight.value < 0) return { detail: shown, spoken: `ниже плана на ${distance}` };
    if (highlight.value > 0) return { detail: shown, spoken: `выше плана на ${distance}` };
    return { detail: null, spoken: 'в плане' };
  }
  if (selectedHeatmapHighlight === HIGHLIGHT_DAMAGE && highlight.value !== null) {
    const shown = formatImpact(highlight.value);
    return { detail: highlight.value < 0 ? shown : null, spoken: `damage ${shown}` };
  }
  return { detail: null, spoken: null };
}

function heatmapCell(context, row, column, cell, highlight) {
  const label = context.label(selectedAntidriverDimension, row.key);
  const interval = column.from === column.to ? formatDate(column.from) : formatDateRange(column.from, column.to);
  const value = formatVoc(cell.voc);
  const tone = cell.voc === null ? 'empty' : highlight.tone;
  const node = element('span', tone ? `heatmap-cell heatmap-cell--${tone}` : 'heatmap-cell');
  if (highlight.tone) node.style.setProperty('--heat-strength', `${Math.round(highlight.strength * 100)}%`);
  node.append(element('span', 'heatmap-cell__value', value));
  const caption = cell.voc === null ? { detail: null, spoken: null } : highlightCaption(highlight);
  /* В режиме подсветки строка отклонения есть у каждой ячейки, хотя бы пустая: pill одного режима — одной высоты */
  if (selectedHeatmapHighlight !== HIGHLIGHT_NONE) node.append(element('span', 'heatmap-cell__detail', caption.detail ?? '\u00a0'));

  const facts = [`VOC ${value}`, `${formatCount(cell.mentions)} ${plural(cell.mentions, ['упоминание', 'упоминания', 'упоминаний'])}`, caption.spoken].filter(Boolean);
  node.setAttribute('tabindex', '0');
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', `${label}, ${interval}: ${facts.join(', ')}`);
  node.title = `${interval} · ${facts.join(' · ')}`;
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
    [legendItem('Ниже плана', 'heat-bad'), legendItem('В плане', 'heat-mid'), legendItem('Выше плана', 'heat-good')],
    `VOC элемента против ${target}; чем дальше от коридора, тем ярче${gaps}`,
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

  const scroll = element('div', 'heatmap-scroll scroll-area');
  const table = element('table', 'heatmap');
  const head = element('thead');
  const headRow = element('tr');
  headRow.append(element('th', 'heatmap__row-title', 'Элемент'));
  for (const column of heatmap.columns) {
    headRow.append(element('th', 'heatmap__date', formatDate(column.from)));
  }
  head.append(headRow);

  const body = element('tbody');
  heatmap.rows.forEach((row, rowIndex) => {
    const isFocused = row.key === focusedAntidriver;
    const tr = element('tr', isFocused ? 'is-focused' : null);
    tr.setAttribute('aria-selected', String(isFocused));
    const title = element('th', 'heatmap__row-title', context.label(selectedAntidriverDimension, row.key));
    if (isFocused) title.append(element('span', 'visually-hidden', ', выбранный элемент'));
    tr.append(title);
    row.cells.forEach((cell, index) => {
      const td = element('td');
      td.append(heatmapCell(context, row, heatmap.columns[index], cell, highlights[rowIndex][index]));
      tr.append(td);
    });
    body.append(tr);
  });
  table.append(head, body);
  scroll.append(table);
  view.append(scroll);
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

  const byScale = (scale) => buildHeatmap(viewContext.slice, viewContext.period, scale, project, ranking.items.map(({ key }) => key));
  const content = selectedAntidriverView === 'heatmap'
    ? heatmapView(viewContext, byScale(recommendedScale(viewContext.period)), () => renderAntidrivers(block, context))
    : rankingView(block, viewContext, ranking, byScale(sparklineScale(viewContext.period)));
  block.setContent(content);
  if (focusHeatmapOnRender && selectedAntidriverView === 'heatmap') {
    block.element.querySelector('.heatmap tr.is-focused .heatmap-cell')?.focus();
  }
  focusHeatmapOnRender = false;
}
