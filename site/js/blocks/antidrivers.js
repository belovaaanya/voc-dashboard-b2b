import { EMPTY } from '../shell/block.js';
import { antidriverSheets, exportFileName } from '../core/export.js';
import { downloadAction } from '../ui/download.js';
import {
  buildCategoryHeatmap,
  buildHeatmap,
  CATEGORY_CUT,
  HIGHLIGHT_DAMAGE,
  HIGHLIGHT_FREQUENCY,
  HIGHLIGHT_INFLUENCE,
  HIGHLIGHT_PLAN,
  HIGHLIGHT_SHARE,
  defaultHighlight,
  highlightFor,
  highlightHeatmap,
  highlightModes,
  isBlankCell,
  fewRatingsRow,
  frequentElements,
  mergeVersionHeatmaps,
  periodDamages,
  quarterPlan,
  offersVersions,
  rankCategories,
  splitVersionKey,
  versionRowKey,
  VERSION_CUT,
  versionOsChoices,
} from '../core/antidrivers.js';
import { normalizeDriver } from '../state/driver-pick.js';
import { legendItem, legendList } from '../components/legend.js';
import { hoverTooltip } from '../components/hover-tooltip.js';
import { chartTooltip, showChartTooltip } from '../components/chart-tooltip.js';
import { icon } from '../ui/icons.js';
import { DIMENSIONS, OS_ANDROID, OS_IOS, osName } from '../core/dimensions.js';
import { element, withOverflowTitle } from '../ui/dom.js';
import { bindShortWords, formatBucket, formatCount, formatDate, formatDelta, formatInterval, formatImpact, formatNumber, formatShare, formatVoc, plural } from '../core/format.js';
import { focusChip } from '../components/focus-chip.js';
import { MINIMUM_RATINGS } from '../core/sufficiency.js';
import { focusedContext } from '../state/focus.js';
import { ROLE_FOCUS_PAGE, withFilter } from '../state/url-state.js';
import { planFor } from '../core/plan.js';
import { roundDelta, roundImpact, roundShare } from '../core/round.js';
import { platformTabs } from '../components/platform-tabs.js';
import { segmented } from '../components/segmented.js';
import { pagingButtons } from '../components/paging.js';
import { hScroll, rememberScroll } from '../components/h-scroll.js';
import { emptyValue } from '../components/empty-value.js';
import { heatCell } from '../components/heat-cell.js';
import { statusPanel } from '../components/status-panel.js';
import { groupStep } from '../state/group-step.js';
import { dayCount } from '../core/dates.js';

/* J-31: дирекция скрыта. `ДКО` — не измерение шапки: добавляется отдельно, после продуктов */
const DIMENSION_KEYS = ['trigger', 'product'];

let selectedAntidriverDimension = DIMENSION_KEYS[0];
let selectedHeatmapHighlight = HIGHLIGHT_PLAN;
/* У `ДКО` нет VOC и плана: режим — само значение ячейки, поэтому он свой и есть и на главной */
let selectedCategoryHighlight = defaultHighlight(CATEGORY_CUT.key);
/*
  Режим цвета карты: «Урон» и «Влияние» — только в разделе «Для аналитика»; на главной карта всегда по «Плану»,
  а выбор аналитика остаётся в памяти до возврата в раздел
*/
const highlightOf = (context) => {
  if (isCategoryCut()) return selectedCategoryHighlight;
  return context.analyst ? selectedHeatmapHighlight : HIGHLIGHT_PLAN;
};
/* ОС разреза «Версии»: по умолчанию обе платформы одним списком; выбор живёт, пока открыта страница */
const VERSION_OS_BOTH = 'both';
let selectedVersionOs = VERSION_OS_BOTH;
/* Порядок строк главной — память страницы, как режим цвета; по умолчанию частотность (J-11) */
const ORDER_FREQUENCY = 'frequency';
const ORDER_DAMAGE = 'damage';
const ORDER_OPTIONS = [{ value: ORDER_FREQUENCY, label: 'По частотности' }, { value: ORDER_DAMAGE, label: 'По урону' }];
let selectedRowOrder = ORDER_FREQUENCY;
const VERSION_OS_OPTIONS = [
  { value: VERSION_OS_BOTH, label: 'Обе', title: 'Версии Android и iOS одним списком' },
  { value: OS_ANDROID, label: 'Android' },
  { value: OS_IOS, label: 'iOS' },
];
/* Короткая метка платформы у номера версии, когда в списке обе ОС */
const OS_TAGS = { iOS: 'iOS', Android: 'And' };

const PAGE_SIZE = 10;
const pagination = new WeakMap();

/*
  J-68: ширина колонки подписей тянется ручкой и живёт, пока открыта страница;
  между визитами — в localStorage как удобство зрителя (без него — ширина по умолчанию).
  Хранится желаемая ширина; показывается она с поправкой на текущую ширину карты
*/
const TITLE_WIDTH_KEY = 'voc.antidrivers.titleWidth';
export const TITLE_WIDTH_MIN = 200;
export const TITLE_WIDTH_MAX = 480;
const TITLE_WIDTH_STEP = 16;
const TITLE_WIDTH_SLACK = 2;
const TITLE_DRAG_THRESHOLD = 3;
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

/**
  Ширина по умолчанию — под самое длинное название (J-193): к показанной ширине
  добавляется наибольший срез подписи. Не уже исходной; предел — тот же, что у ручки
*/
export function contentTitleWidth(labels, shown) {
  let overflow = 0;
  for (const label of labels) overflow = Math.max(overflow, Math.ceil(label.scrollWidth - label.clientWidth) || 0);
  /* scrollWidth округлён до целых: без запаса текст шире на долю пикселя и снова уходит в многоточие */
  return Math.max(TITLE_WIDTH_MIN, overflow ? shown + overflow + TITLE_WIDTH_SLACK : shown);
}

/**
  Обрезка посередине: видны начало и конец, между ними «…». `visible` — сколько знаков влезает вместе с «…»
*/
export function middleCut(text, visible) {
  if (visible >= text.length) return text;
  const kept = Math.max(2, visible - 1);
  const head = Math.ceil(kept / 2);
  return `${text.slice(0, head)}…${text.slice(text.length - (kept - head))}`;
}

/**
  Названия, у которых видимое начало совпало: в многоточии справа их не различить. `labels` — [{ text, visible }],
  результат — та же длина: строка с обрезкой посередине или null, если хватает обычного многоточия справа
*/
export function sameStartCuts(labels) {
  const starts = new Map();
  for (const { text, visible } of labels) {
    if (visible >= text.length) continue;
    const start = text.slice(0, Math.max(0, visible - 1));
    starts.set(start, (starts.get(start) ?? 0) + 1);
  }
  return labels.map(({ text, visible }) => {
    if (visible >= text.length) return null;
    return starts.get(text.slice(0, Math.max(0, visible - 1))) > 1 ? middleCut(text, visible) : null;
  });
}

/*
  Подписи, обрезанные одинаково, — посередине: полный текст остаётся в подсказке и имени строки (withOverflowTitle).
  Видимое число знаков — по доле показанной ширины; меряется после подгонки ширины колонки
*/
function cutSameStarts(view) {
  const labels = [...(view.querySelectorAll?.('.heatmap__row-label') ?? [])];
  const shown = labels.map((label) => label.firstChild).filter((node) => node?.title !== undefined);
  for (const node of shown) node.textContent = node.title;
  const measured = shown.map((node) => {
    const label = node.parentNode;
    const full = label.scrollWidth;
    const visible = full > label.clientWidth + 1 ? Math.floor((node.title.length * label.clientWidth) / full) - 1 : node.title.length;
    return { text: node.title, visible };
  });
  sameStartCuts(measured).forEach((cut, index) => {
    if (cut) shown[index].textContent = cut;
  });
}

/** Показанная ширина и предел ручки — по текущей ширине карты: на узком экране подписи не закрывают плитки. */
function applyTitleWidth(view, resizer, width, frameWidth) {
  const shown = clampTitleWidth(width, frameWidth);
  /* Исходная ширина — токен: пустое значение снимает свойство */
  view.style.setProperty('--heatmap-row-title-width', shown === TITLE_WIDTH_MIN ? '' : `${shown}px`);
  resizer.setAttribute('aria-valuenow', String(shown));
  resizer.setAttribute('aria-valuemax', String(clampTitleWidth(Infinity, frameWidth)));
  resizer.setAttribute('aria-valuetext', `${shown} пикселей`);
  return shown;
}

/* Ручка — separator с клавишами: стрелки меняют ширину, Home и двойной клик возвращают ширину по названиям, End — наибольшую */
function titleResizer(view, frame) {
  const resizer = element('div', 'heatmap-resizer');
  resizer.setAttribute('role', 'separator');
  resizer.setAttribute('aria-orientation', 'vertical');
  resizer.setAttribute('aria-label', 'Ширина колонки названий');
  resizer.setAttribute('aria-valuemin', String(TITLE_WIDTH_MIN));
  resizer.setAttribute('tabindex', '0');
  resizer.title = 'Потяните, чтобы увидеть названия длиннее. Двойной клик — по длине названий';
  const frameWidth = () => frame.getBoundingClientRect?.().width ?? 0;
  /*
    Без ручного выбора — ширина под самое длинное название: подписи меряются при исходной ширине, иначе после
    широкой ручной ширины Home и двойной клик не сузили бы колонку обратно
  */
  let shown = TITLE_WIDTH_MIN;
  const autoWidth = (width) => {
    applyTitleWidth(view, resizer, TITLE_WIDTH_MIN, width);
    return contentTitleWidth(view.querySelectorAll?.('.heatmap__row-label') ?? [], TITLE_WIDTH_MIN);
  };
  const fit = () => {
    const width = frameWidth();
    shown = applyTitleWidth(view, resizer, titleWidth ?? autoWidth(width), width);
    cutSameStarts(view);
  };
  const set = (width) => {
    titleWidth = width === null ? null : clampTitleWidth(width, frameWidth());
    fit();
  };
  resizer.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = shown;
    resizer.setPointerCapture?.(event.pointerId);
    resizer.dataset.dragging = '';
    /* Дрожь указателя при клике по ручке не фиксирует ручную ширину: иначе ширина по названиям выключилась бы навсегда */
    let moved = false;
    const move = (moveEvent) => {
      const shift = moveEvent.clientX - startX;
      if (!moved && Math.abs(shift) < TITLE_DRAG_THRESHOLD) return;
      moved = true;
      set(startWidth + shift);
    };
    /* lostpointercapture приходит и после pointerup, и при потере захвата — например, если карта перерисовалась посреди перетаскивания */
    const stop = () => {
      delete resizer.dataset.dragging;
      resizer.removeEventListener('pointermove', move);
      resizer.removeEventListener('lostpointercapture', stop);
      if (resizer.hasPointerCapture?.(event.pointerId)) resizer.releasePointerCapture(event.pointerId);
      if (moved) storeTitleWidth(titleWidth);
    };
    resizer.addEventListener('pointermove', move);
    resizer.addEventListener('lostpointercapture', stop);
  });
  resizer.addEventListener('dblclick', () => {
    set(null);
    storeTitleWidth(null);
  });
  resizer.addEventListener('keydown', (event) => {
    const current = shown;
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

/* Подсветка не сбрасывает раскрытие; новый срез или разрез начинается с десяти строк (J-11, J-202: порция 20 из J-193 отменена). */
function pageFor(block, context, variant) {
  const filters = Object.entries(context.state.filters ?? {}).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, values]) => [key, [...values].sort()]);
  const key = JSON.stringify([context.state.channel, context.period.from, context.period.to,
    context.state.focus, selectedAntidriverDimension, filters, variant, selectedRowOrder]);
  const previous = pagination.get(block);
  if (previous?.key === key && previous.rows === context.rows && previous.reference === context.reference) return previous;
  const page = { key, rows: context.rows, reference: context.reference, limit: PAGE_SIZE };
  pagination.set(block, page);
  return page;
}

/* J-135: у «Урона» — красный треугольник вниз, у «Влияния» — зелёный вверх и красный вниз: значки повторяют цвета карты */
const HIGHLIGHT_OPTIONS = {
  [HIGHLIGHT_PLAN]: { label: 'План' },
  [HIGHLIGHT_DAMAGE]: { label: 'Урон', icons: [{ name: 'triangle-down', tone: 'negative' }] },
  [HIGHLIGHT_INFLUENCE]: {
    label: 'Влияние',
    title: 'Как изменится VOC без оценок с элементом',
    icons: [{ name: 'triangle-up', tone: 'positive' }, { name: 'triangle-down', tone: 'negative' }],
  },
};

const CATEGORY_HIGHLIGHT_OPTIONS = {
  [HIGHLIGHT_FREQUENCY]: { label: 'Частотность', title: 'Число жалоб с категорией за интервал' },
  [HIGHLIGHT_SHARE]: { label: 'Доля', title: 'Доля жалоб категории среди жалоб с любой категорией за интервал' },
  [HIGHLIGHT_DAMAGE]: { label: 'Урон', title: 'Какую часть разрыва VOC до 5 дала категория' },
};

const isCategoryCut = () => selectedAntidriverDimension === CATEGORY_CUT.key;
const isVersionCut = () => selectedAntidriverDimension === VERSION_CUT.key;

/*
  Квартал: коридор плана — среднее месячных, взвешенное по оценкам строки в каждом месяце (quarterPlan).
  Месячный коридор — обычное правило planFor; неполный квартал — только месяцы периода. Колонка в пределах
  одного месяца (выбранный день, период внутри месяца) остаётся с коридором колонки: «плана квартала» там нет
*/
function withQuarterPlans(heatmap, context) {
  const planOfMonth = ({ from, to }) => planFor(context.reference?.plan, { channel: context.state.channel, from, to });
  for (const { cells } of heatmap.rows) {
    for (const cell of cells) {
      if (cell.months?.length > 1) cell.plan = quarterPlan(cell.months, planOfMonth);
    }
  }
}

/* Шаг карты — общий шаг группы аналитики в строке её периода; своего переключателя у карты нет */
function controls(context) {
  if (!context.state.focus) return null;
  const wrap = element('span', 'antidriver-controls');
  wrap.append(focusChip(context));
  return wrap;
}

/* Разрез остаётся и у пустого результата: иначе из пустого разреза не вернуться */
function withCut(node, cutTabs, lead = []) {
  const wrap = element('div', 'antidriver-empty');
  const toolbar = element('div', 'heatmap-toolbar');
  toolbar.append(cutTabs, ...lead);
  wrap.append(toolbar, node);
  return wrap;
}

/* Отклонение режима подсветки — строкой подсказки, а не в ячейке: в ячейке только VOC (R-18) */
function highlightCaption(mode, highlight, cell) {
  if (mode === HIGHLIGHT_PLAN) {
    if (highlight.value === null) return { line: 'Плана нет', spoken: 'плана нет' };
    const shown = formatDelta(roundDelta(highlight.value));
    const distance = formatVoc(Math.abs(highlight.value));
    if (highlight.value < 0) return { line: `Дельта к плану ${shown}`, spoken: `ниже плана на ${distance}` };
    if (highlight.value > 0) return { line: `Дельта к плану ${shown}`, spoken: `выше плана на ${distance}` };
    return { line: 'В плане', spoken: 'в плане' };
  }
  if (mode === HIGHLIGHT_DAMAGE && highlight.value !== null) {
    const shown = formatImpact(highlight.value);
    return { line: `Урон ${shown}`, spoken: `урон ${shown}` };
  }
  if (mode === HIGHLIGHT_INFLUENCE) {
    if (highlight.value === null) return { line: 'Влияние не считается: все оценки интервала с элементом', spoken: 'влияние не считается' };
    const shown = formatImpact(highlight.value);
    const without = `без элемента VOC ${formatVoc(cell.vocWithout)}`;
    if (highlight.value === 0) return { line: `Влияние около нуля, ${without}`, spoken: `влияние около нуля, ${without}` };
    return { line: `Влияние ${shown}, ${without}`, spoken: `влияние ${shown}, ${without}` };
  }
  return { line: null, spoken: null };
}

function showTooltip(tooltip, view, cell, lines) {
  const box = cell.getBoundingClientRect();
  const frame = view.getBoundingClientRect();
  showChartTooltip(tooltip, {
    content: lines.map((line, index) => element('span', index ? 'chart-tooltip__line' : 'chart-tooltip__title', line)),
    x: box.left - frame.left + box.width / 2,
    y: box.top - frame.top,
  });
}

const counted = (count, forms) => `${formatCount(count)} ${plural(count, forms)}`;

/* План квартала у ячейки свой — коридор и как он получен, в подсказке под дельтой */
function quarterPlanLine(mode, cell) {
  if (mode !== HIGHLIGHT_PLAN || cell.voc === null || !cell.plan?.weighted) return { line: null, spoken: null };
  const corridor = `${formatVoc(cell.plan.min)}–${formatVoc(cell.plan.max)}`;
  return {
    line: `План квартала ${corridor} — среднее месячных, взвешено по оценкам`,
    spoken: `план квартала ${corridor}: среднее месячных, взвешено по оценкам`,
  };
}

function elementCellFacts(mode, cell, highlight) {
  const value = formatVoc(cell.voc);
  const caption = cell.voc === null ? { line: null, spoken: null } : highlightCaption(mode, highlight, cell);
  const plan = quarterPlanLine(mode, cell);
  /* Оценка с упоминанием элемента считается один раз: группа дедуплицирована по voc_ccode (D-09) */
  const ratings = `${counted(cell.mentions, ['оценка', 'оценки', 'оценок'])} с упоминанием`;
  return { value, lines: [`VOC ${value}`, ratings, caption.line, plan.line], spoken: [`VOC ${value}`, ratings, caption.spoken, plan.spoken] };
}

/* У `ДКО` VOC категории не выводится: в ячейке — число жалоб, доля или урон по режиму, в подсказке — все три (J-06) */
function categoryCellFacts(mode, cell) {
  if (cell.share === null) return { value: null, lines: ['Нет жалоб с категорией'], spoken: ['нет жалоб с категорией'] };
  const complaints = counted(cell.complaints, ['жалоба', 'жалобы', 'жалоб']);
  const share = formatShare(roundShare(cell.share * 100));
  const damage = formatNumber(roundImpact(cell.damage), 3);
  const sliceVoc = `VOC среза ${formatVoc(cell.sliceVoc)}`;
  return {
    value: { [HIGHLIGHT_FREQUENCY]: formatCount(cell.complaints), [HIGHLIGHT_SHARE]: share, [HIGHLIGHT_DAMAGE]: damage }[mode],
    lines: [complaints, `Доля жалоб ${share}`, `Урон ${damage}`, sliceVoc],
    spoken: [complaints, `доля жалоб ${share}`, `урон ${damage}`, sliceVoc],
  };
}

/* J-128: выбор антидрайвера — строка целиком или ячейка (строка × интервал); повторный клик снимает выбор */
const rowLabel = (context, key) => context.label(selectedAntidriverDimension, key);
function pickOf(key, column = null) {
  return {
    cut: selectedAntidriverDimension, key,
    ...(column ? { from: column.from, to: column.to } : {}),
  };
}
const samePick = (left, right) => JSON.stringify(normalizeDriver(left)) === JSON.stringify(normalizeDriver(right));
/*
  Выбор перерисовывает весь дашборд: кнопки карты создаются заново. Фокус возвращается на ту же строку или ячейку,
  горизонтальная прокрутка карты — на прежнюю позицию, иначе нажатая поздняя колонка уезжает за край
*/
function togglePick(context, pick, node) {
  const card = node.closest?.('.card') ?? null;
  const restoreScroll = rememberScroll(card, '.heatmap-scroll');
  const { pickKey, pickColumn } = node.dataset;
  const current = normalizeDriver(context.state.driver);
  context.setState({ ...context.state, driver: current && samePick(current, pick) ? null : pick });
  restoreScroll();
  const selector = pickColumn === undefined ? '.heatmap__row-pick' : '.heatmap-cell';
  [...(card?.querySelectorAll(selector) ?? [])]
    .find((candidate) => candidate.dataset.pickKey === pickKey && candidate.dataset.pickColumn === pickColumn)
    ?.focus({ preventScroll: true });
}

/*
  Порог «горячей» ячейки — один для красной и зелёной, как начало горячих ступеней пилюль «Топ проблем»: в макете
  пользователь отметила 4,56 (сила 58 %) горячей, а 4,64 (32 %) — мягкой
*/
const HOT_LEVEL = 0.5;
/* Белое число на зелёной — только у верхней ступени: шкала зелёной линейна до 5,00, середина остаётся с тёмным числом */
const GOOD_TOP_LEVEL = 0.9;

function heatmapCell(context, heatmap, row, column, cell, highlight, tooltip, view) {
  const label = rowLabel(context, row.key);
  const interval = formatInterval(column);
  const facts = heatmap.byCategory ? categoryCellFacts(highlightOf(context), cell) : elementCellFacts(highlightOf(context), cell, highlight);
  const blank = isBlankCell(heatmap, cell);
  const tone = blank ? 'empty' : highlight.tone;
  /* Интервал без оценок — общий прочерк «нет значения» (emptyValue); имя ячейки для screen reader — у кнопки */
  const value = element('span', 'heatmap-cell__value', blank ? null : facts.value);
  if (blank) value.append(emptyValue());
  /*
    Горячая ячейка (от HOT_LEVEL силы) — в светлой теме насыщенная заливка от центра и белое число (antidriver.css),
    одинаково для красной и зелёной; отдельной подсветки выбранного дня нет
  */
  const level = highlight.tone === 'good' ? GOOD_TOP_LEVEL : HOT_LEVEL;
  const hot = (highlight.tone === 'bad' || highlight.tone === 'good') && !highlight.muted && highlight.strength >= level
    ? 'antidriver-cell--hot' : null;
  /* Ниже плана слабее отсечки L — мягкий градиент тона, а не одна рамка; в «Уроне» и «Влиянии» слабые значения — шум, там рамка */
  const justBelow = highlightOf(context) === HIGHLIGHT_PLAN && highlight.tone === 'bad' && highlight.muted ? 'antidriver-cell--just-below' : null;
  const node = heatCell({ clickable: true, tone, muted: highlight.muted, strength: highlight.tone ? highlight.strength : null, className: hot ?? justBelow, content: value });
  const pick = pickOf(row.key, column);
  const picked = samePick(context.state.driver, pick);
  node.setAttribute('aria-pressed', String(picked));
  node.setAttribute('aria-label', `${label}, ${interval}: ${facts.spoken.filter(Boolean).join(', ')}. ${picked ? 'Снять выбор' : 'Показать проблемы и комментарии за интервал'}`);
  node.dataset.pickKey = row.key;
  node.dataset.pickColumn = column.from;
  node.addEventListener('click', () => togglePick(context, pick, node));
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

/*
  J-193: длинное пояснение легенды — в подсказке значка «i» рядом с пунктами, а не строкой текста.
  Высота легенды одна во всех режимах, смена режима не сдвигает страницу (J-144). Без пунктов (нет плана) —
  пояснение видно: это состояние, а не расшифровка цвета
*/
function heatmapLegend(items, note, title) {
  const legend = element('div', 'heatmap-legend');
  if (!items.length) {
    const text = element('p', 'heatmap-legend__note', bindShortWords(note));
    text.title = note;
    legend.append(text);
    return legend;
  }
  const hint = element('span', 'heatmap-legend__hint');
  hint.setAttribute('role', 'img');
  hint.setAttribute('aria-label', `Что значит цвет: ${title}`);
  hint.setAttribute('tabindex', '0');
  hint.append(icon('info', 'heatmap-legend__hint-icon'));
  hoverTooltip(hint, [title, note]);
  legend.append(legendList(items), hint);
  return legend;
}

/* Интервал колонки родительным падежом — «средний VOC дня / недели / месяца»; крайние неполные колонки уже, поэтому по самой широкой */
function intervalOf(columns) {
  const widest = Math.max(0, ...columns.map(dayCount));
  if (widest <= 1) return 'дня';
  if (widest <= 7) return 'недели';
  return widest <= 31 ? 'месяца' : 'квартала';
}

function categoryLegend(mode) {
  const [title, note] = {
    [HIGHLIGHT_FREQUENCY]: ['Частотность', 'Число жалоб с категорией за интервал: чем больше, тем краснее'],
    [HIGHLIGHT_SHARE]: ['Доля жалоб', 'Доля жалоб категории среди жалоб с любой категорией за интервал: чем больше, тем краснее'],
    [HIGHLIGHT_DAMAGE]: ['Урон', 'Какую часть разрыва между VOC среза и 5 дала категория: чем больше, тем краснее'],
  }[mode];
  return heatmapLegend([legendItem(title, 'heat-bad')], note, title);
}

/* J-188: легенды «Влияния» и «Урона» говорят, что значит цвет, а не как он посчитан: расчёт — в подсказке ячейки и в «Как считается» */
function legendFor(mode, columnPlans, columns, { quarter = false, gaps: rowGaps = false } = {}) {
  if (isCategoryCut()) return categoryLegend(mode);
  const interval = intervalOf(columns);
  if (mode === HIGHLIGHT_INFLUENCE) {
    /* J-144: тянет вверх — драйвер, вниз — антидрайвер; «около нуля» не подписывается — серая ячейка понятна и так */
    return heatmapLegend(
      [legendItem('Драйвер', 'heat-good'), legendItem('Антидрайвер', 'heat-bad')],
      `Зелёный тянет средний VOC ${interval} вверх, красный — вниз; серый почти не влияет`,
    'Влияние',
    );
  }
  if (mode === HIGHLIGHT_DAMAGE) {
    return heatmapLegend(
      [legendItem('Урон', 'heat-bad')],
      `Сколько VOC ${interval} теряет из-за элемента. Стабильнее «Влияния», но копится и у частых элементов с оценками около среднего`,
    'Урон',
    );
  }
  if (mode !== HIGHLIGHT_PLAN) return null;
  const plans = columnPlans.filter(Boolean);
  if (!plans.length) return heatmapLegend([], 'Для среза нет планового коридора — подсветка по плану недоступна');
  const corridor = sameCorridor(plans);
  /* Квартал: коридор у каждой строки свой — общего числа в легенде нет */
  const target = quarter ? 'плана квартала — среднего месячных коридоров, взвешенного по оценкам строки'
    : corridor ? `коридора плана ${formatVoc(corridor.min)}–${formatVoc(corridor.max)}` : 'коридора плана интервала';
  const gaps = plans.length < columnPlans.length || rowGaps ? '; интервалы без плана не подсвечены' : '';
  return heatmapLegend(
    [legendItem('Ниже плана', 'heat-bad'), legendItem('В плане', 'heat-neutral'), legendItem('Выше плана', 'heat-good')],
    `VOC элемента против ${target}: чем выше плана, тем зеленее; чем ниже плана, тем краснее${gaps}`,
    'План',
  );
}

function heatmapToolbar(context, columnPlans, columns, rerender, cutTabs, lead, quarterLegend = {}) {
  const toolbar = element('div', 'heatmap-toolbar');
  const legend = legendFor(highlightOf(context), columnPlans, columns, quarterLegend);
  if (isCategoryCut()) {
    const metric = segmented({
      label: 'Показатель категорий негатива',
      options: highlightModes(CATEGORY_CUT.key).map((value) => ({ value, ...CATEGORY_HIGHLIGHT_OPTIONS[value] })),
      selected: selectedCategoryHighlight,
      onSelect: (value) => {
        selectedCategoryHighlight = value;
        rerender();
      },
    });
    toolbar.append(cutTabs, metric, legend);
    return toolbar;
  }
  /* На главной режим один — «План»: переключатель цвета только в разделе «Для аналитика» */
  if (!context.analyst) {
    const order = segmented({
      label: 'Ключевые срезы: порядок строк',
      options: ORDER_OPTIONS,
      selected: selectedRowOrder,
      onSelect: (value) => {
        selectedRowOrder = value;
        rerender();
      },
    });
    toolbar.append(...[cutTabs, ...lead, order, legend].filter(Boolean));
    return toolbar;
  }
  /* J-193: режимы — не сортировка, а цвет карты; подпись «Цвет:» говорит это прямо, порядок строк — частотность (J-11) */
  const highlight = segmented({
    label: 'Подсветка тепловой карты',
    caption: 'Цвет:',
    options: highlightModes(selectedAntidriverDimension).map((value) => ({ value, ...HIGHLIGHT_OPTIONS[value] })),
    selected: selectedHeatmapHighlight,
    onSelect: (value) => {
      selectedHeatmapHighlight = value;
      rerender();
    },
  });
  /* J-117 + J-112: разрез, у разреза «Версии» — переключатель ОС, затем режим подсветки; гранулярность — в шапке блока */
  toolbar.append(...[cutTabs, ...lead, highlight].filter(Boolean));
  if (legend) {
    legend.classList.add('heatmap-legend--steady');
    toolbar.append(legend);
  }
  return toolbar;
}

/* Квартал — «II кв. 26»: по дате начала квартал не узнать; остальные шаги — дата начала интервала */
const columnLabel = (column, scale) => (scale === 'quarter' ? formatBucket(column.from, scale) : formatDate(column.from));

/* Частотность `ДКО` уже стоит в самих ячейках: второй раз справа те же числа не нужны */
const showsFrequency = (mode) => mode !== HIGHLIGHT_FREQUENCY;

const rowTitle = () => {
  if (isCategoryCut()) return 'Категория';
  return isVersionCut() ? 'Версия' : 'Элемент';
};

function heatmapHead(columns, scale, frequency, rowTotals) {
  const head = element('thead');
  const headRow = element('tr');
  /* Колонка подписей без заголовка, как в макете; имя колонки — для screen reader */
  const corner = element('th', 'heatmap__row-title');
  corner.append(element('span', 'visually-hidden', rowTitle()));
  /* Над числами строк — подписи по их правому краю; screen reader слышит числа в описании кнопки строки */
  if (rowTotals) {
    const captions = element('span', 'heatmap__row-totals-head');
    captions.append(element('span', 'heatmap__mentions', 'Оценок'), element('span', 'heatmap__damage', 'Урон'));
    captions.setAttribute('aria-hidden', 'true');
    corner.append(captions);
  }
  headRow.append(corner);
  for (const column of columns) headRow.append(element('th', 'heatmap__date', columnLabel(column, scale)));
  if (frequency) {
    headRow.append(element('th', 'heatmap__freq-gap'));
    for (const column of columns) headRow.append(element('th', 'heatmap__freq-date', columnLabel(column, scale)));
  }
  /* Над частотностью — заголовок группы «Упоминаний»; над VOC группа не подписана, как в макете */
  const groupRow = element('tr', 'heatmap__groups');
  const groupCorner = element('th', 'heatmap__row-title');
  /* Без колонок частотности заголовок — над ячейками: строка групп остаётся, и смена показателя не меняет высоту карты */
  const valueGroup = element('th', 'heatmap__group', frequency ? null : 'Жалоб');
  valueGroup.colSpan = columns.length;
  if (!frequency) valueGroup.setAttribute('scope', 'colgroup');
  groupRow.append(groupCorner, valueGroup);
  head.append(groupRow, headRow);
  if (!frequency) return head;
  const freqGroup = element('th', 'heatmap__group heatmap__freq-group', isCategoryCut() ? 'Жалоб' : 'Упоминаний');
  freqGroup.colSpan = columns.length;
  freqGroup.setAttribute('scope', 'colgroup');
  groupRow.append(element('th', 'heatmap__freq-gap'), freqGroup);
  return head;
}

const FEW_RATINGS_NOTE = `Мало оценок: меньше ${counted(MINIMUM_RATINGS, ['оценки', 'оценок', 'оценок'])} за период`;

/* Порог — на период: выбранный день отметил бы почти все строки */
const fewRatingsShown = (context, heatmap, row) => !context.state.focus && fewRatingsRow(heatmap, row);

function fewRatingsMark() {
  const mark = element('span', 'heatmap__few', '*');
  mark.setAttribute('aria-hidden', 'true');
  return mark;
}

/* J-128: подпись — кнопка выбора строки за весь период; у версии — номер и, когда в списке обе ОС, метка платформы */
function rowPickButton(context, row, driver, tagged, few) {
  const pick = pickOf(row.key);
  const wholeRow = samePick(driver, pick);
  const button = element('button', 'heatmap__row-pick');
  button.type = 'button';
  button.setAttribute('aria-pressed', String(wholeRow));
  const version = isVersionCut() ? splitVersionKey(row.key) : null;
  button.append(withOverflowTitle(element('span', 'heatmap__row-label', version ? version.version : rowLabel(context, row.key))));
  if (few) button.append(fewRatingsMark());
  /* Метка — справа, колонкой напротив номеров: одинаковые номера iOS и Android различимы */
  if (version && tagged && version.os) button.append(element('span', 'heatmap__os', OS_TAGS[version.os] ?? version.os));
  const fewNote = few ? `. ${FEW_RATINGS_NOTE}` : '';
  button.setAttribute('aria-label', `${rowLabel(context, row.key)}${fewNote}. ${wholeRow ? 'Снять выбор' : 'Показать проблемы и комментарии'}`);
  button.dataset.pickKey = row.key;
  button.addEventListener('click', () => togglePick(context, pick, button));
  return button;
}

function heatmapRow(context, heatmap, row, highlights, { tooltip, view, tagged }) {
  const driver = normalizeDriver(context.state.driver);
  const rowPicked = Boolean(driver && driver.cut === selectedAntidriverDimension && driver.key === row.key);
  const tr = element('tr', rowPicked ? 'is-picked' : null);
  /* Подпись в одну строку с многоточием, полная — в подсказке; имя строки не меняется (R-47) */
  const title = element('th', 'heatmap__row-title');
  title.append(rowPickButton(context, row, driver, tagged, fewRatingsShown(context, heatmap, row)));
  tr.append(title);
  row.cells.forEach((cell, index) => {
    const td = element('td');
    td.append(heatmapCell(context, heatmap, row, heatmap.columns[index], cell, highlights[index], tooltip, view));
    tr.append(td);
  });
  if (Number.isFinite(row.period?.damage)) rowTotalMarks(title.querySelector('.heatmap__row-pick'), row);
  if (showsFrequency(highlightOf(context))) tr.append(...frequencyCells(row));
  return tr;
}

/*
  Главная: цвет карты — «План», у правого края подписи — тихими числами оценки с упоминанием и урон строки за весь
  показанный период в пунктах VOC; что значит число — в подсказках и в описании кнопки строки
*/
function rowTotalMarks(button, { key, period: { damage, mentions } }) {
  const shown = roundImpact(damage);
  const value = formatImpact(shown);
  /* Урон версии — от VOC её платформы (J-112) */
  const vocName = ['VOC', isVersionCut() ? splitVersionKey(key).os : null].filter(Boolean).join(' ');
  const unchanged = damage === 0 ? 'не изменился бы' : 'почти не изменился бы';
  const change = shown === 0 ? unchanged : `был бы выше на ${formatNumber(-shown, 3)}`;
  const meaning = `${vocName} ${change}, если бы все оценки с элементом были 5`;
  const frequency = counted(mentions, ['оценка', 'оценки', 'оценок']);
  const marks = [
    [element('span', 'heatmap__mentions', formatCount(mentions)), ['Частотность за период', `${frequency} с упоминанием`]],
    [element('span', 'heatmap__damage', value), ['Урон за период', meaning]],
  ];
  for (const [mark, hint] of marks) {
    mark.setAttribute('aria-hidden', 'true');
    hoverTooltip(mark, hint);
    /* Число и его подсказка лежат в кнопке строки: клик по ним открывает подсказку, а не выбирает строку */
    mark.addEventListener('click', (event) => event.stopPropagation());
    button.append(mark);
  }
  button.setAttribute('aria-description', `${frequency} с упоминанием. Урон за период: ${value}. ${meaning}`);
}

/*
  Частотность — справа от колонок VOC в тех же строках: после линии — те же интервалы шага, в ячейке оценки с
  упоминанием строки. Простым текстом, без пилюли и заливки; названия строк — один раз, в липкой колонке слева
*/
function frequencyCells(row) {
  const cells = [element('td', 'heatmap__freq-gap')];
  for (const cell of row.cells) {
    /* У `ДКО` ноль жалоб в дне с жалобами — ноль, как в ячейке; прочерк — только без жалоб вообще */
    const count = cell.share === undefined ? cell.mentions || null : cell.share === null ? null : cell.complaints;
    const td = element('td', 'heatmap__freq', count === null ? null : formatCount(count));
    if (count === null) td.append(emptyValue());
    cells.push(td);
  }
  return cells;
}

function heatmapBody(context, { heatmap, calibration }, columnPlans, overlay) {
  const body = element('tbody');
  const highlights = highlightHeatmap(heatmap, highlightOf(context), columnPlans, calibration);
  heatmap.rows.forEach((row, rowIndex) => body.append(heatmapRow(context, heatmap, row, highlights[rowIndex], overlay)));
  return body;
}

/* J-68: прокрутка — общий `hScroll`; края следят за шириной таблицы сам `hScroll`, затухание — наложением (antidrivers.css) */
function heatmapScroll(table, tooltip) {
  const scroll = hScroll(table, { className: 'heatmap-scroll', fade: 'none' });
  /* Фокус на скрытой колонке прокручивает карту к ней: подсказка переезжает к ячейке, а гаснет только без фокуса */
  scroll.addEventListener('scroll', () => {
    const focused = scroll.contains(document.activeElement) ? document.activeElement : null;
    if (focused?.classList.contains('heatmap-cell')) focused.dispatchEvent(new Event('focus'));
    else tooltip.hidden = true;
  });
  return scroll;
}

/*
  Ширину прокрутки и рамки знает только отрисованная карта: подгонка — после кадра и при смене
  размера. Наблюдатель отключается, когда перерисовка унесла карту со страницы
*/
function fitAfterPaint(scroll, resizer) {
  const refit = () => resizer.fit();
  globalThis.requestAnimationFrame?.(refit);
  if (globalThis.ResizeObserver) {
    const observer = new ResizeObserver(() => (scroll.isConnected ? refit() : observer.disconnect()));
    observer.observe(scroll);
  }
}

function heatmapView(context, shown, rerender, cutTabs, lead) {
  const view = element('div', 'antidriver-heatmap');
  view.id = 'antidrivers-heatmap';
  const { columns } = shown.heatmap;
  const columnPlans = columns.map(({ from, to }) =>
    planFor(context.reference?.plan, { channel: context.state.channel, from, to }),
  );
  /*
    Квартал: план — у ячеек (cell.plan), колонка «с планом», если он есть хоть у одной её строки; строка с
    оценками без плана квартала — тоже «интервал без плана». Колонка в пределах месяца плана ячеек не имеет
  */
  const own = (index) => shown.calibration.rows.map(({ cells }) => cells[index]).filter((cell) => cell.plan !== undefined);
  const quarter = columns.some((_, index) => own(index).length > 0);
  const legendPlans = quarter
    ? columns.map((_, index) => (own(index).length ? own(index).map(({ plan }) => plan).find(Boolean) ?? null : columnPlans[index]))
    : columnPlans;
  const gaps = quarter && columns.some((_, index) => own(index).some((cell) => cell.plan === null && cell.voc !== null));
  view.append(heatmapToolbar(context, legendPlans, columns, rerender, cutTabs, lead, { quarter, gaps }));
  /* Подсказка — вне прокрутки карты: иначе у верхней строки её срезал бы край области прокрутки */
  const tooltip = chartTooltip({ centered: true });
  const table = element('table', 'heatmap');
  const rowTotals = shown.heatmap.rows.some((row) => Number.isFinite(row.period?.damage));
  table.append(heatmapHead(columns, shown.scale, showsFrequency(highlightOf(context)), rowTotals), heatmapBody(context, shown, columnPlans, { tooltip, view, tagged: shown.tagged }));
  const scroll = heatmapScroll(table, tooltip);
  const frame = element('div', 'heatmap-frame');
  const resizer = titleResizer(view, frame);
  frame.append(scroll, resizer);
  view.append(frame, tooltip);
  fitAfterPaint(scroll, resizer);
  return view;
}

function noVersionOs() {
  return statusPanel('antidriver-unavailable', {
    title: 'Нет оценок iOS и Android',
    detail: 'Версии показываются только для iOS и Android, а в срезе таких оценок нет.',
  });
}

function noElements() {
  return statusPanel('antidriver-unavailable', {
    title: 'Нет элементов для анализа',
    detail: 'В выбранном разрезе нет учитываемых элементов.',
  });
}

function noCategories() {
  return statusPanel('antidriver-unavailable', {
    title: 'Нет категорий негатива',
    detail: 'В срезе нет оценок с учитываемой категорией негатива.',
  });
}

/* Кнопки порции строк; горизонтальная прокрутка карты сохраняется */
function moreButtons({ limit, total, setLimit, rerender }) {
  const buttons = element('div', 'heatmap-pagination__actions');
  const keepScroll = (change) => {
    change();
    return rerender();
  };
  const moreOf = (host) => host?.querySelector('.heatmap-more');
  buttons.append(...pagingButtons({
    shown: limit, total, page: PAGE_SIZE, moreClass: 'heatmap-more', collapseClass: 'heatmap-collapse', controls: 'antidrivers-heatmap',
    collapseLabel: 'Скрыть дополнительные строки ключевых срезов',
    onMore: () => {
      const host = keepScroll(() => setLimit(limit + PAGE_SIZE));
      return moreOf(host) ?? host?.querySelector('.heatmap-pagination__status');
    },
    onCollapse: () => moreOf(keepScroll(() => setLimit(PAGE_SIZE))),
  }));
  return buttons;
}

/* J-11: строки — порциями по десять; у версий — тоже, одним списком (J-149 с секциями платформ отменён). Итог — в подвале */
function paginatedView(context, part, page, rerender, cutTabs, lead = []) {
  const shown = {
    ...part,
    heatmap: { ...part.heatmap, rows: part.heatmap.rows.slice(0, page.limit) },
    calibration: part.heatmap,
  };
  const view = heatmapView(context, shown, rerender, cutTabs, lead);
  const footer = element('div', 'heatmap-pagination');
  const status = element('p', 'heatmap-pagination__status',
    `${byDamage(context) ? 'По урону' : 'По частотности'} · Показано ${formatCount(shown.heatmap.rows.length)} из ${formatCount(part.total)}`);
  status.setAttribute('role', 'status');
  status.setAttribute('tabindex', '-1');
  footer.append(status);
  if (shown.heatmap.rows.some((row) => fewRatingsShown(context, shown.heatmap, row))) {
    footer.append(element('p', 'heatmap-pagination__note', `* ${FEW_RATINGS_NOTE}`));
  }
  const buttons = moreButtons({ limit: page.limit, total: part.total, rerender, setLimit: (limit) => { page.limit = limit; } });
  if (buttons.children.length) footer.append(buttons);
  view.append(footer);
  return view;
}

/*
  Режим цвета, разрез и платформы перерисовывают карту с теми же колонками: горизонтальная прокрутка остаётся на месте,
  иначе смена «План / Урон / Влияние» уводила карту к первому дню. Масштаб меняет колонки — его перерисовка без этого
*/
function keepHeatmapScroll(block, render) {
  const restoreScroll = rememberScroll(block.element, '.heatmap-scroll');
  render();
  restoreScroll();
  return block.element;
}

/* Переключатель ОС версий: «Обе / Android / iOS»; при одной ОС в срезе выбирать нечего — его нет */
function versionOsTabs(found, rerender) {
  if (found.length < 2) return [];
  return [segmented({
    label: 'ОС версий',
    options: VERSION_OS_OPTIONS.filter(({ value }) => value === VERSION_OS_BOTH || found.includes(value)),
    selected: selectedVersionOs,
    onSelect: (value) => {
      selectedVersionOs = value;
      rerender();
    },
  })];
}

/* Урон строки есть только на главной и не у `ДКО`: там же и порядок по нему */
const byDamage = (context) => !context.analyst && !isCategoryCut() && selectedRowOrder === ORDER_DAMAGE;

/* По числу на экране, строки без урона — последними. Сортировка устойчивая: при равном числе — порядок частотности */
const shownDamage = (row) => roundImpact(row.period?.damage) ?? 1;
const strongestDamageFirst = (rows) => [...rows].sort((left, right) => shownDamage(left) - shownDamage(right));

const focusParameters = (context) => (context.state.focus ? [['Выбранная дата', formatDate(context.state.focus)]] : []);

export function renderAntidrivers(block, context) {
  block.setTitle('Ключевые срезы');
  /* J-40: период общий с графиком и календарём — выбирается в шапке «Динамики VOC» (J-?) */
  const period = context.periodControl?.shared ? null : { ...context.period, picker: context.periodControl };
  const viewContext = focusedContext(context);
  const dimensions = DIMENSION_KEYS.map((key) => DIMENSIONS.find((dimension) => dimension.key === key)).filter(Boolean);
  dimensions.push(CATEGORY_CUT);
  if (offersVersions(context.rows, context.state.channel)) dimensions.push(VERSION_CUT);
  if (!dimensions.some(({ key }) => key === selectedAntidriverDimension)) {
    selectedAntidriverDimension = dimensions[0].key;
  }
  if (!isCategoryCut()) selectedHeatmapHighlight = highlightFor(selectedAntidriverDimension, selectedHeatmapHighlight);
  const dimension = dimensions.find(({ key }) => key === selectedAntidriverDimension);

  const cutTabs = segmented({
    label: 'Ключевые срезы: разрез',
    options: dimensions.map(({ key, title, fullTitle }) => ({ value: key, label: title, title: fullTitle })),
    selected: selectedAntidriverDimension,
    onSelect: (value) => {
      selectedAntidriverDimension = value;
      keepHeatmapScroll(block, () => renderAntidrivers(block, context));
    },
  });
  /* Версии: ОС среза (фильтр шапки сужает выбор), из них — выбранная переключателем или обе */
  const isVersion = isVersionCut();
  /* «Роли 2»: ОС карты — фильтр страницы, поэтому своего переключателя у «Версий» там нет */
  const platforms = context.state.page === ROLE_FOCUS_PAGE
    ? platformTabs({ dimensions: context.dimensions, filters: context.state.filters, onChange: (values) => context.setFilter('os', values) })
    : null;
  const found = isVersion ? versionOsChoices(viewContext.slice) : [];
  if (selectedVersionOs !== VERSION_OS_BOTH && (platforms || !found.includes(selectedVersionOs))) selectedVersionOs = VERSION_OS_BOTH;
  const shownOs = selectedVersionOs === VERSION_OS_BOTH ? found : [selectedVersionOs];
  const page = pageFor(block, context, isVersion ? shownOs : null);
  /* Шаг группы аналитики, «Кварталы» — тоже кварталами, даже при двух-трёх колонках; без группы — автоматический по периоду */
  const scale = context.step ?? groupStep(null, viewContext.period, context.analyst);
  const versionParameters = isVersion && shownOs.length ? [['ОС версий', shownOs.map(osName).join(', ')]] : [];
  /* В шапке — период блока; выбранный день и окно его сравнения — на кнопке сброса даты */
  const head = (heatmap = null) => block.setHead({
    ...(period ? { period } : {}),
    controls: controls(context),
    actions: heatmap ? downloadAction(
      () => exportFileName('Ключевые срезы', viewContext),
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
  const rerender = () => keepHeatmapScroll(block, () => renderAntidrivers(block, context));
  const lead = platforms ? [platforms] : isVersion ? versionOsTabs(found, rerender) : [];
  if (isVersion && !found.length) {
    head();
    block.setContent(noVersionOs());
    return;
  }
  const project = isVersion
    ? (row) => [versionRowKey(row)]
    : (row) => dimension.values(row, viewContext.reference);
  /*
    J-112: у версий каждая ОС считается отдельно — частотность, урон и влияние внутри своей платформы: номера версий
    независимы, и знаменатель другой платформы их бы смешал. Оценки ОС — `context.select` того же периода с фильтром `os`
  */
  const partOf = (os) => {
    const slice = os
      ? context.select({ from: viewContext.period.from, to: viewContext.period.to, filters: withFilter(context.state.filters, 'os', [osName(os)]) }).rows
      : viewContext.slice;
    const ranked = frequentElements(slice, project, viewContext.label, dimension.key);
    /* J-11: наиболее частотные элементы текущего периода, сначала десять. */
    const heatmap = buildHeatmap(slice, viewContext.period, scale, project, ranked.map(({ key }) => key));
    if (!context.analyst) {
      const damages = periodDamages(ranked, slice);
      const mentions = new Map(ranked.map((group) => [group.key, group.mentions]));
      for (const row of heatmap.rows) row.period = { damage: damages.get(row.key), mentions: mentions.get(row.key) };
    }
    return { ranked, heatmap };
  };
  const categoryPart = () => {
    const { slice, reference } = viewContext;
    const ranked = rankCategories(slice, Infinity, reference);
    return { ranked, heatmap: buildCategoryHeatmap(slice, viewContext.period, scale, ranked.map(({ key }) => key), reference) };
  };
  const elementPart = () => (isVersion ? mergeVersionHeatmaps(shownOs.map(partOf)) : partOf(null));
  const { heatmap } = isCategoryCut() ? categoryPart() : elementPart();
  if (scale === 'quarter') withQuarterPlans(heatmap, context);
  if (byDamage(context)) heatmap.rows = strongestDamageFirst(heatmap.rows);
  const part = { heatmap, scale, total: heatmap.rows.length, tagged: isVersion && shownOs.length > 1 };
  if (part.total === 0) {
    head();
    block.setContent(withCut(isCategoryCut() ? noCategories() : noElements(), cutTabs, lead));
    return;
  }
  /* Выгрузка — все строки, а не раскрытые; ключ строки версии несёт платформу */
  head(heatmap);
  block.setContent(paginatedView(viewContext, part, page, rerender, cutTabs, lead));
}
