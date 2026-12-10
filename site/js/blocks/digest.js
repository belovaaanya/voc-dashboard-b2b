/*
  J-151: VOC-дайджест — месяц канала по макету заказчика, собранный из готовых частей дашборда: число со стрелкой
  динамики и кольцом плана — как в карточках метрик, линия полугода — sparkline, доли и урон по месяцам — пилюли
  тепловой карты антидрайверов, вклад триггеров — полосами. Расчёт — `../core/digest.js`. Месяц — из периода шапки.
*/
import { EMPTY } from '../shell/block.js';
import { delta } from '../components/delta.js';
import { emptyValue } from '../components/empty-value.js';
import { heatCell } from '../components/heat-cell.js';
import { statusPanel } from '../components/status-panel.js';
import { segmented } from '../components/segmented.js';
import { legendItem, legendList } from '../components/legend.js';
import { sparkline } from '../components/sparkline.js';
import { chartDomain } from '../core/chart-geometry.js';
import { clampToDomain, domainWithBand, sharedTrendDomain } from '../core/segment-trend.js';
import { colourScale } from '../core/antidrivers.js';
import { ROLE_AGREEMENT_DATE, STABILITY_PLAN, buildDigest, filledFrom, buildPlatforms, buildRoles, buildTriggers, defaultMonth, monthsOf } from '../core/digest.js';
import { latestDate } from '../core/dates.js';
import { element } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { MONTHS, bindShortWords, formatBucket, formatCount, formatInterval, formatImpact, formatRatings, formatShare, formatVoc, monthName, plural } from '../core/format.js';
import { roundDelta, roundImpact, roundVoc } from '../core/round.js';
import { MOBILE_CHANNEL } from '../core/dimensions.js';
import { MINIMUM_RATINGS } from '../core/sufficiency.js';
import { DELTA_SHAPES, GROWTH, countDeltaNode, countGroupNode, countNode, forecastLines, forecastNode, sufficiencyNode, leadNode, metaRowNode, planCaptionNode, pairNode, planDotNode, planToneValue, setPlanGlow, statusGlow, valueNode } from './metric-card.js';
import { ratingsForecast } from '../core/forecast.js';
import { valueDelta } from '../components/value-delta.js';
import { hoverTooltip } from '../components/hover-tooltip.js';
import { monthTitle } from '../components/month-picker.js';
import { roleAvatar } from '../components/role-avatar.js';
import { pageLink } from '../shell/page-link.js';
import { rolePageOf } from '../state/url-state.js';

const monthIndex = (month) => Number(month.slice(5, 7)) - 1;
const MONTHS_PREPOSITIONAL = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
export { monthTitle };
const monthShort = (month) => formatBucket(`${month}-01`, 'month');
const percent = (share) => (share === null || share === undefined ? '—' : formatShare(share * 100));
const vocText = (value) => (value === null ? '—' : formatVoc(roundVoc(value)));

/* Дайджест месяца считается один раз на отрисовку страницы: шесть блоков читают один результат */
const cache = new WeakMap();
function digestOf(context) {
  const rows = context.channelRows;
  const month = selectedMonth(context);
  const key = JSON.stringify([context.state.channel, month]);
  const saved = cache.get(rows);
  if (saved?.key === key && saved.reference === context.reference) return saved.digest;
  const digest = month ? buildDigest({ rows, month, reference: context.reference, channel: context.state.channel }) : null;
  cache.set(rows, { key, reference: context.reference, digest });
  return digest;
}

/*
  Месяц дайджеста — явный выбор «Месяц» в шапке страницы (`month` в URL, неделя 16–22.11; пересматривает J-176, где
  месяц брался из конца периода шапки и 01.04–30.06 молча давал «Май»). Старая ссылка без `month` — как раньше: месяц
  конца периода, если в нём есть оценки, иначе последний полный месяц
*/
export function selectedMonth(context) {
  const months = monthsOf(context.channelRows);
  return months.includes(context.state.month) ? context.state.month : periodMonth(context);
}

/* J-176: месяц конца периода шапки, если в нём есть оценки, иначе последний полный. Страница ролей живёт по
   периоду шапки — месяц, выбранный в дайджесте, на неё не переходит */
function periodMonth(context) {
  const fromPeriod = context.period?.to?.slice(0, 7);
  return monthsOf(context.channelRows).includes(fromPeriod) ? fromPeriod : defaultMonth(context.channelRows);
}

/** Выбор месяца для шапки страницы дайджеста: месяцы с оценками канала и выбранный. */
export function digestMonthControl(context, onChange) {
  return { value: selectedMonth(context), months: monthsOf(context.channelRows), onChange };
}

/* Линия полугода — sparkline карточек: VOC с поправкой с первого месяца с оценками; подпись — первый и последний месяц */
/*
  Линия полугода итога — с коридором плана месяца, как график VOC главной: полоса плана за линией, линия и точки
  красятся по зонам (выше — позитив, в коридоре — серая, ниже — негатив); подпись коридора — тихой строкой под линией
*/
/* У каждого месяца свой план (`planFor` по датам месяца, как график главной): коридор ступенькой, если план менялся */
function trendNode(trend, plan) {
  const points = trend.slice(filledFrom(trend.map(({ voc }) => voc)));
  const bands = points.map(({ plan: own }) => (own ? { min: own.min, max: own.max } : null));
  const wrap = element('div', 'digest-trend');
  const span = [...new Set([points[0].month, points.at(-1).month])].map(monthShort).join(' — ');
  wrap.append(sparkline(points.map(({ voc }) => voc), { tone: 'neutral', wide: true, label: vocText, glow: true, bands }),
    element('span', 'digest-caption', plan ? `${span} · План ${formatVoc(plan.min)}–${formatVoc(plan.max)}` : span));
  return wrap;
}

/* J-153: линия сегмента — недели, целиком покрывающие месяц, с первой недели с оценками; коридор плана канала полосой */
const dayMonth = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
function weeklyNode(weeks, plan) {
  const points = weeks.slice(filledFrom(weeks.map(({ voc }) => voc)));
  /* Линия недель забирает всю свободную высоту карточки сегмента (`fill`, как на плитках ролей): без пустоты над ней */
  const wrap = element('div', 'digest-trend digest-trend--fill digest-trend--segment');
  const band = plan ? { min: plan.min, max: plan.max } : null;
  /* Недели и план — в базе чисел под итогом страницы, а не подписью в каждой карточке */
  /* Под точками — даты начала недель, ролью оси: видно, что шаг — неделя */
  /* Коридор плана — зелёным градиентом, как у всех линий дайджеста (решение пользователя, 14.11) */
  wrap.append(sparkline(points.map(({ voc }) => voc), { tone: 'neutral', wide: true, fill: true, label: vocText, band, glow: true,
    axis: points.map(({ from }) => dayMonth(from)) }));
  return wrap;
}

/* J-153: антидрайверы ДКО — доля негатива или урон; живёт до закрытия страницы */
let dkoMetric = 'share';

/*
  Пилюля тепловой карты главной: ниже Q75 таблицы — только рамка, выше — заливка тем сильнее, чем ближе к Q95.
  И урон, и доля негатива — по шкале своих чисел (правка 17.11 вернула раскраску доли, снятую редизайном)
*/
function heatPill(text, highlight) {
  /* Нет значения — общий прочерк второстепенного цвета (emptyValue), а не белое тире ячейки */
  const content = text === null ? emptyValue() : element('span', 'heatmap-cell__value', text);
  return heatCell({ tone: 'bad', muted: highlight.muted, strength: highlight.muted ? null : highlight.strength, className: 'digest-pill', content });
}

function monthTable(months, rows) {
  const table = element('table', 'digest-table');
  /* Ширины колонок — из colgroup: при table-layout: fixed строка-подзаголовок на всю ширину не задаёт их сама */
  const columns = element('colgroup');
  columns.append(element('col', 'digest-table__name-col'), ...months.map(() => element('col')));
  table.append(columns);
  const head = element('tr');
  head.append(element('th', 'digest-table__name'), ...months.map((month) => element('th', null, MONTHS[monthIndex(month)])));
  const thead = element('thead');
  thead.append(head);
  const body = element('tbody');
  for (const { name, cells, className } of rows) {
    const row = element('tr', className ?? null);
    const title = element('th', 'digest-table__name', name);
    if (!cells.length) title.colSpan = months.length + 1;
    row.append(title);
    for (const cell of cells) {
      const td = element('td');
      td.append(cell);
      row.append(td);
    }
    body.append(row);
  }
  table.append(thead, body);
  return table;
}

/* Дайджест не сужается фильтрами — пустой блок советует другой месяц, а не «снимите фильтры» (неделя 16–22.11) */
const DIGEST_EMPTY = { title: 'Нет данных за этот месяц', detail: 'Выберите другой месяц в шапке.' };

function unavailable(block, texts) {
  block.setHead();
  block.setState(EMPTY, texts);
}

export function renderDigestSummary(block, context) {
  const digest = digestOf(context);
  /*
    Заголовок страницы — «VOC-дайджест» ролью --type-page-title (card--page-head), как «Главная» и «VOC ролей»: месяц и канал
    выбраны в контролах шапки прямо над ним и не повторяются (правка 17.11: повтор месяца слеплял контролы, заголовок и число)
  */
  block.setTitle('VOC-дайджест');
  if (!digest) return unavailable(block, DIGEST_EMPTY);
  block.setHead({ marker: planDotNode(digest.voc.voc, digest.voc.plan) });
  const content = element('div', 'digest-summary');

  const main = element('div', 'metric digest-summary__voc');
  main.append(pairNode(vocText(digest.voc.voc), leadNode(digest.voc.delta, { large: true, strong: true }), 'metric__value--big', { wrap: true }),
    metaRowNode(...(digest.voc.raw === null ? [] : [element('span', 'metric__meta', `${vocText(digest.voc.raw)} без учёта поправки на кэшбек`)]), planCaptionNode(digest.voc.plan)));

  /* J-176: оценки по месяцам — столбиками справа от числа, как урон стабильности, а не подписью строкой */
  const count = element('div', 'digest-summary__count');
  const figure = element('div', 'metric');
  /* Число и дельта — неразрывной парой (valueDelta): «+557» не уходит под число */
  /*
    Месяц ещё идёт (J-280, как карточки метрик главной): дельта к прошлому месяцу целиком — третьим серым и «?» с прогнозом
    по темпу; у столбика месяца — бледное контурное продолжение до прогноза и «≈N» под числом
  */
  const previousCount = digest.count.value - digest.count.delta;
  const forecast = ratingsForecast(digest.count.value, digest.period, previousCount);
  const change = forecast ? countDeltaNode(digest.count.value, previousCount, forecast) : leadNode(digest.count.delta, { shape: DELTA_SHAPES.count, growth: GROWTH.volume });
  figure.append(valueDelta(valueNode(formatCount(digest.count.value)), change),
    metaRowNode(element('span', 'metric__meta', `${plural(digest.count.value, ['оценка', 'оценки', 'оценок'])} за месяц`), forecastNode(digest.count.value, previousCount, digest.period)));
  count.append(figure, barsNode(digest.count.months.map(({ month, count: value }) => ({
    month, size: value, text: formatCount(value),
    ...(forecast && month === digest.month ? { forecast: forecast.forecast, forecastText: `≈${formatCount(Math.round(forecast.forecast))}` } : {}),
  })), ' digest-bars--count'));

  content.append(main, trendNode(digest.trend, digest.voc.plan), count);
  /* База чисел — одна на страницу, как у «VOC ролей»: не повторяется в каждой карточке сегмента */
  /* План уже стоит под VOC итога — в базе его не повторяем */
  const { from, to } = digest.weeks;
  const base = element('p', 'digest-caption digest-summary__base', `Дельты — к прошлому месяцу · сегменты по неделям ${dayMonth(from)} — ${dayMonth(to)}`);
  const wrap = element('div', 'digest-summary__wrap');
  wrap.append(content, base);
  block.setContent(wrap);
}

export const digestSegment = (index) => (block, context) => {
  const digest = digestOf(context);
  const segment = digest?.segments[index];
  block.setTitle(segment ? `VOC ${segment.code}` : 'Сегмент');
  if (!segment || !segment.count) return unavailable(block, DIGEST_EMPTY);
  block.setHead();
  const content = element('div', 'digest-segment');
  const numbers = element('div', 'metric digest-segment__numbers');
  /* Анатомия карточки сегмента главной: число с дельтой, под ним «N оценок» с дельтой одним узлом (countGroupNode) */
  numbers.append(pairNode(vocText(segment.voc), leadNode(segment.delta, { strong: true })),
    metaRowNode(countGroupNode(segment.count, segment.count - segment.countDelta, digest.period), forecastNode(segment.count, segment.count - segment.countDelta, digest.period)),
    ...(segment.raw !== null && roundVoc(segment.raw) !== roundVoc(segment.voc) ? [metaRowNode(element('span', 'metric__meta', `${vocText(segment.raw)} без поправки`))] : []));
  /* J-152: тезисов у сегментов пока нет — по просьбе заказчика; вывод считается и вернётся с архивом формулировок */
  const story = element('div', 'digest-segment__story');
  story.append(segment.spread ? spreadNode(segment.spread) : weeklyNode(segment.weekly, digest.voc.plan));
  content.append(numbers, story);
  block.setContent(content);
};

/* Мало оценок у сегмента мобильного канала (D-25): линия недель стояла бы на единицах оценок — показываем оценки 5…1 */
function spreadNode(spread) {
  const table = element('table', 'digest-table digest-spread');
  const head = element('tr');
  head.append(element('th', 'digest-table__name', 'Оценка'), element('th', null, 'Оценок'), element('th', null, 'Доля'));
  const thead = element('thead');
  thead.append(head);
  const body = element('tbody');
  for (const { score, count, share } of spread) {
    /* Оценка — рядом звёзд по её числу, как в отзыве; screen reader слышит «5 звёзд» */
    const name = element('th', 'digest-table__name');
    const stars = element('span', 'digest-spread__stars');
    for (let index = 0; index < score; index += 1) stars.append(icon('star', 'digest-spread__star'));
    stars.append(element('span', 'visually-hidden', `${score} ${plural(score, ['звезда', 'звезды', 'звёзд'])}`));
    name.append(stars);
    const row = element('tr', count ? null : 'digest-spread__row--zero');
    const shareCell = element('td');
    shareCell.append(share === null || share === undefined ? emptyValue() : percent(share));
    row.append(name, element('td', null, formatCount(count)), shareCell);
    body.append(row);
  }
  table.append(thead, body);
  const wrap = element('div', 'digest-trend');
  wrap.append(table, element('span', 'digest-caption', `Мало оценок (порог ${formatCount(MINIMUM_RATINGS)}) — оценки 5…1 вместо линии`));
  return wrap;
}

/*
  Горизонтальные полосы триггеров: строка «название · полоса · VOC триггера · вклад»; над списком — одна шапка колонок.
  Вклад — тоном направления (знак и группа дублируют цвет)
*/
function hbars(items, tone) {
  const list = element('ol', 'digest-hbars');
  for (const { name, size, voc: value, impact, hint } of items) {
    const row = element('li', `digest-hbars__row digest-hbars__row--${tone}`);
    const track = element('span', 'digest-hbars__track');
    const bar = element('span', 'digest-hbars__bar');
    bar.style.setProperty('--bar', String(Math.round(Math.min(1, size) * 100) / 100));
    track.append(bar);
    row.append(element('span', 'digest-hbars__name', name), track, element('span', 'digest-hbars__value', value),
      element('span', 'digest-hbars__value digest-hbars__impact', impact));
    if (hint) row.title = hint;
    /* Шапка колонок скрыта от screen reader — строка называет числа сама */
    row.setAttribute('aria-label', `${name}: VOC ${value}, вклад ${impact}`);
    list.append(row);
  }
  return list;
}

function hbarsHead() {
  const head = element('div', 'digest-hbars__row digest-hbars__head');
  head.setAttribute('aria-hidden', 'true');
  head.append(element('span', 'digest-hbars__name', 'Триггер'), element('span'), element('span', 'digest-hbars__value', 'VOC'),
    element('span', 'digest-hbars__value', 'Вклад'));
  return head;
}

export function renderDigestDko(block, context) {
  const digest = digestOf(context);
  block.setTitle('Категории негатива: антидрайверы');
  if (!digest?.groups.length) return unavailable(block, DIGEST_EMPTY);
  const damage = dkoMetric === 'damage';
  block.setHead({ controls: [segmented({
    label: 'Числа антидрайверов дайджеста',
    options: [{ value: 'damage', label: 'Урон', title: 'На сколько VOC был бы выше без этих жалоб, в пунктах VOC' }, { value: 'share', label: 'Доля', title: 'Доля негатива' }],
    selected: dkoMetric,
    onSelect: (value) => {
      dkoMetric = value;
      renderDigestDko(block, context);
    },
  })] });
  /* Подсветка — по силе показанного числа: шкала — максимум таблицы по модулю */
  const valuesOf = (category) => (damage ? category.damages : category.shares);
  /* Шкала — как у тепловой карты главной: Q75 / Q95 по всем числам карточки показанной метрики */
  const scale = colourScale(digest.groups.flatMap(({ categories }) => categories.flatMap((category) => valuesOf(category).filter((value) => value !== null).map(Math.abs))));
  const text = (value) => (value === null ? null : damage ? formatImpact(roundImpact(value)) : percent(value));
  /* Одна шапка месяцев на всю карточку: группа — строкой-подзаголовком, категории — под ней; пустая ячейка — тихий прочерк */
  const rows = digest.groups.flatMap((group) => [
    { name: `${damage ? formatImpact(roundImpact(group.damage)) : percent(group.share)} — ${group.name}`, className: 'digest-table__group', cells: [] },
    ...group.categories.map((category) => ({
      name: category.name,
      cells: valuesOf(category).map((value) => (value === null ? emptyValue() : heatPill(text(value), scale(Math.abs(value))))),
    })),
  ]);
  const content = element('div', 'digest-dko');
  content.append(monthTable(digest.months.table, rows));
  block.setContent(content);
}

/* Серые столбики по месяцам (J-152): высота — доля от наибольшего, число и месяц — под столбиком */
function barsNode(points, className = '') {
  const peak = Math.max(0.0001, ...points.map(({ size, forecast }) => Math.max(size, forecast ?? 0)));
  const bars = element('div', `digest-bars${className}`);
  for (const { month, size, text, forecast, forecastText } of points) {
    const item = element('div', 'digest-bars__item');
    const bar = element('span', 'digest-bars__bar');
    bar.style.setProperty('--bar', String(Math.round((size / peak) * 100) / 100));
    /*
      Незаконченный месяц: над реальной частью — бледное контурное продолжение до прогноза по темпу, «≈N» — над
      верхним краем контура (J-429). Подпись вне потока: колонка не выше соседних, низ столбика, число и месяц — на
      общих линиях с полными месяцами
    */
    const stack = forecast ? element('span', 'digest-bars__stack') : null;
    if (stack) {
      const ghost = element('span', 'digest-bars__ghost');
      ghost.style.setProperty('--bar', String(Math.round((Math.max(0, forecast - size) / peak) * 100) / 100));
      stack.append(element('span', 'digest-bars__forecast', forecastText), ghost, bar);
      stack.title = `${forecastText} к концу месяца, если темп сохранится`;
    }
    const value = element('span', 'digest-bars__value');
    value.append(text === null ? emptyValue() : text);
    item.append(stack ?? bar, value, element('span', 'digest-bars__month', monthShort(month)));
    bars.append(item);
  }
  return bars;
}

export function renderDigestStability(block, context) {
  const digest = digestOf(context);
  block.setTitle('Категории негатива: стабильность');
  const points = digest?.stability ?? [];
  /* Нет урона ни в одном месяце (данных нет или все нули) — пустое состояние карточки, а не ряд пустых столбиков */
  if (!points.some(({ damage }) => damage !== null && roundImpact(damage) !== 0)) return unavailable(block, DIGEST_EMPTY);
  const [previous, current] = points.slice(-2).map(({ damage }) => (damage === null ? null : roundImpact(damage)));
  const shift = current === null || previous === null ? null : current - previous;
  block.setHead({ note: shift === null ? null : leadNode(shift, { shape: { round: roundImpact, format: formatImpact } }) });
  /* «В октябре», а не «В октябрь»: месяц в предложном падеже */
  const month = MONTHS_PREPOSITIONAL[monthIndex(digest.month)];
  const headline = shift === null ? 'Урон сбоев и технических проблем по месяцам'
    : shift > 0 ? `В ${month} — снижение негативного влияния стабильности на VOC`
      : shift < 0 ? `В ${month} — рост негативного влияния стабильности на VOC` : 'Влияние стабильности на VOC без изменений';
  /* J-152: урон по месяцам — серыми столбиками, как на слайде заказчика: высота — модуль урона, число — под столбиком */
  /*
    План руководства (STABILITY_PLAN) — линией-порогом на шкале столбиков; шкала вмещает порог с запасом сверху.
    Столбик сильнее порога — тоном «ниже плана», и это продублировано числом под ним
  */
  const scale = Math.max(Math.abs(STABILITY_PLAN), ...points.map(({ damage }) => Math.abs(damage ?? 0))) * 1.15;
  const bars = element('div', 'digest-bars digest-bars--plan');
  bars.style.setProperty('--plan', String(Math.round((Math.abs(STABILITY_PLAN) / scale) * 1000) / 1000));
  for (const { month: key, damage } of points) {
    const below = damage !== null && roundImpact(damage) < STABILITY_PLAN;
    const item = element('div', below ? 'digest-bars__item digest-bars__item--below' : 'digest-bars__item');
    const track = element('span', 'digest-bars__track');
    const bar = element('span', 'digest-bars__bar');
    bar.style.setProperty('--bar', String(Math.round((Math.abs(damage ?? 0) / scale) * 1000) / 1000));
    track.append(bar, element('span', 'digest-bars__plan'));
    const value = element('span', 'digest-bars__value');
    value.append(damage === null ? emptyValue() : formatImpact(roundImpact(damage)));
    item.append(track, value, element('span', 'digest-bars__month', monthShort(key)));
    bars.append(item);
  }
  const content = element('div', 'digest-stability');
  content.append(element('p', 'digest-headline', headline),
    element('p', 'digest-caption digest-stability__plan', `Линия — план: урон не сильнее ${formatImpact(STABILITY_PLAN)}`), bars,
    element('p', 'digest-caption', 'Урон группы «Сбои / тех. проблемы», в пунктах VOC'));
  block.setContent(content);
}

/*
  Триггеры: драйверы и антидрайверы месяца — вклад триггера в изменение VOC с поправкой к прошлому месяцу (D-10, та же
  методика, что у «Главного вывода»): пять сильнейших вверх и пять вниз, полосой от нуля в свою сторону, как на слайде
  «Влияние сценариев»
*/
export function renderDigestTriggers(block, context) {
  const digest = digestOf(context);
  block.setTitle('Триггеры: драйверы и антидрайверы');
  if (!digest) return unavailable(block, DIGEST_EMPTY);
  const triggers = buildTriggers({ rows: context.channelRows, month: digest.month, reference: context.reference, label: context.label });
  if (!triggers.drivers.length && !triggers.antidrivers.length) return unavailable(block, DIGEST_EMPTY);
  block.setHead();
  const peak = Math.max(0.0001, ...[...triggers.drivers, ...triggers.antidrivers].map(({ impact }) => Math.abs(impact)));
  const content = element('div', 'digest-triggers');
  /* Изменение VOC, которое раскладывают вклады, — словами, а не голой дельтой со стрелкой в шапке */
  const change = triggers.delta === null ? null : roundDelta(triggers.delta);
  if (change !== null) {
    const text = change > 0 ? `VOC вырос на ${formatVoc(change)} к прошлому месяцу`
      : change < 0 ? `VOC снизился на ${formatVoc(-change)} к прошлому месяцу` : 'VOC не изменился к прошлому месяцу';
    content.append(element('p', 'digest-headline', text));
  }
  content.append(hbarsHead());
  /* Направление группы — словом и стрелкой-иконкой (цвет только дублирует): «Подняли VOC» / «Снизили VOC» */
  /*
    Одна шкала сверху вниз — от самого большого плюса к самому большому минусу: «Подняли» — сильнейший сверху,
    «Снизили» — наоборот, сильнейший снизу (решение пользователя: так привычнее продактам)
  */
  for (const [title, items, tone, arrow] of [['Подняли VOC', triggers.drivers, 'up', 'trend-up'], ['Снизили VOC', [...triggers.antidrivers].reverse(), 'down', 'trend-down']]) {
    if (!items.length) continue;
    const section = element('section', 'digest-triggers__group');
    const heading = element('h4', `digest-subhead digest-subhead--${tone}`, title);
    heading.append(icon(arrow, 'digest-subhead__icon'));
    section.append(heading);
    const list = hbars(items.map((item) => ({
      name: item.name, size: Math.abs(item.impact) / peak, voc: vocText(item.voc), impact: formatImpact(roundImpact(item.impact)),
      hint: `${item.name}: VOC ${vocText(item.voc)}, ${formatRatings(item.ratings)}`,
    })), tone);
    section.append(list);
    content.append(section);
  }
  content.append(element('p', 'digest-caption', 'VOC — с поправкой за месяц. Вклад — на сколько триггер сдвинул VOC к прошлому месяцу, в пунктах VOC; вклады всех триггеров в сумме дают изменение VOC'));
  block.setContent(content);
}

/* iOS и Android мобильного канала — две широкие линии полугода на одной шкале, с коридором плана месяца */
export function renderDigestPlatforms(block, context) {
  const digest = digestOf(context);
  block.setTitle('iOS / Android');
  /* Карточка есть только у мобильного канала: у других каналов ОС в выгрузке нет, пустая карточка не нужна */
  block.element.hidden = context.state.channel !== MOBILE_CHANNEL;
  if (!digest || block.element.hidden) return unavailable(block, DIGEST_EMPTY);
  const detail = buildPlatforms({ rows: context.channelRows, month: digest.month, reference: context.reference });
  const points = detail.platforms.flatMap(({ months }) => months);
  if (!points.some(({ voc: value }) => value !== null)) return unavailable(block, DIGEST_EMPTY);
  block.setHead();
  const plan = digest.voc.plan;
  const band = plan ? { min: plan.min, max: plan.max } : null;
  const start = filledFrom(...detail.platforms.map(({ months }) => months.map(({ voc: value }) => value)));
  const months = detail.months.slice(start);
  const series = detail.platforms.map(({ months: values }) => values.slice(start).map(({ voc: value }) => value));
  const domain = chartDomain(series.flat().map((value) => ({ voc: value })), [], band);
  /*
    Обе ОС — на одном графике, потому что их сравнивают: одна шкала, две линии своих тонов (iOS — серая, Android —
    фиолетовая; зелёный на дашборде значит «хорошо»), коридор плана полосой за ними. Значения месяца — в легенде
  */
  const content = element('div', 'digest-platforms');
  /* Тезиса «iOS выше Android на …» нет: значения месяца уже в легенде (решение пользователя) */
  const [ios, android] = detail.platforms;
  const tones = { [ios.code]: 'neutral', [android.code]: 'purple' };
  const legendText = (platform) => {
    const last = platform.months.at(-1);
    return `${platform.name} · ${vocText(last.voc)} · ${formatRatings(last.count)}${last.count && last.count < MINIMUM_RATINGS ? ', мало' : ''}`;
  };
  content.append(legendList([
    ...detail.platforms.map((platform) => legendItem(legendText(platform), tones[platform.code], 'line')),
    ...(band ? [legendItem(`План ${formatVoc(plan.min)}–${formatVoc(plan.max)}`, 'plan', 'band')] : []),
  ], 'digest-platforms__legend'));
  /* Подпись нижней линии месяца — под точкой, чтобы подписи двух линий не сталкивались */
  const rounded = series.map((values) => values.map((value) => (value === null ? null : roundVoc(value))));
  const below = (own, index) => {
    const other = rounded[1 - own][index];
    return other !== null && rounded[own][index] < other;
  };
  const label = (own) => (value, index) => {
    if (value === null) return null;
    return own === 1 && rounded[0][index] === rounded[1][index] ? null : vocText(value);
  };
  const chart = element('div', 'digest-platforms__chart');
  chart.append(...detail.platforms.map((platform, index) => sparkline(series[index],
    { tone: tones[platform.code], wide: true, fill: true, domain, band: index === 0 ? band : null, zones: false, glow: true,
      label: label(index), labelBelow: (point) => below(index, point), axis: months.map(monthShort) })));
  /* Подписи «VOC с поправкой» нет: карточка показывает тот же VOC, что весь дашборд */
  content.append(chart);
  block.setContent(content);
}

/*
  VOC ролей — шапка страницы (канал, месяц, база чисел, шаг линии) и плитки четырёх ролей сеткой 2×2. Части — те же,
  что у сегментов дайджеста. Слотов ролей — `ROLE_SLOTS`
*/
const rolesCache = new WeakMap();
/* J-168: месяц ролей — месяц конца периода шапки: своего выбора месяца у страницы нет */
/*
  J-174: из фильтров шапки страница ролей учитывает только сегмент (ММБ / СБ / КИБ) и ОС (iOS / Android у АБМ):
  плитки, линии, проблемы, строка других ролей и прогноз — по выбранным; план — канала, как у карточек сегментов главной
*/
const ROLE_FILTERS = ['segment', 'os'];
const filteredRowsCache = new WeakMap();
function roleFilters(context) {
  return ROLE_FILTERS.map((key) => ({ key, selected: context.state.filters?.[key] ?? [], dimension: context.dimensions?.find((item) => item.key === key) }))
    .filter(({ selected, dimension }) => selected.length && dimension);
}

function roleRows(context) {
  const active = roleFilters(context);
  if (!active.length) return context.channelRows;
  const key = JSON.stringify(active.map(({ key: name, selected }) => [name, selected]));
  const saved = filteredRowsCache.get(context.channelRows);
  if (saved?.key === key) return saved.rows;
  const rows = context.channelRows.filter((row) => active.every(({ dimension, selected }) => dimension.values(row, context.reference).some((value) => selected.includes(value))));
  filteredRowsCache.set(context.channelRows, { key, rows });
  return rows;
}

function rolesOf(context) {
  const rows = roleRows(context);
  const month = periodMonth(context);
  if (!month) return null;
  const includeCashback = context.state.includeCashback !== false;
  const key = JSON.stringify([context.state.channel, month, includeCashback]);
  const saved = rolesCache.get(rows);
  if (saved?.key === key && saved.reference === context.reference) return saved.roles;
  /* Границы выгрузки — по всему каналу: фильтры страницы не делают месяц «незаконченным» */
  const dataRange = { to: latestDate(context.channelRows) };
  const roles = buildRoles({ rows, month, reference: context.reference, channel: context.state.channel, label: context.label, dataRange, includeCashback });
  rolesCache.set(rows, { key, reference: context.reference, roles });
  return roles;
}

/*
  Шаг линии ролей — недели месяца или месяцы полугода; переключатель в шапке страницы, выбор живёт до закрытия
  страницы, как «Урон / Доля» ДКО. Переключение перерисовывает шапку и все плитки ролей
*/
const ROLE_SCALES = [
  { value: 'weeks', label: 'Недели', title: 'VOC по неделям выбранного месяца' },
  { value: 'months', label: 'Месяцы', title: 'VOC по месяцам: полгода по выбранный месяц' },
];
let roleScale = 'weeks';
const roleTiles = new Map();

function planText(plan) {
  return plan ? ` · план ${formatVoc(plan.min)}–${formatVoc(plan.max)}` : '';
}

/*
  Оценки ролей вне четырёх плиток (J-197 их не показывает) — тихой строкой внизу страницы: сколько их всего и у каких ролей
  больше всего, только числа. Все оценки месяца у четырёх ролей — карточки нет
*/
export function renderOtherRoles(block, context) {
  const others = rolesOf(context)?.others;
  block.element.hidden = !others?.total;
  /* Скрытая карточка не остаётся в загрузке: каркас ждёт, пока страница дорисуется */
  if (!others?.total) return block.setContent(element('p', 'roles-others'));
  block.setTitle('Другие роли');
  block.setHead();
  const list = others.top.map(({ role, count }) => `${role} — ${formatCount(count)}`).join(', ');
  const rest = others.roles > others.top.length ? ` и ещё ${others.roles - others.top.length}` : '';
  block.setContent(element('p', 'roles-others', bindShortWords(`Ещё ${formatRatings(others.total)} у других ролей: ${list}${rest}`)));
}

export function renderRoles(block, context) {
  const data = rolesOf(context);
  /* Заголовок: «VOC ролей · канал · сегмент · ОС · месяц» — выбранные фильтры страницы по порядку */
  /* Сегмент и ОС — кодами, как в чипе шапки («КИБ», «iOS»): полное имя сегмента переносило заголовок на две строки */
  const name = [context.label('channel', context.state.channel), ...roleFilters(context).map(({ selected }) => selected.join(', '))].join(' · ');
  block.setTitle(data ? `VOC ролей · ${name} · ${monthTitle(data.month)}` : `VOC ролей · ${name}`);
  if (!data?.roles.length) return unavailable(block);
  block.setHead({ controls: [segmented({
    label: 'Шаг линии ролей',
    options: ROLE_SCALES,
    selected: roleScale,
    onSelect: (value) => {
      roleScale = value;
      renderRoles(block, context);
      for (const [index, tile] of roleTiles) if (tile.block.element.isConnected) digestRole(index)(tile.block, tile.context);
    },
  })] });
  const start = roleStart(data);
  const span = roleScale === 'months'
    ? `месяцы ${[...new Set([data.months[start], data.months.at(-1)])].map(monthShort).join(' — ')}`
    : `${weekWindowCaption(data.weekWindow)} ${dayMonth(data.roles[0].weekly[start].from)} — ${dayMonth(data.weeks.to)}`;
  block.setContent(element('p', 'digest-caption roles-caption', bindShortWords(`Дельты — к прошлому месяцу · ${span}${planText(data.plan)}`)));
}

/*
  J-172: дельты нет, потому что в прошлом месяце нет оценок, — прочерк с пояснением, а не пустое место. Прочерк — общий
  компонент «нет значения» (emptyValue): один вид на всех страницах; стрелка ↗ / ↘ у дельт — из общего delta()
*/
const NO_PREVIOUS = 'в прошлом месяце оценок нет — сравнить не с чем';
const sentence = (text) => `${text[0].toUpperCase()}${text.slice(1)}`;

function roleLead(value, hasPrevious, options, reason = NO_PREVIOUS) {
  if (hasPrevious) return leadNode(value, options);
  const dash = emptyValue(reason);
  dash.classList.add('metric__lead');
  dash.title = sentence(reason);
  return dash;
}

/* Итог месяца роли — подпись, название и значение; нет сравнения или вклада — общий прочерк с причиной */
function highlightTile(title, item, value, hint) {
  const tile = element('div', 'role-card__highlight');
  tile.append(element('span', 'role-card__highlight-title', title));
  tile.title = sentence(hint);
  if (!item) {
    tile.append(emptyValue(hint));
    return tile;
  }
  tile.append(element('span', 'role-card__highlight-name', bindShortWords(item.name)), value);
  return tile;
}

function roleHighlights(role) {
  const list = element('div', 'role-card__highlights');
  const { dko, antidriver, driver } = role;
  const share = element('span', 'role-card__highlight-value');
  if (dko) share.append(percent(dko.share), ' ', roleLead(dko.delta === null ? null : dko.delta * 100, dko.delta !== null, { shape: DELTA_SHAPES.share, growth: GROWTH.bad },
    role.previousCount ? 'в прошлом месяце нет размеченного негатива — сравнить не с чем' : NO_PREVIOUS));
  const impact = (item) => {
    const value = element('span', 'role-card__highlight-value');
    if (item) value.append(delta({ text: formatImpact(roundImpact(item.impact)), direction: item.impact < 0 ? 'down' : 'up', className: 'metric__lead' }));
    return value;
  };
  const triggerHint = (item, missing) => (item ? `${item.name}: вклад ${formatImpact(roundImpact(item.impact))} в изменение VOC к прошлому месяцу; ${item.ratings ? `VOC ${vocText(item.voc)}, ${formatRatings(item.ratings)}` : 'в этом месяце оценок нет'}` : missing);
  const noChange = role.previousCount ? 'нет триггера, который сдвинул VOC в эту сторону' : NO_PREVIOUS;
  list.append(
    highlightTile('Категория негатива', dko, share, dko ? `${dko.name}: ${percent(dko.share)} негатива роли за месяц` : 'нет негатива с понятной категорией: «Прочее» и технические не считаются'),
    highlightTile('Тянет вниз', antidriver, impact(antidriver), triggerHint(antidriver, noChange)),
    highlightTile('Тянет вверх', driver, impact(driver), triggerHint(driver, noChange)),
  );
  return list;
}

/* Роль с особым правилом (Фин.эксперт, Альфа-Босс АБМ) — дата договорённости видна строкой: сейчас считаем так */
const agreementLine = () => element('span', 'role-card__agreement', `Договорённость от ${ROLE_AGREEMENT_DATE}`);

/* Правило подсчёта роли — видимой подписью под названием; дата договорённости — строкой (`agreement`) или в подсказке */
export function ruleCaption(rule, { agreement = false } = {}) {
  const caption = element('span', 'role-card__rule', bindShortWords(rule.map((phrase) => phrase.join(' ')).join('. ')));
  if (agreement) caption.append(agreementLine());
  else caption.title = `Договорённость от ${ROLE_AGREEMENT_DATE}`;
  return caption;
}

/* Подпись под названием плитки: у `external` правила нет — про Куб сказано в плитке, остаётся только дата */
const roleNote = (role) => {
  if (role.external) return agreementLine();
  return role.rule ? ruleCaption(role.rule, { agreement: role.special }) : null;
};

/* Незаконченный месяц: окно сдвинуто к последней дате с оценками — «последние 5 недель», иначе «недели» */
const weekWindowCaption = ({ count, shifted }) => (shifted ? `последние ${count} ${plural(count, ['неделя', 'недели', 'недель'])}` : 'недели');

const roleSeries = (role) => (roleScale === 'months' ? role.monthly : role.weekly);
/* Плитки ролей — одной шкалой: линии и подпись страницы — с первой точки, где оценки есть хотя бы у одной роли */
const roleStart = (data) => filledFrom(...data.roles.map((role) => roleSeries(role).map(({ voc }) => voc)));

/*
  Общая шкала Y четырёх плиток (решение пользователя, как мини-тренды сегментов на главной — sharedTrendDomain): размахи
  ролей сравнимы. Диапазон — по ролям без «Мало оценок» (D-25), если таких нет — по всем; размах не меньше 0,10.
  Шкала включает коридор плана целиком: при шаге «Месяцы» точки сглажены и бывают все выше плана — раньше коридор
  тогда выпадал за шкалу и не рисовался
*/
const roleDomain = (data) => {
  const start = roleStart(data);
  const domain = sharedTrendDomain(data.roles.map((role) => ({ values: roleSeries(role).slice(start).map(({ voc }) => voc), sufficient: role.sufficient })));
  return domainWithBand(domain, data.plan);
};

/* Подсказка точки линии роли: шаг, VOC и число оценок (просьба продакта: сколько оценок за точкой) */
export function rolePointTitle(point, months) {
  const name = monthName(`${point.month}-01`);
  const step = months ? `${name[0].toUpperCase()}${name.slice(1)} ${point.month.slice(0, 4)}` : formatInterval({ from: point.from, to: point.to });
  if (!point.count) return `${step}: нет оценок`;
  return `${step}: VOC ${vocText(point.voc)}, ${formatRatings(point.count)}`;
}

/* Линия роли: недели месяца или месяцы полугода с общей для плиток первой точки и общей шкалой; план — в подписи */
function roleTrend(role, data) {
  const months = roleScale === 'months';
  const points = roleSeries(role).slice(roleStart(data));
  const values = points.map(({ voc }) => voc);
  const domain = roleDomain(data);
  const band = data.plan ? { min: data.plan.min, max: data.plan.max } : null;
  const wrap = element('div', 'digest-trend digest-trend--fill');
  wrap.title = `VOC ${months ? 'по месяцам' : 'по неделям'}${data.plan ? `; полоса — план ${formatVoc(data.plan.min)}–${formatVoc(data.plan.max)}` : ''}`;
  /* Точки роли с малой выборкой за краем общей шкалы прижаты к краю (clampToDomain), подписи — настоящие значения */
  wrap.append(sparkline(clampToDomain(values, domain), { tone: 'neutral', wide: true, fill: true, label: (_value, index) => vocText(values[index]), band, planFill: true,
    ...(domain ? { domain } : {}), axis: points.map((point) => (months ? monthShort(point.month) : dayMonth(point.from))),
    pointTitle: (index) => rolePointTitle(points[index], months) }));
  return wrap;
}

/* Фразы подсказки — строками не шире подсказки; доступное имя читает каждую фразу целиком */
const FEEDBACK_HINT = [
  ['Входят: комментарий клиента или обзвон', 'с установленной причиной снижения'],
  ['Не входят: недозвон и отказ от ОС', 'без комментария'],
];

/*
  Строка под числом — одна: «N оценок ⚠ ±N · N с ОС» (решение пользователя: две строки и три значка — нагромождение).
  Значки — те же, что у карточек сегментов: пометка малой выборки (D-25) — сразу после «N оценок»; «?» — у дельты VOC
  (`roleHint`). «· N с ОС» переносится целиком
*/
function roleMetaRow(role, data, hasPrevious) {
  const { feedback } = role;
  const warning = sufficiencyNode(role.ratings, { focusable: true });
  const count = hasPrevious ? countGroupNode(role.count, role.previousCount, data.period) : null;
  /* Пометка — сразу за «N оценок», перед дельтой: внутри пары числа и дельты оценок */
  if (warning && count) count.firstElementChild.after(warning);
  const withFeedback = element('span', 'metric__meta role-card__feedback');
  if (feedback.count === null) withFeedback.append(emptyValue('признак не вычислен'), bindShortWords(' с ОС'));
  else withFeedback.append(bindShortWords(`${formatCount(feedback.count)} с ОС`));
  return metaRowNode(...(count ? [count] : [countNode(role.count), warning, roleLead(null, false)]), withFeedback);
}

/*
  «?» у дельты VOC — общий знак подсказки карточек сегментов (`metric__forecast`): прогноз незаконченного месяца,
  «N с ОС — X % от оценок 1–3» и что входит в «с ОС». Фразы — строками не шире подсказки, доступное имя читает их целиком
*/
function roleHint(role, data, hasPrevious) {
  const { feedback } = role;
  const forecast = hasPrevious ? forecastLines(role.count, role.previousCount, data.period) : null;
  const phrases = [
    ...(forecast ? [['Период не закончен'], forecast] : []),
    [feedback.count === null ? 'С ОС — признак не вычислен'
      : feedback.share === null ? `${formatCount(feedback.count)} с ОС — оценок 1–3 нет`
        : `${formatCount(feedback.count)} с ОС — ${formatShare(feedback.share)} от оценок 1–3`],
    ...FEEDBACK_HINT,
  ];
  /* Общий знак «?» карточек — иконка `help` того же стиля, что «!» пометки выборки */
  const hint = element('span', 'metric__forecast');
  hint.append(icon('help', 'metric__forecast-icon'));
  hint.setAttribute('role', 'img');
  hint.setAttribute('aria-label', phrases.map((phrase) => phrase.join(' ')).join('. '));
  hint.setAttribute('tabindex', '0');
  hoverTooltip(hint, phrases.flat());
  return hint;
}

/*
  Запятая крупного VOC плитки (встреча 9.12): на 72 px у гарнитуры она длинная и разрывает число — своим узким знаком.
  Текст и доступное имя — те же «4,91»: формат ru-RU (D-20) не меняется
*/
function narrowComma(pair) {
  const number = pair.querySelector('.metric__value');
  const [whole, fraction] = number?.textContent.split(',') ?? [];
  if (fraction !== undefined) number.replaceChildren(whole, element('span', 'role-card__comma', ','), fraction);
  return pair;
}

/*
  Плитка роли: слева шапка карточки — портрет, название роли и правило подсчёта (шапка одна на все карточки — C-02), внизу
  VOC цветом плана с дельтой и оценки; через разделитель справа с самого верха — линия VOC с коридором плана и три
  итога месяца
*/
export const digestRole = (index) => (block, context) => {
  const data = rolesOf(context);
  const role = data?.roles[index];
  block.element.hidden = !role;
  /* Свечение по плану — как у карточек сегментов (тот же уровень, «Мало оценок» — без); пустая роль и Куб — без */
  setPlanGlow(block, role?.count ? statusGlow(role.voc, data.plan, role.ratings) : null);
  if (!role) return;
  roleTiles.set(index, { block, context });
  /* Слайд пользователя: портрет — в шапке перед названием, правило подсчёта (договорённость 19.11) — подписью под ним */
  /* Портрет и название ведут на страницу роли (встреча 9.12); портрет — та же ссылка, без второй остановки Tab */
  const page = rolePageOf(role.role);
  const link = (className) => (page ? pageLink(page, className, { onNavigate: context.navigate }) : null);
  block.setTitle(role.role, null, { link: link('role-card__link') });
  const portrait = link('role-card__portrait-link');
  if (portrait) {
    portrait.tabIndex = -1;
    portrait.setAttribute('aria-hidden', 'true');
    portrait.append(roleAvatar(role.role));
  }
  block.setHead({ marker: portrait ?? roleAvatar(role.role), note: roleNote(role) });
  const lead = element('div', 'role-card__lead');
  const content = element('div', 'role-card');
  if (!role.count) {
    /* Пустая роль — сразу под шапкой: место надписи не зависит от высоты соседней плитки в строке */
    lead.classList.add('role-card__lead--empty');
    /* Альфа-Босс АБМ считается в Кубе: чисел нет не потому, что не было оценок */
    lead.append(statusPanel('role-card__none', role.external
      ? { title: 'Данные — в Кубе', detail: 'МП Альфа-Босс', look: 'quiet' }
      : { title: 'Нет оценок за месяц', look: 'quiet' }));
    content.append(lead);
    block.setContent(content);
    return;
  }
  /* J-163, J-165: VOC — крупным числом 72 px с дельтой справа; оценки — мелкой строкой под ним */
  const vocFigure = element('div', 'metric');
  const hasPrevious = role.countDelta !== null;
  /* Дельта VOC и «?» — общей группой пары числа (`pairNode({ hint })`), как у карточек сегментов */
  const pair = narrowComma(pairNode(vocText(role.voc), roleLead(role.delta, hasPrevious, { strong: true }), undefined, { hint: roleHint(role, data, hasPrevious) }));
  vocFigure.append(planToneValue(pair, role.voc, data.plan),
    /* Оценки с дельтой — общей парой карточек метрик (J-280); без прошлого месяца — прочерк (J-172) */
    roleMetaRow(role, data, hasPrevious));
  lead.append(vocFigure);
  const side = element('div', 'role-card__side');
  /* Подписи «По неделям · план» над линией нет: шаг и план — в шапке страницы, план ещё и в подсказке линии */
  side.append(roleTrend(role, data), roleHighlights(role));
  content.append(lead, side);
  block.setContent(content);
};
