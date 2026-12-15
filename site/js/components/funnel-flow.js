/*
  Воронка этапами-колонками (референс пользователя 08.12): поток сужается слева направо по толщинам ступеней, над
  потоком — итог с изменением, в потоке у каждой ступени — чип доли. Без цвета: внутренний слой — серый по колонкам
  от светлого к тёмному, два внешних слоя — светлее подложки. Состав и тексты ступеней, доли ширины колонок — у блока
  (docs/ui-library.md)
*/

import { formatShare, formatShareFine } from '../core/format.js';
import { element, svgNode } from '../ui/dom.js';

/*
  Поток строится по числам ступеней (просьба пользователя 17.11: «чтобы по реальным данным строился»). Толщина ступени —
  корень её доли от базы: `√(n / база)`, не тоньше нити. Корень, а не прямая доля: оценок ≈10 % MAU, сниженных — доли
  процента, в прямой шкале всё правее первой ступени было бы нитью; логарифм сплющил бы перепад, который и есть смысл воронки
*/
const FLOW_THREAD = 0.02;

/** Толщина ступени — доля самой толстой: `√(n / base)`, не тоньше нити; числа нет — null (поток там не рисуется). */
function flowHeight(count, base) {
  if (!Number.isFinite(count) || !base) return null;
  return Math.max(FLOW_THREAD, Math.sqrt(count / base));
}

/**
 * Толщины ступеней `steps` (`count`; null — числа нет) для `funnelFlow`. `base` — первая известная ступень, если блок не
 * задал свою. До первой известной ступени потока нет, пропуск внутри — среднее геометрическое соседей, после последней
 * известной — её толщина.
 */
export function flowHeights(steps, base = steps.find(({ count }) => Number.isFinite(count) && count > 0)?.count) {
  const heights = steps.map(({ count }) => flowHeight(count, base));
  const first = heights.findIndex((height) => height !== null);
  if (first < 0) return heights;
  for (let index = first + 1; index < heights.length; index += 1) {
    if (heights[index] !== null) continue;
    const next = heights.slice(index + 1).find((height) => height !== null);
    heights[index] = next ? Math.sqrt(heights[index - 1] * next) : heights[index - 1];
  }
  return heights;
}

export const isFineShare = (share) => share !== null && share < 1;
/** Доля ступени и итога: меньше 1 % — с двумя знаками, иначе малые ступени читались бы одинаково. */
export const funnelShare = (share) => (isFineShare(share) ? formatShareFine(share) : formatShare(share));

export const FLOW_VIEW = { width: 500, height: 100 };
/* Внутренний слой самой толстой ступени — доля высоты строки потока; внешние шире на долю своей толщины */
export const FLOW_CORE = 0.6;
export const FLOW_LAYERS = [0.36, 0.18];

/** Центры колонок по их долям ширины — в единицах `FLOW_VIEW`. */
export function columnCenters(columns) {
  const total = columns.reduce((sum, part) => sum + part, 0);
  let start = 0;
  return columns.map((part) => {
    const center = ((start + part / 2) / total) * FLOW_VIEW.width;
    start += part;
    return center;
  });
}

/** Левый и правый края колонок — в единицах `FLOW_VIEW`. */
export function columnEdges(columns) {
  const total = columns.reduce((sum, part) => sum + part, 0);
  let start = 0;
  return columns.map((part) => {
    const edge = [(start / total) * FLOW_VIEW.width, ((start + part) / total) * FLOW_VIEW.width];
    start += part;
    return edge;
  });
}

/*
  Контур слоя: от левого края колонки первой известной ступени ровно до её центра, между центрами — плавный переход,
  после последней — ровный хвост до края. `halves` — половины толщины в единицах `FLOW_VIEW`, null — ступени нет
*/
export function flowPath(halves, columns) {
  const mid = FLOW_VIEW.height / 2;
  const centers = columnCenters(columns);
  const first = halves.findIndex((half) => half !== null);
  const points = halves.slice(first).map((half, index) => [centers[first + index], half]);
  const startX = columnEdges(columns)[first][0];
  const [firstX, firstH] = points[0];
  const [lastX, lastH] = points.at(-1);
  let path = `M${startX} ${mid - firstH} L${firstX} ${mid - firstH}`;
  for (let index = 1; index < points.length; index += 1) {
    const [x0, h0] = points[index - 1];
    const [x1, h1] = points[index];
    const cx = (x0 + x1) / 2;
    path += ` C${cx} ${mid - h0} ${cx} ${mid - h1} ${x1} ${mid - h1}`;
  }
  path += ` L${FLOW_VIEW.width} ${mid - lastH} L${FLOW_VIEW.width} ${mid + lastH} L${lastX} ${mid + lastH}`;
  for (let index = points.length - 1; index > 0; index -= 1) {
    const [x0, h0] = points[index];
    const [x1, h1] = points[index - 1];
    const cx = (x0 + x1) / 2;
    path += ` C${cx} ${mid + h0} ${cx} ${mid + h1} ${x1} ${mid + h1}`;
  }
  return `${path} L${startX} ${mid + firstH} Z`;
}

/*
  Серый внутреннего слоя по колонкам: у каждой свой ровный тон, от светлого у первой известной к тёмному у последней.
  Тон — один из `FLOW_TONES` классов `funnel-flow__stop--N` (funnel-flow.css): стиль из JS обходил бы токены
*/
export const FLOW_TONES = 5;
const FLOW_FLAT_TONE = 2;
function columnFill(id, first, columns, flat) {
  const gradient = svgNode('linearGradient', null, { id: `${id}-fill`, gradientUnits: 'userSpaceOnUse', x1: 0, x2: FLOW_VIEW.width, y1: 0, y2: 0 });
  const edges = columnEdges(columns);
  const span = Math.max(1, columns.length - 1 - first);
  for (let index = first; index < columns.length; index += 1) {
    const tone = flat ? FLOW_FLAT_TONE : Math.round(((index - first) / span) * (FLOW_TONES - 1));
    for (const x of edges[index]) {
      gradient.append(svgNode('stop', `funnel-flow__stop funnel-flow__stop--${tone}`, { offset: x / FLOW_VIEW.width }));
    }
  }
  return gradient;
}

/*
  Прогрессивное размытие (правки пользователя 08.12): поток размыт сильнее всего у левого края и становится чётким
  постепенно — на всём участке, где он сужается, до левого края первой узкой колонки (`focusEnd`). Копии одного контура
  с плавно убывающим радиусом `FLOW_BLUR` стопкой под масками с гладкими весами (`levelWeight`), без изломов —
  грани перехода не видно; у самого края поток ещё и гаснет в прозрачность (funnel-flow.css). Радиусы по X и Y — отдельно: рамка
  растянута (`preserveAspectRatio: none`); последняя копия — чёткая
*/
/* Радиусы убывают плавно (≈×0,6), последние почти чёткие: крупный шаг между соседними копиями виден полосой */
export const FLOW_BLUR = ['16 11', '10 7', '6 4.2', '3.6 2.5', '2 1.4', '1 0.7', null];
/* Частота стопов маски: вес между ними — линейный, редкие стопы дают излом, видный гранью */
const MASK_STOPS = 48;
/* Колонка, где поток стал вдвое тоньше самого толстого: здесь размытие кончается */
const NARROW = 0.5;

/* Левый край первой узкой колонки; узкой нет — правый край первой известной */
function focusEnd(heights, columns, first) {
  const top = Math.max(...heights.filter((height) => height !== null));
  const narrow = heights.findIndex((height, index) => index > first && height !== null && height <= top * NARROW);
  const edges = columnEdges(columns);
  return narrow < 0 ? edges[first][1] : edges[narrow][0];
}

/**
 * Вес копии `level` из `count` в точке `t` шкалы 0–1: копии лежат стопкой — чёткая снизу целиком, каждая размытее —
 * сверху; вес 1 левее своей точки и гладко (smoothstep) гаснет к точке следующей, более чёткой. Сверху вниз, а не
 * сумма весов: две полупрозрачные копии по 0,5 дали бы непрозрачность 0,75 — провал полосой на каждом стыке.
 */
export function levelWeight(level, count, t) {
  const past = Math.min(1, Math.max(0, Math.min(1, Math.max(0, t)) * (count - 1) - level));
  return 1 - past * past * (3 - 2 * past);
}

/* Маска копии `level` из `count` по шкале [from, to] — `levelWeight` частыми стопами */
function levelMask(id, level, count, [from, to]) {
  const ramp = svgNode('linearGradient', null, { id: `${id}-level-${level}-ramp`, gradientUnits: 'userSpaceOnUse', x1: from, x2: to, y1: 0, y2: 0 });
  for (let step = 0; step <= MASK_STOPS; step += 1) {
    const t = step / MASK_STOPS;
    ramp.append(svgNode('stop', null, { offset: t, 'stop-color': 'white', 'stop-opacity': Math.round(levelWeight(level, count, t) * 1e4) / 1e4 }));
  }
  /* Область шире рамки: маска не режет размытый край внутри неё; за рамкой поток гасит funnel-flow.css */
  const region = { x: -FLOW_VIEW.width, y: -FLOW_VIEW.height, width: FLOW_VIEW.width * 3, height: FLOW_VIEW.height * 3 };
  const mask = svgNode('mask', null, { id: `${id}-level-${level}`, maskUnits: 'userSpaceOnUse', ...region });
  mask.append(svgNode('rect', null, { ...region, fill: `url(#${id}-level-${level}-ramp)` }));
  return [ramp, mask];
}

/**
 * Поток по толщинам ступеней `heights` (доля самой толстой, 0–1; null — числа нет: до первой известной ступени потока
 * нет, пропуски внутри блок заполняет сам) и долям ширины колонок `columns`. `id` разводит ссылки градиентов воронок
 * на странице; `flat` — один ровный тон всех колонок (заглушка без данных: тоны читались бы как данные).
 */
export function funnelFlow(heights, columns, { id = 'funnel-flow', className, flat = false } = {}) {
  const svg = svgNode('svg', className ? `funnel-flow ${className}` : 'funnel-flow', {
    viewBox: `0 0 ${FLOW_VIEW.width} ${FLOW_VIEW.height}`, preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false',
  });
  const first = heights.findIndex((height) => height !== null);
  if (first < 0) return svg;
  const defs = svgNode('defs');
  defs.append(columnFill(id, first, columns, flat));
  const range = [columnEdges(columns)[first][0], focusEnd(heights, columns, first)];
  for (const [level, deviation] of FLOW_BLUR.entries()) {
    if (deviation) {
      const blur = svgNode('filter', null, { id: `${id}-blur-${level}`, x: '-20%', y: '-100%', width: '140%', height: '300%' });
      blur.append(svgNode('feGaussianBlur', null, { stdDeviation: deviation }));
      defs.append(blur);
      defs.append(...levelMask(id, level, FLOW_BLUR.length, range));
    }
  }
  svg.append(defs);
  const core = heights.map((height) => (height === null ? null : (height * FLOW_CORE * FLOW_VIEW.height) / 2));
  const band = () => {
    const group = svgNode('g');
    for (const [index, spread] of FLOW_LAYERS.entries()) {
      const halves = core.map((half) => (half === null ? null : half * (1 + spread)));
      group.append(svgNode('path', `funnel-flow__layer funnel-flow__layer--${index === 0 ? 'far' : 'near'}`, { d: flowPath(halves, columns) }));
    }
    group.append(svgNode('path', 'funnel-flow__core', { d: flowPath(core, columns), fill: `url(#${id}-fill)` }));
    return group;
  };
  /*
    Стопка: чёткая копия снизу без маски, над ней — всё более размытые. Маска — на внешней группе, размытие — на
    внутренней: маска режет уже размытый слой, иначе размылся бы и переход
  */
  for (const [level, deviation] of [...FLOW_BLUR.entries()].reverse()) {
    const masked = svgNode('g', 'funnel-flow__level', deviation ? { mask: `url(#${id}-level-${level})` } : {});
    const copy = band();
    if (deviation) copy.setAttribute('filter', `url(#${id}-blur-${level})`);
    masked.append(copy);
    svg.append(masked);
  }
  return svg;
}

/**
 * Чип доли поверх потока — инверсной заливкой: белый в тёмной теме, тёмный в светлой; `parts` — доля и стрелка
 * изменения. `quiet` — ступень вне потока (ответвление): рамкой без заливки; `compact` — узкая колонка: поле уже.
 */
export function funnelChip(parts, { quiet = false, compact = false } = {}) {
  const chip = element('span', `funnel-chip ${quiet ? 'funnel-chip--quiet' : 'inverse-card'}${compact ? ' funnel-chip--compact' : ''}`);
  chip.append(...parts.filter(Boolean));
  return chip;
}

/**
 * Итог над воронкой одной строкой: главная доля, короткий контекст, справа — изменение к прошлому периоду и его база
 * (`change` — узел дельты, `base` — «к прошлому месяцу»); `label` — полное название доли в подсказке и для screen
 * reader; `compact` — узкая карточка. Без изменения правая часть не рисуется.
 */
export function funnelSummary({ value, context, label = '', change = null, base = '', compact = false }) {
  const summary = element('div', compact ? 'funnel-summary funnel-summary--compact' : 'funnel-summary');
  const hint = (compact ? [label, context, change ? base : ''] : [label]).filter(Boolean).join('\n');
  if (hint) summary.title = hint;
  const lead = element('div', 'funnel-summary__lead');
  if (label) lead.append(element('span', 'visually-hidden', `${label}: `));
  /* Узкая карточка: в строке только доля и изменение — контекст и база в подсказке и для screen reader */
  lead.append(element('span', 'funnel-summary__value', value), element('p', compact ? 'visually-hidden' : 'funnel-summary__context', context));
  summary.append(lead);
  if (change) {
    const side = element('div', 'funnel-summary__change');
    side.append(change, element('span', compact ? 'visually-hidden' : 'funnel-summary__base', base));
    summary.append(side);
  }
  return summary;
}

/**
 * Ступень воронки: сверху число `figure` (узлы), в потоке — `chip` (`funnelChip` или null), снизу подпись `caption` и
 * второстепенно `note` (пустая строка держит место, null — строки нет). `name` — полное название для screen reader, `title` — подсказка; `branch` — не следующая
 * ступень, а ответвление вне потока: отступом и приглушённо.
 */
export function funnelStep({ name = '', title = name, figure, chip = null, caption, note = null, branch = false }) {
  const item = element('li', branch ? 'funnel-step funnel-step--branch' : 'funnel-step');
  if (title) item.title = title;
  if (name) item.append(element('span', 'visually-hidden', `${name}: `));
  const count = element('span', 'funnel-step__count');
  count.append(...figure);
  const place = element('span', 'funnel-step__chip-place');
  if (chip) place.append(chip);
  const label = element('span', 'funnel-step__label', caption);
  label.setAttribute('aria-hidden', 'true');
  item.append(count, place, label);
  if (note !== null) {
    const line = element('span', 'funnel-step__note', note);
    if (!note) line.setAttribute('aria-hidden', 'true');
    item.append(line);
  }
  return item;
}

/**
 * Воронка целиком: итог, поток под колонками, ступени. Доли ширины колонок задаёт стиль блока `className`
 * (`grid-template-columns`) — те же, что переданы `funnelFlow`; `notes` — под подписями есть строка `note`.
 * `decorative` — каркас заглушки: ступени не озвучиваются.
 */
export function funnelLayout({ summary = null, flow, steps, className, notes = false, decorative = false }) {
  const layout = element('div', `funnel${notes ? ' funnel--notes' : ''} ${className}`);
  const list = element('ol', 'funnel__steps');
  if (decorative) list.setAttribute('aria-hidden', 'true');
  else list.setAttribute('role', 'list');
  list.append(...steps);
  layout.append(...[summary, flow, list].filter(Boolean));
  return layout;
}
