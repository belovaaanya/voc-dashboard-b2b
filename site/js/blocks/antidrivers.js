import { EMPTY, stateText } from '../block.js';
import { antidriverSheets, downloadAction, exportFileName } from '../export.js';
import {
  buildCategoryHeatmap,
  buildHeatmap,
  CATEGORY_CUT,
  HIGHLIGHT_DAMAGE,
  HIGHLIGHT_FREQUENCY,
  HIGHLIGHT_PLAN,
  HIGHLIGHT_SHARE,
  highlightFor,
  highlightHeatmap,
  highlightModes,
  isBlankCell,
  frequentElements,
  offersVersions,
  OS_IOS,
  rankCategories,
  VERSION_CUT,
  versionOs,
  versionOsChoices,
  versionProjection,
} from '../antidrivers.js';
import { legendItem, legendList } from '../components/legend.js';
import { DIMENSIONS, osName } from '../dimensions.js';
import { element, withOverflowTitle } from '../dom.js';
import { bindShortWords, formatCount, formatDate, formatDelta, formatInterval, formatImpact, formatNumber, formatShare, formatVoc, plural } from '../format.js';
import { focusChip } from '../components/focus-chip.js';
import { focusedContext } from '../focus.js';
import { planForSlice } from '../plan.js';
import { roundDelta, roundImpact, roundShare } from '../round.js';
import { segmented } from '../components/segmented.js';
import { recommendedScale, SCALE_OPTIONS } from '../timeseries.js';

/* J-31: дирекция скрыта; `ДКО` — последним. */
const DIMENSION_KEYS = ['trigger', 'product'];

let selectedAntidriverDimension = DIMENSION_KEYS[0];
/* J-38: по умолчанию — первый режим разреза: «План» у триггеров и продуктов, «Частотность» у ДКО */
let selectedHeatmapHighlight = HIGHLIGHT_PLAN;
let selectedHeatmapScale = null;
/* J-112: как разрез, живут до закрытия страницы и в URL не пишутся */
let selectedVersionOs = OS_IOS;
let selectedVersionCollapse = false;
const SCALE_CHOICES = SCALE_OPTIONS.filter(({ value }) => value !== 'quarter');

const PAGE_SIZE = 10;
const pagination = new WeakMap();

/*
  J-68: ширина колонки подписей тянется ручкой и живёт, пока открыта страница;
  между визитами — в localStorage как удобство зрителя (без него — ширина по умолчанию).
  Хранится желаемая ширина; показывается она с поправкой на текущую ширину карты
*/
const TITLE_WIDTH_KEY = 'voc.antidrivers.titleWidth';
export const TITLE_WIDTH_MIN = 160;
export const TITLE_WIDTH_MAX = 480;
const TITLE_WIDTH_STEP = 16;
let titleWidth = readTitleWidth();

function readTitleWidth() {
  try {
    const stored = Number(globalThis.localStorage?.getItem(TITLE_WIDTH_KEY));
    return Number.isFinite(stored) && stored >= TITLE_WIDTH_MIN ? Math.min(stored, TITLE_WIDTH_MAX) : null;
  } catch {
    return null;
  }
}

function storeTitleWidth(width) {
  try {
    if (width === null) globalThis.localStorage?.removeItem(TITLE_WIDTH_KEY);
    else globalThis.localStorage?.setItem(TITLE_WIDTH_KEY, String(width));
  } catch {
    /* Хранилище недоступно (приватное окно) — ширина живёт до перезагрузки */
  }
}

/** Ширина в пределах: не уже исходной, не шире половины карты и не больше максимума. */
export function clampTitleWidth(width, frameWidth) {
  const ceiling = Math.max(TITLE_WIDTH_MIN, Math.min(TITLE_WIDTH_MAX, frameWidth > 0 ? Math.floor(frameWidth / 2) : TITLE_WIDTH_MAX));
  return Math.round(Math.min(ceiling, Math.max(TITLE_WIDTH_MIN, width)));
}

/** Показанная ширина и предел ручки — по текущей ширине карты: на узком экране подписи не закрывают плитки. */
function applyTitleWidth(view, resizer, width, frameWidth) {
  const shown = width === null ? null : clampTitleWidth(width, frameWidth);
  /* Пустое значение снимает свойство: ширина возвращается к токену */
  view.style.setProperty('--heatmap-row-title-width', shown === null ? '' : `${shown}px`);
  const now = shown ?? TITLE_WIDTH_MIN;
  resizer.setAttribute('aria-valuenow', String(now));
  resizer.setAttribute('aria-valuemax', String(clampTitleWidth(Infinity, frameWidth)));
  resizer.setAttribute('aria-valuetext', `${now} пикселей`);
}

/* Ручка — separator с клавишами: стрелки меняют ширину, Home возвращает исходную, End — наибольшую; двойной клик — исходную */
function titleResizer(view, frame, onResize) {
  const resizer = element('div', 'heatmap-resizer');
  resizer.setAttribute('role', 'separator');
  resizer.setAttribute('aria-orientation', 'vertical');
  resizer.setAttribute('aria-label', 'Ширина колонки названий');
  resizer.setAttribute('aria-valuemin', String(TITLE_WIDTH_MIN));
  resizer.setAttribute('tabindex', '0');
  resizer.title = 'Потяните, чтобы увидеть названия длиннее. Двойной клик — исходная ширина';
  const frameWidth = () => frame.getBoundingClientRect?.().width ?? 0;
  const fit = () => applyTitleWidth(view, resizer, titleWidth, frameWidth());
  const set = (width) => {
    titleWidth = width === null ? null : clampTitleWidth(width, frameWidth());
    fit();
    onResize();
  };
  resizer.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = clampTitleWidth(titleWidth ?? TITLE_WIDTH_MIN, frameWidth());
    resizer.setPointerCapture?.(event.pointerId);
    resizer.dataset.dragging = '';
    const move = (moveEvent) => set(startWidth + moveEvent.clientX - startX);
    /* lostpointercapture приходит и после pointerup, и при потере захвата — например, если карта перерисовалась посреди перетаскивания */
    const stop = () => {
      delete resizer.dataset.dragging;
      resizer.removeEventListener('pointermove', move);
      resizer.removeEventListener('lostpointercapture', stop);
      if (resizer.hasPointerCapture?.(event.pointerId)) resizer.releasePointerCapture(event.pointerId);
      storeTitleWidth(titleWidth);
    };
    resizer.addEventListener('pointermove', move);
    resizer.addEventListener('lostpointercapture', stop);
  });
  resizer.addEventListener('dblclick', () => {
    set(null);
    storeTitleWidth(null);
  });
  resizer.addEventListener('keydown', (event) => {
    const current = clampTitleWidth(titleWidth ?? TITLE_WIDTH_MIN, frameWidth());
    const next = { ArrowRight: current + TITLE_WIDTH_STEP, ArrowLeft: current - TITLE_WIDTH_STEP, Home: null, End: TITLE_WIDTH_MAX }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    set(next);
    storeTitleWidth(titleWidth);
  });
  resizer.fit = fit;
  fit();
  return resizer;
}

/* J-68: «справа есть ещё колонки» — правый край плиток затухает; у конца прокрутки обрыва нет */
export function markOverflow(scroll) {
  const more = scroll.scrollLeft + scroll.clientWidth < scroll.scrollWidth - 1;
  if (more) scroll.dataset.moreEnd = '';
  else delete scroll.dataset.moreEnd;
}

/* Подсветка не сбрасывает раскрытие; новый срез или разрез начинается с десяти строк (J-11). */
function pageFor(block, context, variant) {
  const filters = Object.entries(context.state.filters ?? {}).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, values]) => [key, [...values].sort()]);
  const key = JSON.stringify([context.state.channel, context.period.from, context.period.to,
    context.state.focus, selectedAntidriverDimension, filters, variant]);
  const previous = pagination.get(block);
  if (previous?.key === key && previous.rows === context.rows && previous.reference === context.reference) return previous;
  const page = { key, rows: context.rows, reference: context.reference, limit: PAGE_SIZE };
  pagination.set(block, page);
  return page;
}

const HIGHLIGHT_LABELS = {
  [HIGHLIGHT_FREQUENCY]: 'Частотность',
  [HIGHLIGHT_PLAN]: 'План',
  [HIGHLIGHT_SHARE]: 'Доля',
  [HIGHLIGHT_DAMAGE]: 'Урон',
};

const isCategoryCut = () => selectedAntidriverDimension === CATEGORY_CUT.key;
const isVersionCut = () => selectedAntidriverDimension === VERSION_CUT.key;

const COLLAPSE_LABELS = { full: 'Все версии', collapsed: 'Без последней цифры' };
const collapseValue = () => (selectedVersionCollapse ? 'collapsed' : 'full');

/* Переключатели разреза версий: ОС всегда одна, фильтр шапки оставляет только свои значения */
function versionControls(choices, os, rerender) {
  return [
    segmented({
      label: 'Операционная система версий',
      options: choices.map((value) => ({ value, label: osName(value) })),
      selected: os,
      onSelect: (value) => {
        selectedVersionOs = value;
        rerender();
      },
    }),
    segmented({
      label: 'Схлопывание версий',
      options: [
        { value: 'full', label: COLLAPSE_LABELS.full },
        { value: 'collapsed', label: COLLAPSE_LABELS.collapsed, title: '12.3.0 и 12.3.1 — одной строкой 12.3' },
      ],
      selected: collapseValue(),
      onSelect: (value) => {
        selectedVersionCollapse = value === 'collapsed';
        rerender();
      },
    }),
  ];
}

/* J-117: гранулярность — справа в шапке, как у динамики; разрез — в строке под шапкой рядом с режимом подсветки */
function scaleTabs(context, rerender) {
  return segmented({
    label: 'Гранулярность антидрайверов',
    options: SCALE_CHOICES,
    selected: selectedHeatmapScale ?? (recommendedScale(context.period) === 'quarter' ? 'month' : recommendedScale(context.period)),
    onSelect: value => {
      selectedHeatmapScale = value;
      rerender();
    },
  });
}

function controls(block, context, viewContext) {
  const wrap = element('span', 'antidriver-controls');
  if (context.state.focus) wrap.append(focusChip(context));
  wrap.append(scaleTabs(viewContext, () => renderAntidrivers(block, context)));
  return wrap;
}

let cutTabs = () => null;

/* Разрез остаётся и у пустого результата: иначе из пустого разреза не вернуться */
function withCut(node) {
  const wrap = element('div', 'antidriver-empty');
  const toolbar = element('div', 'heatmap-toolbar');
  const tabs = cutTabs();
  if (tabs) toolbar.append(tabs);
  wrap.append(toolbar, node);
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
    return { line: `Урон ${shown}`, spoken: `урон ${shown}` };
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

const counted = (count, forms) => `${formatCount(count)} ${plural(count, forms)}`;

function elementCellFacts(cell, highlight) {
  const value = formatVoc(cell.voc);
  const caption = cell.voc === null ? { line: null, spoken: null } : highlightCaption(highlight);
  /* Оценка с упоминанием элемента считается один раз: группа дедуплицирована по voc_ccode (D-09) */
  const ratings = `${counted(cell.mentions, ['оценка', 'оценки', 'оценок'])} с упоминанием`;
  return { value, lines: [`VOC ${value}`, ratings, caption.line], spoken: [`VOC ${value}`, ratings, caption.spoken] };
}

/* У `ДКО` VOC категории не выводится: в ячейке — число жалоб, доля или урон по режиму (J-06) */
function categoryCellFacts(cell) {
  if (cell.share === null) return { value: formatCount(null), lines: ['Нет жалоб с категорией'], spoken: ['нет жалоб с категорией'] };
  const complaints = counted(cell.complaints, ['жалоба', 'жалобы', 'жалоб']);
  const share = formatShare(roundShare(cell.share * 100));
  const damage = formatNumber(roundImpact(cell.damage), 3);
  const reference = `VOC среза ${formatVoc(cell.sliceVoc)}`;
  const shown = { [HIGHLIGHT_SHARE]: share, [HIGHLIGHT_DAMAGE]: damage }[selectedHeatmapHighlight] ?? formatCount(cell.complaints);
  return {
    value: shown,
    lines: [complaints, `Доля ${share}`, `Урон ${damage}`, reference],
    spoken: [complaints, `доля ${share}`, `урон ${damage}`, reference],
  };
}

function heatmapCell(context, heatmap, row, column, cell, highlight, tooltip, view) {
  const label = context.label(selectedAntidriverDimension, row.key);
  const interval = formatInterval(column);
  const facts = heatmap.byCategory ? categoryCellFacts(cell) : elementCellFacts(cell, highlight);
  const tone = isBlankCell(heatmap, cell) ? 'empty' : highlight.tone;
  const node = element('span', tone ? `heatmap-cell tone-pill heatmap-cell--${tone}` : 'heatmap-cell tone-pill');
  if (highlight.muted) node.classList.add('heatmap-cell--muted');
  if (highlight.tone) node.style.setProperty('--heat-strength', `${Math.round(highlight.strength * 100)}%`);
  node.append(element('span', 'heatmap-cell__value', facts.value));
  node.setAttribute('tabindex', '0');
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', `${label}, ${interval}: ${facts.spoken.filter(Boolean).join(', ')}`);
  const lines = [`${label} · ${interval}`, ...facts.lines].filter(Boolean);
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
  legend.append(element('p', 'heatmap-legend__note', bindShortWords(note)));
  return legend;
}

function categoryLegend() {
  if (selectedHeatmapHighlight === HIGHLIGHT_SHARE) {
    return heatmapLegend(
      [legendItem('Доля', 'heat-bad')],
      'доля жалоб категории среди жалоб с любой категорией за интервал; чем больше доля, тем краснее',
    );
  }
  if (selectedHeatmapHighlight === HIGHLIGHT_DAMAGE) {
    return heatmapLegend(
      [legendItem('Урон', 'heat-bad')],
      '(5 − VOC среза) × доля категории в сумме (5 − оценка) всех жалоб за интервал; чем больше урон, тем краснее, ноль не подсвечен',
    );
  }
  return heatmapLegend(
    [legendItem('Частотность', 'heat-bad')],
    'число жалоб категории за интервал: уникальные оценки с этой категорией негатива; чем больше жалоб, тем краснее, ноль не подсвечен',
  );
}

function legendFor(columnPlans) {
  if (isCategoryCut()) return categoryLegend();
  if (selectedHeatmapHighlight === HIGHLIGHT_DAMAGE) {
    return heatmapLegend(
      [legendItem('Урон', 'heat-bad')],
      'на сколько VOC интервала ниже, чем если бы все оценки элемента были 5; чем больше урон, тем краснее',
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

function heatmapView(context, heatmap, rerender, calibration, lead) {
  const view = element('div', 'antidriver-heatmap');
  view.id = 'antidrivers-heatmap';
  const columnPlans = heatmap.columns.map(({ from, to }) =>
    planForSlice(context.reference?.plan, { channel: context.state.channel, from, to, filters: context.state.filters }),
  );
  const highlights = highlightHeatmap(heatmap, selectedHeatmapHighlight, columnPlans, calibration);

  const toolbar = element('div', 'heatmap-toolbar');
  const highlightTabs = segmented({
    label: 'Подсветка тепловой карты',
    options: highlightModes(selectedAntidriverDimension).map((value) => ({ value, label: HIGHLIGHT_LABELS[value] })),
    selected: selectedHeatmapHighlight,
    onSelect: (value) => {
      selectedHeatmapHighlight = value;
      rerender();
    },
  });
  /* J-117 + J-112: разрез, у разреза «Версии» — ОС и схлопывание, затем режим подсветки; гранулярность — в шапке блока */
  toolbar.append(...[cutTabs(), ...lead, highlightTabs].filter(Boolean));
  const legend = legendFor(columnPlans);
  if (legend) toolbar.append(legend);
  view.append(toolbar);

  /* Подсказка — вне прокрутки карты: иначе у верхней строки её срезал бы край области прокрутки */
  const tooltip = element('div', 'heatmap-tooltip glass');
  tooltip.setAttribute('aria-hidden', 'true');
  tooltip.hidden = true;

  const scroll = element('div', 'heatmap-scroll scroll-area');
  /* Фокус на скрытой колонке прокручивает карту к ней: подсказка переезжает к ячейке, а гаснет только без фокуса */
  scroll.addEventListener('scroll', () => {
    markOverflow(scroll);
    const focused = scroll.contains(document.activeElement) ? document.activeElement : null;
    if (focused?.classList.contains('heatmap-cell')) focused.dispatchEvent(new Event('focus'));
    else tooltip.hidden = true;
  });
  const table = element('table', 'heatmap');
  const head = element('thead');
  const headRow = element('tr');
  /* Колонка подписей без заголовка, как в макете; имя колонки — для screen reader */
  const corner = element('th', 'heatmap__row-title');
  corner.append(element('span', 'visually-hidden', isVersionCut() ? 'Версия' : 'Элемент'));
  headRow.append(corner);
  for (const column of heatmap.columns) {
    headRow.append(element('th', 'heatmap__date', formatDate(column.from)));
  }
  head.append(headRow);

  const body = element('tbody');
  heatmap.rows.forEach((row, rowIndex) => {
    const tr = element('tr');
    /* Подпись в одну строку с многоточием, полная — в подсказке; имя строки не меняется (R-47) */
    const title = element('th', 'heatmap__row-title');
    title.append(withOverflowTitle(element('span', 'heatmap__row-label', context.label(selectedAntidriverDimension, row.key))));
    tr.append(title);
    row.cells.forEach((cell, index) => {
      const td = element('td');
      td.append(heatmapCell(context, heatmap, row, heatmap.columns[index], cell, highlights[rowIndex][index], tooltip, view));
      tr.append(td);
    });
    body.append(tr);
  });
  table.append(head, body);
  scroll.append(table);
  const frame = element('div', 'heatmap-frame');
  const resizer = titleResizer(view, frame, () => markOverflow(scroll));
  frame.append(scroll, resizer);
  view.append(frame, tooltip);
  /*
    Ширину прокрутки и рамки знает только отрисованная карта: подгонка — после кадра и при смене
    размера. Наблюдатель отключается, когда перерисовка унесла карту со страницы
  */
  const refit = () => {
    resizer.fit();
    markOverflow(scroll);
  };
  globalThis.requestAnimationFrame?.(refit);
  if (globalThis.ResizeObserver) {
    const observer = new ResizeObserver(() => (scroll.isConnected ? refit() : observer.disconnect()));
    observer.observe(scroll);
  }
  return view;
}

function noCategories() {
  const state = element('div', 'antidriver-unavailable');
  state.setAttribute('role', 'status');
  state.append(
    stateText('title', 'Нет категорий негатива'),
    stateText('detail', 'У оценок периода не указана категория основного негатива.'),
  );
  return state;
}

function noVersionOs() {
  const state = element('div', 'antidriver-unavailable');
  state.setAttribute('role', 'status');
  state.append(
    stateText('title', 'Нет оценок iOS и Android'),
    stateText('detail', 'Версии показываются только для iOS и Android, а в срезе таких оценок нет.'),
  );
  return state;
}

function noElements() {
  const state = element('div', 'antidriver-unavailable');
  state.setAttribute('role', 'status');
  state.append(
    stateText('title', 'Нет элементов для анализа'),
    stateText('detail', 'В выбранном разрезе нет учитываемых элементов.'),
  );
  return state;
}

function paginatedView(block, context, heatmap, total, page, rerender, lead = []) {
  const visible = { ...heatmap, rows: heatmap.rows.slice(0, page.limit) };
  const view = heatmapView(context, visible, rerender, heatmap, lead);
  const footer = element('div', 'heatmap-pagination');
  const status = element('p', 'heatmap-pagination__status', `По частотности · Показано ${formatCount(visible.rows.length)} из ${formatCount(total)}`);
  status.setAttribute('role', 'status');
  status.setAttribute('tabindex', '-1');
  footer.append(status);
  const buttons = element('div', 'heatmap-pagination__actions');
  if (page.limit < total) {
    const more = element('button', 'heatmap-more', 'Показать ещё');
    more.type = 'button';
    more.setAttribute('aria-controls', 'antidrivers-heatmap');
    more.addEventListener('click', (event) => {
      const scrollLeft = view.querySelector('.heatmap-scroll').scrollLeft;
      page.limit += PAGE_SIZE;
      rerender();
      const host = block.element;
      const scroll = host?.querySelector('.heatmap-scroll');
      if (scroll) scroll.scrollLeft = scrollLeft;
      /* Клавиатура должна видеть новый фокус; указатель сохраняет позицию чтения добавленных строк. */
      (host?.querySelector('.heatmap-more') ?? host?.querySelector('.heatmap-pagination__status'))?.focus({ preventScroll: event.detail !== 0 });
    });
    buttons.append(more);
  }
  if (page.limit > PAGE_SIZE) {
    const hide = element('button', 'heatmap-collapse', 'Скрыть');
    hide.type = 'button';
    hide.setAttribute('aria-controls', 'antidrivers-heatmap');
    hide.setAttribute('aria-label', 'Скрыть дополнительные строки антидрайверов');
    hide.addEventListener('click', () => {
      const scrollLeft = view.querySelector('.heatmap-scroll').scrollLeft;
      page.limit = PAGE_SIZE;
      rerender();
      const scroll = block.element.querySelector('.heatmap-scroll');
      if (scroll) scroll.scrollLeft = scrollLeft;
      block.element.querySelector('.heatmap-more')?.focus();
    });
    buttons.append(hide);
  }
  if (buttons.children.length) footer.append(buttons);
  view.append(footer);
  return view;
}

const focusParameters = (context) => (context.state.focus ? [['Выбранная дата', formatDate(context.state.focus)]] : []);

export function renderAntidrivers(block, context) {
  block.setTitle('Антидрайверы');
  /* J-40: период общий с графиком и календарём — выбирается в шапке группы */
  const period = context.periodControl?.shared ? null : { ...context.period, picker: context.periodControl };
  const viewContext = focusedContext(context);
  const dimensions = [
    ...DIMENSION_KEYS.map((key) => DIMENSIONS.find((dimension) => dimension.key === key)).filter(Boolean),
    CATEGORY_CUT,
  ];
  if (offersVersions(context.rows, context.state.channel)) dimensions.push(VERSION_CUT);
  if (!dimensions.some(({ key }) => key === selectedAntidriverDimension)) {
    selectedAntidriverDimension = dimensions[0].key;
  }
  selectedHeatmapHighlight = highlightFor(selectedAntidriverDimension, selectedHeatmapHighlight);
  const dimension = dimensions.find(({ key }) => key === selectedAntidriverDimension);

  cutTabs = () => segmented({
    label: 'Разрез антидрайверов',
    options: dimensions.map(({ key, title, fullTitle }) => ({ value: key, label: title, title: fullTitle })),
    selected: selectedAntidriverDimension,
    onSelect: (value) => {
      selectedAntidriverDimension = value;
      renderAntidrivers(block, context);
    },
  });
  const osChoices = isVersionCut() ? versionOsChoices(viewContext.slice) : [];
  /* Выбор не перезаписывается: снятый фильтр шапки возвращает прежнюю ОС */
  const os = osChoices.includes(selectedVersionOs) ? selectedVersionOs : osChoices[0] ?? null;
  const page = pageFor(block, context, isVersionCut() ? [os, selectedVersionCollapse] : null);
  const scale = selectedHeatmapScale ?? (recommendedScale(viewContext.period) === 'quarter' ? 'month' : recommendedScale(viewContext.period));
  const isVersion = isVersionCut();
  const versionParameters = isVersion && os
    ? [['ОС версий', osName(os)], ['Версии', COLLAPSE_LABELS[collapseValue()]]]
    : [];
  /* В шапке — период блока; выбранный день и окно его сравнения — на кнопке сброса даты */
  const head = (heatmap = null) => block.setHead({
    ...(period ? { period } : {}),
    controls: controls(block, context, viewContext),
    actions: heatmap ? downloadAction(
      () => exportFileName('Антидрайверы', viewContext),
      () => antidriverSheets(viewContext, heatmap, {
        cut: dimension.title,
        cutKey: dimension.key,
        scale,
        ...(isVersion ? { rowTitle: 'Версия' } : {}),
        extra: [...versionParameters, ...focusParameters(context)],
      }),
    ) : null,
  });
  if (viewContext.slice.length === 0) {
    head();
    block.setState(EMPTY);
    return;
  }
  const rerender = () => renderAntidrivers(block, context);
  if (isCategoryCut()) {
    const categories = rankCategories(viewContext.slice, Infinity, viewContext.reference);
    if (categories.length === 0) {
      head();
      block.setContent(withCut(noCategories()));
      return;
    }
    const heatmap = buildCategoryHeatmap(viewContext.slice, viewContext.period, scale, categories.map(({ key }) => key), viewContext.reference);
    head(heatmap);
    block.setContent(paginatedView(block, viewContext, heatmap, categories.length, page, rerender));
    return;
  }

  if (isVersion && !os) {
    head();
    block.setContent(noVersionOs());
    return;
  }
  /* J-112: у версий и частотность, и знаменатель урона — внутри выбранной ОС */
  const slice = isVersion ? viewContext.slice.filter((row) => versionOs(row) === os) : viewContext.slice;
  const project = isVersion ? versionProjection(selectedVersionCollapse) : (row) => dimension.values(row, viewContext.reference);
  const ranked = frequentElements(slice, project, viewContext.label, dimension.key);
  if (ranked.length === 0) {
    head();
    block.setContent(withCut(noElements()));
    return;
  }

  /* J-11: наиболее частотные элементы текущего периода, сначала десять. */
  const heatmap = buildHeatmap(slice, viewContext.period, scale, project, ranked.map(({ key }) => key));
  head(heatmap);
  block.setContent(paginatedView(block, viewContext, heatmap, ranked.length, page, rerender, isVersion ? versionControls(osChoices, os, rerender) : []));
}
