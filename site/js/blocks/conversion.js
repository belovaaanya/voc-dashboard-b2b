/*
  «Конверсия опроса в оценку» — карточка второй строки шапки за полный месяц, на месте «Дней относительно плана». Доли — от MAU
  канала или сегмента за месяц (решение руководителей); без MAU, за неполный месяц и при узком фильтре — пустое состояние
  с причиной, ступени не пересчитываются.
  Вид — общая воронка `funnelFlow`: поток сужается от аудитории к оценке с понятной причиной.
  Расчёт — core/conversion.js; здесь только представление (docs/blocks-metrics.md).
*/

import { EMPTY } from '../shell/block.js';
import { emptyValue } from '../components/empty-value.js';
import { element } from '../ui/dom.js';
import { funnelChip, funnelFlow, funnelSummary } from '../components/funnel-flow.js';
import { formatCount, formatShare, formatShareFine, monthName, plural } from '../core/format.js';
import { SURVEY_STEPS, audienceFor, conversionMonth, conversionScope, isWholeMonth, previousMonth, surveyConversion } from '../core/conversion.js';
import { DELTA_SHAPES, GROWTH, deltaNode } from './metric-card.js';

export const CONVERSION_TITLE = 'Конверсия опроса в оценку';

/*
  Поток строится по числам ступеней (просьба пользователя 17.11: «чтобы по реальным данным строился»). Толщина ступени —
  корень её доли от первой известной ступени (MAU, а без листа MAU — оценки): `√(n / база)` от самой толстой, не тоньше
  нити `THREAD`. Корень, а не прямая доля: оценок ≈10 % MAU, сниженных — доли процента, в прямой шкале всё правее MAU
  было бы нитью; логарифм сплющил бы перепад MAU → оценки, который и есть смысл воронки. Ступени без числа поток не
  выдумывает: до первой известной ступени его нет, пропуск внутри — среднее геометрическое соседей
*/
const THREAD = 0.02;
/** Ступени из листа `audience` — в узкой карточке их нет: их доли в подписи шапки. */
const AUDIENCE_STEPS = new Set(['mau', 'sent']);
/*
  Доли ширины колонок ступеней — те же, что `grid-template-columns` у `.conversion` (metrics.css); по ним же стоят
  центры потока и границы его серых тонов
*/
const COLUMNS = [1, 1, 1, 1, 1];
/* Узкая карточка («Для аналитика», ≈280 px): без MAU и опроса три колонки — `.conversion--compact` в metrics.css */
const COMPACT_COLUMNS = [1.2, 1, 1];

/** Толщина ступени — доля самой толстой: `√(n / base)`, не тоньше нити; числа нет — null (поток там не рисуется). */
export function flowHeight(count, base) {
  if (!Number.isFinite(count) || !base) return null;
  return Math.max(THREAD, Math.sqrt(count / base));
}

/* База — первая известная ступень (`base` задаёт узкая карточка: её ступени — от MAU широкой) */
export function beamHeights(steps, base = steps.find(({ count }) => Number.isFinite(count) && count > 0)?.count) {
  const heights = steps.map(({ count }) => flowHeight(count, base));
  /* Пропуск внутри известных — среднее геометрическое соседей; после последней известной — её толщина */
  const first = heights.findIndex((height) => height !== null);
  if (first < 0) return heights;
  for (let index = first + 1; index < heights.length; index += 1) {
    if (heights[index] !== null) continue;
    const next = heights.slice(index + 1).find((height) => height !== null);
    heights[index] = next ? Math.sqrt(heights[index - 1] * next) : heights[index - 1];
  }
  return heights;
}

/**
 * Поток воронки по числам ступеней `steps` (`count`; null — числа нет) — общий `funnelFlow`. `base` — число, от
 * которого толщина (узкая карточка передаёт MAU широкой); `id` разводит ссылки градиентов; `flat` — ровный тон заглушки.
 */
export function beamNode(steps, compact, { base, columns = compact ? COMPACT_COLUMNS : COLUMNS, id = 'conversion-beam', flat = false } = {}) {
  return funnelFlow(beamHeights(steps, ...(base ? [base] : [])), columns, { id, flat, className: 'conversion__beam' });
}

/*
  Изменение доли к прошлому месяцу — рядом с крупной долей только стрелкой в цвете по смыслу роста (решение после
  созвона с дизайнером 17.11: процент, дельта и число подряд — непонятно, куда смотреть). Сама дельта в п. п. и база —
  в подсказке ступени (`changeHint`) и для screen reader. У оценок изменения нет: их доля — база
*/
const changeShape = (change) => (change.fine ? DELTA_SHAPES.shareFine : DELTA_SHAPES.share);
function changeNode(change) {
  const slot = element('span', 'conversion__change');
  if (!change) {
    slot.setAttribute('aria-hidden', 'true');
    return slot;
  }
  const node = deltaNode(change.value, { shape: changeShape(change), growth: GROWTH[change.growth], arrowOnly: true });
  if (node) slot.append(node);
  return slot;
}

/* Подсказка ступени: полное название и изменение доли в п. п. с базой — «к прошлому месяцу, доля от MAU» */
function changeHint(label, change) {
  if (!change) return label;
  const shape = changeShape(change);
  return `${label}\nК прошлому месяцу: ${shape.format(shape.round(change.value))}, доля от MAU`;
}

/*
  Ступень (база — MAU), как в референсе пользователя 08.12: сверху крупно число (пользователи, клиенты, оценки), в потоке —
  чип доли от MAU со стрелкой изменения, снизу — подпись. Дельта в п. п. — в подсказке. MAU — база: «100 %» без
  изменения. Доля меньше 1 % — с двумя знаками. Полное название — в доступном имени
*/
const UNITS = { mau: ['пользователь', 'пользователя', 'пользователей'], sent: ['клиент', 'клиента', 'клиентов'] };
const RATINGS = ['оценка', 'оценки', 'оценок'];
const isFine = (share) => share !== null && share < 1;
const shareText = (share) => (isFine(share) ? formatShareFine(share) : formatShare(share));
/* Два знака и у изменения, если доля или само изменение меньше процента: «0,04 п. п.» при доле 1,2 % не станет «0,0» */
const fineChange = (change, share) => change && { ...change, fine: isFine(share) || Math.abs(change.value) < 0.1 };
function stepNode({ key, label, short, count, share, change }, compact = false) {
  const item = element('li', `conversion__step conversion__step--${key}`);
  item.title = label;
  const name = element('span', 'visually-hidden', `${label}: `);
  const figure = element('span', 'conversion__count');
  const place = element('span', 'conversion__chip-place');
  if (count === null) {
    figure.append(emptyValue('нет в выгрузке'));
  } else {
    const delta = fineChange(change, share);
    item.title = changeHint(label, share === null ? null : delta);
    figure.append(formatCount(count), element('span', 'visually-hidden', ` ${plural(count, UNITS[key] ?? RATINGS)}, `));
    /* В узкой колонке стрелка не помещается рядом с долей: изменение — в подсказке и для screen reader */
    const changed = changeNode(delta);
    if (compact) changed.classList.add('visually-hidden');
    place.append(funnelChip([share === null ? emptyValue() : element('span', 'conversion__value', shareText(share)), changed], { compact }));
  }
  const caption = element('span', 'conversion__label', short);
  caption.setAttribute('aria-hidden', 'true');
  item.append(name, figure, place, caption);
  return item;
}

/*
  Итог над воронкой одной строкой: доля последней ступени от MAU, коротко — сколько из MAU (полное название — в
  подсказке и для screen reader); справа — изменение этой доли к прошлому месяцу числом
*/
function summaryNode(steps, compact) {
  const last = steps.findLast(({ share }) => share !== null);
  const base = steps.find(({ count }) => count !== null);
  if (!last || !base || last === base) return null;
  const delta = fineChange(last.change, last.share);
  const change = delta && deltaNode(delta.value, { shape: changeShape(delta), growth: GROWTH[delta.growth] });
  return funnelSummary({
    value: shareText(last.share),
    context: `${last.short} · ${formatCount(last.count)} из ${formatCount(base.count)} ${base.short}`,
    label: last.label,
    change,
    base: 'к прошлому месяцу',
    compact,
  });
}

/* Подпись: база долей и месяц — «от MAU за май»; выбран незаконченный период — явно: «за октябрь — последний полный месяц» */
export function conversionNote(month, shifted = false) {
  if (!month?.from) return 'от MAU';
  return shifted ? `за ${monthName(month.from)} — последний полный месяц, от MAU` : `от MAU за ${monthName(month.from)}`;
}

/*
  Данных MAU и рассылки ещё нет: композиция карточки (широкой — пять ступеней, узкой — три) — поток и подписи
  ступеней — приглушена, на месте чисел серые полосы, поверх по центру — надпись. Ни одного числа: пример легко принять за данные. Без сроков и без «in progress»
*/
export const PENDING = { title: 'Данные в процессе сбора', detail: 'Подключаем MAU и рассылки опроса' };
/* Форма потока заглушки условная, не по данным: широкое начало у первой колонки, дальше тонкий хвост; тон ровный */
const PENDING_SHAPE = [1, 0.4, 0.03, 0.015, 0.015];
const PENDING_COMPACT_SHAPE = [1, 0.03, 0.015];

function pendingNode(compact) {
  const steps = SURVEY_STEPS.filter(({ key }) => !compact || !AUDIENCE_STEPS.has(key));
  const layout = element('div', `conversion${compact ? ' conversion--compact' : ''} conversion--pending`);
  /* Каркас декоративный: скринридер читает только надпись */
  const list = element('ol', 'conversion__steps');
  list.setAttribute('aria-hidden', 'true');
  list.append(...steps.map(({ key, short }) => {
    const item = element('li', `conversion__step conversion__step--${key}`);
    const figure = element('span', 'conversion__count');
    figure.append(element('span', 'conversion__bar'));
    item.append(figure, element('span', 'conversion__chip-place'), element('span', 'conversion__label', short));
    return item;
  }));
  /* Надпись — одна строка по центру поверх композиции; что подключается — в подсказке и для screen reader */
  const note = element('p', 'conversion__pending', PENDING.title);
  note.setAttribute('role', 'status');
  note.title = PENDING.detail;
  note.append(element('span', 'visually-hidden', `. ${PENDING.detail}`));
  const shape = compact ? PENDING_COMPACT_SHAPE : PENDING_SHAPE;
  layout.append(beamNode(steps.map((step, index) => ({ ...step, count: shape[index] })), compact, { id: 'conversion-pending-beam', flat: true }), list, note);
  return layout;
}

/* Пустые состояния с причиной: ступени не пересчитываются (решение руководителей — без «у вас не сходится») */
export const CONVERSION_STATES = {
  month: 'В выгрузке нет полного месяца для конверсии',
  filters: 'Конверсия считается для всего канала или одного сегмента — снимите фильтры по триггеру, ОС и другим',
  segments: 'Конверсия считается для всего канала или одного сегмента',
  cashback: 'Конверсия считается по всем оценкам канала — включите «С кэшбеком»',
  audience: 'Нет данных о MAU и рассылке опроса за месяц',
};

/** Почему конверсия не считается для среза за месяц `month` — ключ `CONVERSION_STATES` — или null, если считается. */
export function conversionBlocker({ state, audience }, month) {
  if (!month) return 'month';
  const scope = conversionScope(state?.filters, state);
  if (scope.reason) return scope.reason;
  if (!audienceFor(audience, { channel: state?.channel, segment: scope.segment, month: month.from.slice(0, 7) })) return 'audience';
  return null;
}

/*
  База изменения — прошлый календарный месяц со своим срезом и своей строкой `audience`, и только если выгрузка покрывает
  его целиком: часть сентября против полного сентябрьского MAU показала бы ложный рост
*/
function previousMonthBase({ rows, select, audience, state }, month, segment) {
  const before = previousMonth(month);
  if (!select || !isWholeMonth(before, rows)) return {};
  const previousAudience = audienceFor(audience, { channel: state.channel, segment, month: before.from.slice(0, 7) });
  return previousAudience ? { previous: select({ from: before.from, to: before.to }).rows, previousAudience } : {};
}

/**
 * `compact` — узкая карточка («Для аналитика»): без ступеней MAU и опроса (их доли — в подписи шапки), дельты без стрелок.
 * Незаконченный период — конверсия за последний полный месяц со своим срезом (J-331), а не пустая карточка.
 */
export function renderConversion(block, context) {
  const { slice, period, rows, state, select, audience: sheet, compact = false } = context;
  block.setTitle?.(CONVERSION_TITLE);
  /*
    Листа MAU и рассылки ещё нет совсем — приглушённая композиция с надписью, а не пустое состояние: данные
    подключаются. Надпись зависит только от наличия листа: появится MAU — карточка покажет конверсию без правки вёрстки
  */
  const chosen = conversionMonth(period, rows);
  /* Срез другого месяца берётся тем же селектором с его границами: без селектора считать не по чему */
  const resolved = chosen && (!chosen.shifted || select) ? chosen : null;
  const pending = !context.audience?.length;
  block.element?.classList.toggle('card--conversion-pending', pending);
  if (pending) {
    block.setHead();
    block.setContent(pendingNode(compact));
    return;
  }
  /* Полного месяца нет — подпись без месяца: «от MAU за ноябрь» над «нет полного месяца» противоречила бы себе */
  block.setHead({ note: conversionNote(resolved?.month, resolved?.shifted) });
  const blocker = conversionBlocker(context, resolved?.month);
  if (blocker) {
    block.setState(EMPTY, CONVERSION_STATES[blocker]);
    return;
  }
  const { month, shifted } = resolved;
  const { segment } = conversionScope(state.filters, state);
  const audience = audienceFor(sheet, { channel: state.channel, segment, month: month.from.slice(0, 7) });
  const ratings = shifted ? select({ from: month.from, to: month.to }).rows : slice;
  const all = surveyConversion(ratings, audience, previousMonthBase(context, month, segment));
  /* Узкая карточка — оценки, 1–3 и «с ОС» от MAU: колонок три */
  const narrow = compact;
  const shown = narrow ? all.filter(({ key }) => !AUDIENCE_STEPS.has(key)) : all;
  const layout = element('div', narrow ? 'conversion conversion--compact' : 'conversion');
  const list = element('ol', 'conversion__steps');
  list.setAttribute('role', 'list');
  list.append(...shown.map((step) => stepNode(step, narrow)));
  const summary = summaryNode(all, narrow);
  if (summary) layout.append(summary);
  layout.append(beamNode(shown, narrow, { base: all[0].count }), list);
  block.setContent(layout);
}
