/*
  J-151: VOC-дайджест — месяц канала по макету заказчика, собранный из готовых частей дашборда: число со стрелкой
  динамики и кольцом плана — как в карточках метрик, линия полугода — sparkline, доли и урон по месяцам — пилюли
  тепловой карты антидрайверов, влияние продуктов — полосами. Расчёт — `../core/digest.js`.
*/
import { EMPTY } from '../shell/block.js';
import { emptyValue } from '../components/empty-value.js';
import { heatCell } from '../components/heat-cell.js';
import { statusPanel } from '../components/status-panel.js';
import { segmented } from '../components/segmented.js';
import { legendItem, legendList } from '../components/legend.js';
import { sparkline } from '../components/sparkline.js';
import { chartDomain } from '../core/chart-geometry.js';
import { clampToDomain, domainWithBand, sharedTrendDomain } from '../core/segment-trend.js';
import { ROLE_AGREEMENT_DATE, SHOWN_GROUPS, STABILITY_PLAN, buildDigest, collidingLabels, filledFrom, buildPlatforms, buildProducts, buildRoles, defaultMonth, labelledPoints, monthsOf, shareScale, TINT_HOT, trendLabelSides, weekLabelSide } from '../core/digest.js';
import { latestDate } from '../core/dates.js';
import { element, overflowTitle } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { MONTHS, bindShortWords, formatBucket, formatCount, formatInterval, formatImpact, formatMonth, formatRatings, formatShare, formatVoc, monthName, plural } from '../core/format.js';
import { roundImpact, roundVoc } from '../core/round.js';
import { MOBILE_CHANNEL } from '../core/dimensions.js';
import { MINIMUM_RATINGS } from '../core/sufficiency.js';
import { FEW_RATINGS_NOTE, fewRatingsMark } from '../components/few-ratings.js';
import { DELTA_SHAPES, GROWTH, countDeltaNode, countGroupNode, countNode, forecastLines, forecastNode, sufficiencyNode, leadNode, metaRowNode, planCaptionNode, pairNode, planToneValue, setPlanGlow, statusGlow, valueNode } from './metric-card.js';
import { ratingsForecast } from '../core/forecast.js';
import { valueDelta } from '../components/value-delta.js';
import { hoverTooltip } from '../components/hover-tooltip.js';
import { ruleHint } from '../components/rule-hint.js';
import { blockShown } from '../core/features.js';
import { VOC_21 } from '../core/voc-weighted.js';
import { spansYears } from '../core/timeseries.js';
import { monthTitle } from '../components/month-picker.js';
import { roleAvatar } from '../components/role-avatar.js';
import { pageLink } from '../shell/page-link.js';
import { HOME_PAGE, rolePageOf } from '../state/url-state.js';

const monthIndex = (month) => Number(month.slice(5, 7)) - 1;
export { monthTitle };
const monthShort = (month) => formatBucket(`${month}-01`, 'month');
/* Подпись месяца в дайджесте — без года: год назван в выборе месяца */
const monthLabel = (month) => MONTHS[monthIndex(month)];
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

/* iOS — тихая серая (линия канала ярче и толще), Android — сине-фиолетовая: зелёный и красный значат «выше» и «ниже плана» */
const PLATFORM_TONES = ['dim', 'indigo'];

/* Подсказки точек доступны только указателю — те же значения текстом для screen reader */
const pointsSummary = (points, pointTitle) => element('p', 'visually-hidden', points.map((_point, index) => pointTitle(index)).join('; '));

/*
  Линия полугода итога: у каждого месяца свой коридор плана (`planFor` по датам месяца), точки красятся по своему.
  У мобильного канала на той же сцене — iOS и Android, как на ежемесячном слайде: их сравнивают с каналом и между собой
*/
function trendNode(digest, platforms) {
  const all = [digest.trend, ...platforms.map(({ months }) => months)];
  const start = filledFrom(...all.map((months) => months.map(({ voc }) => voc)));
  const [points, ...platformPoints] = all.map((months) => months.slice(start));
  const months = points.map(({ month }) => month);
  const bands = points.map(({ plan }) => (plan ? { min: plan.min, max: plan.max } : null));
  const values = [...all.flat().map(({ voc }) => voc), ...bands.flatMap((band) => (band ? [band.min, band.max] : []))];
  const domain = chartDomain(values.map((voc) => ({ voc })));
  const sides = points.map(({ voc }, index) => trendLabelSides({ channel: voc, platforms: platformPoints.map((list) => list[index].voc), domain }));
  const pointTitle = (index) => [`${monthTitle(months[index])}: VOC ${vocText(points[index].voc)}`,
    ...platforms.map(({ name }, own) => `${name} ${vocText(platformPoints[own][index].voc)}, ${formatRatings(platformPoints[own][index].count)}`)].join(' · ');
  const line = (list, options) => sparkline(list.map(({ voc }) => voc), { wide: true, fill: true, glow: true, domain, axis: months.map(monthLabel), ...options });
  const wrap = element('div', `digest-trend digest-trend--fill${platforms.length ? ' digest-trend--platforms' : ''}`);
  const chart = element('div', 'digest-trend__chart');
  /* Канал — верхним слоем */
  chart.append(...platformPoints.map((list, own) => line(list, { tone: PLATFORM_TONES[own], zones: false,
    label: (value, index) => (sides[index].platforms[own] ? vocText(value) : null), labelBelow: (index) => sides[index].platforms[own] === 'below' })),
    line(points, { tone: platforms.length ? 'strong' : 'neutral', bands, pointTitle, label: vocText, labelBelow: (index) => sides[index].channel === 'below' }));
  if (platforms.length) wrap.append(platformLegend(digest, platforms, bands));
  wrap.append(chart, pointsSummary(points, pointTitle));
  return wrap;
}

function platformLegend(digest, platforms, bands) {
  const text = ({ name, months }) => {
    const last = months.at(-1);
    if (last.voc === null) return `${name} · нет данных`;
    return `${name}${last.count && last.count < MINIMUM_RATINGS ? ', мало оценок' : ''}`;
  };
  /* Цвет по зонам у линии — только когда план полугода один (sparkline); при разных планах она своего тона */
  const zoned = bands.some(Boolean) && new Set(bands.filter(Boolean).map(({ min, max }) => `${min}:${max}`)).size === 1;
  return legendList([
    zoned ? legendItem(digest.channel, null, 'zones') : legendItem(digest.channel, 'strong', 'line'),
    ...platforms.map((platform, own) => legendItem(text(platform), PLATFORM_TONES[own], 'line')),
  ], 'digest-trend__legend');
}

/* J-153: линия сегмента — недели, целиком покрывающие месяц, с первой недели с оценками; коридор плана канала полосой */
const dayMonth = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
function weeklyNode(weeks, plan) {
  const points = weeks.slice(filledFrom(weeks.map(({ voc }) => voc)));
  /* Линия недель забирает всю свободную высоту карточки сегмента (`fill`, как на плитках ролей): без пустоты над ней */
  const wrap = element('div', 'digest-trend digest-trend--fill digest-trend--segment');
  const band = plan ? { min: plan.min, max: plan.max } : null;
  /* Под точками — даты начала недель: в узкой карточке — через одну, последняя подписана всегда */
  const tick = ({ from }, index) => (points.length > 4 && (points.length - 1 - index) % 2 ? '' : dayMonth(from));
  const values = points.map(({ voc }) => voc);
  const below = (index) => values[index] !== null && weekLabelSide(values, index) === 'below';
  const pointTitle = (index) => `${formatInterval(points[index])}: VOC ${vocText(points[index].voc)}`;
  /* Коридор плана — зелёным градиентом, как у всех линий дайджеста (решение пользователя, 14.11) */
  wrap.append(sparkline(values, { tone: 'neutral', wide: true, fill: true, band, glow: true,
    label: vocText,
    ...(values.some((_value, index) => below(index)) ? { labelBelow: below } : {}), axis: points.map(tick),
    pointTitle }), pointsSummary(points, pointTitle));
  thinLabels(wrap, values);
  return wrap;
}

/* Узкая карточка с шестью неделями: задевающие соседей числа скрываются, их значение — в подсказке точки */
function thinLabels(wrap, values) {
  if (typeof ResizeObserver !== 'function') return;
  const known = values.flatMap((value, index) => (value === null ? [] : [index]));
  const keys = labelledPoints(values);
  const labels = [...wrap.querySelectorAll('.sparkline-labels__value')];
  const observer = new ResizeObserver(() => {
    if (!wrap.isConnected) return observer.disconnect();
    const hidden = collidingLabels(labels.map((node) => node.getBoundingClientRect()), labels.map((_node, order) => keys.has(known[order])));
    labels.forEach((node, order) => node.classList.toggle('sparkline-labels__value--hidden', hidden.has(order)));
  });
  observer.observe(wrap);
}

/* J-153: антидрайверы ДКО — доля жалоб или урон; живёт до закрытия страницы */
let dkoMetric = 'share';

/*
  Пилюля тепловой карты главной: от доли 2 % — заливка тем сильнее, чем больше доля (`shareScale`), меньше — серая плитка.
  И урон, и доля жалоб — по одной шкале (правка 17.11 вернула раскраску доли, снятую редизайном)
*/
function heatPill(text, highlight) {
  /* Нет жалоб за месяц — та же серая плитка с общим прочерком, как в «Ключевых срезах»: сетка месяцев ровная */
  if (text === null) return heatCell({ tone: 'empty', tile: true, className: 'digest-pill', content: emptyValue() });
  const content = element('span', 'heatmap-cell__value', text);
  if (highlight.muted) return heatCell({ muted: true, tile: true, className: 'digest-pill', content });
  return heatCell({ tone: 'bad', tile: true, hot: highlight.strength >= TINT_HOT, strength: highlight.strength, className: 'digest-pill', content });
}

/* Строка с неполным числом ячеек — подзаголовок: название занимает пустые месяцы и не переносится зря */
function monthTable(months, rows) {
  const table = element('table', 'digest-table');
  /* Ширины колонок — из colgroup: при table-layout: fixed строка-подзаголовок не задаёт их сама */
  const columns = element('colgroup');
  columns.append(element('col', 'digest-table__name-col'), ...months.map(() => element('col')));
  table.append(columns);
  const head = element('tr');
  head.append(element('th', 'digest-table__name'), ...months.map((month) => element('th', null, monthLabel(month))));
  const thead = element('thead');
  thead.append(head);
  const body = element('tbody');
  for (const { name, cells, className } of rows) {
    const row = element('tr', className ?? null);
    const title = element('th', 'digest-table__name', name);
    if (cells.length < months.length) title.colSpan = months.length - cells.length + 1;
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
    «VOC-дайджест» — заголовок карточки-шапки (card--page-head) только для screen reader: на экране страницу называет h1
    шапки; месяц и канал выбраны в её контролах и не повторяются (правка 17.11)
  */
  block.setTitle('VOC-дайджест');
  if (!digest) return unavailable(block, DIGEST_EMPTY);
  block.setHead();
  const content = element('div', 'digest-summary');

  const main = element('div', 'metric digest-summary__voc');
  main.append(pairNode(vocText(digest.voc.voc), leadNode(digest.voc.delta, { large: true, strong: true }), 'metric__value--big', { wrap: true }),
    metaRowNode(planCaptionNode(digest.voc.plan), element('span', 'metric__meta', 'Дельты — к прошлому месяцу')),
    ...(digest.voc.raw !== null && roundVoc(digest.voc.raw) !== roundVoc(digest.voc.voc) ? [metaRowNode(element('span', 'metric__meta', `${vocText(digest.voc.raw)} без учёта поправки на кэшбек`))] : []));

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
  /* Дельта — в строке подписи: рядом с числом не остаётся места столбикам */
  figure.append(valueNode(formatCount(digest.count.value)),
    metaRowNode(valueDelta(element('span', 'metric__meta', `${plural(digest.count.value, ['оценка', 'оценки', 'оценок'])} за месяц`), change), forecastNode(digest.count.value, previousCount, digest.period)));
  count.append(figure, barsNode(digest.count.months.map(({ month, count: value }) => ({
    month, size: value, text: formatCount(value),
    ...(forecast && month === digest.month ? { forecast: forecast.forecast, forecastText: `≈${formatCount(Math.round(forecast.forecast))}` } : {}),
  })), ' digest-bars--count'));

  /* ОС есть только у мобильного канала */
  const platforms = digest.channel === MOBILE_CHANNEL
    ? buildPlatforms({ rows: context.channelRows, month: digest.month, reference: context.reference }).platforms : [];
  content.append(main, trendNode(digest, platforms), count);
  block.setContent(content);
}

/* Тот же срез на «Главной»: канал, месяц, сегмент и VOC с поправкой на кэшбек, как в дайджесте; чужие фильтры сняты */
function segmentLink(code, digest, context) {
  const { preset, from, to } = digest.period;
  const link = pageLink(HOME_PAGE, 'digest-segment__link', {
    onNavigate: context.navigate,
    slice: { preset, from, to, filters: { segment: [code] }, includeCashback: false, local: {}, focus: null, days: [], detailEvent: null, driver: null, step: null, problemsStep: null },
  });
  link.title = `Роли сегмента ${code} за этот месяц на «Главной»`;
  return link;
}

export const digestSegment = (index) => (block, context) => {
  const digest = digestOf(context);
  const segment = digest?.segments[index];
  block.setTitle(segment ? `VOC ${segment.code}` : 'Сегмент', null, { link: segment?.count ? segmentLink(segment.code, digest, context) : null });
  block.setHead();
  /* Пустой сегмент не выше соседей: сегменты делят колонку поровну, и обычное состояние растянуло бы все три */
  if (!segment?.count) return block.setContent(statusPanel(null, { ...DIGEST_EMPTY, look: 'quiet' }));
  const content = element('div', 'digest-segment');
  const numbers = element('div', 'metric digest-segment__numbers');
  /* Анатомия карточки сегмента главной: число с дельтой, под ним «N оценок» с дельтой одним узлом (countGroupNode) */
  numbers.append(pairNode(vocText(segment.voc), leadNode(segment.delta, { strong: true })),
    metaRowNode(countGroupNode(segment.count, segment.count - segment.countDelta, digest.period, { warning: sufficiencyNode(segment.ratings, { focusable: true }) }), forecastNode(segment.count, segment.count - segment.countDelta, digest.period)),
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
  /* Звёзды, число и доля понятны без шапки — её слышит только screen reader */
  const thead = element('thead', 'visually-hidden');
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
    row.append(name, element('td', 'digest-spread__count', formatCount(count)), shareCell);
    body.append(row);
  }
  table.append(thead, body);
  const wrap = element('div', 'digest-trend');
  wrap.append(table);
  return wrap;
}

/*
  Горизонтальные полосы продуктов: строка «название · полоса · влияние», VOC продукта — в подсказке.
  Влияние — тоном направления (знак и группа дублируют цвет)
*/
function hbars(items, tone) {
  const list = element('ol', 'digest-hbars');
  for (const { name, size, voc: value, impact, hint, few } of items) {
    const row = element('li', `digest-hbars__row digest-hbars__row--${tone}`);
    const track = element('span', 'digest-hbars__track');
    const bar = element('span', 'digest-hbars__bar');
    bar.style.setProperty('--bar', String(Math.round(Math.min(1, size) * 100) / 100));
    track.append(bar);
    const title = element('span', 'digest-hbars__name', bindShortWords(name));
    if (few) title.append(fewRatingsMark());
    row.append(title, track,
      element('span', 'digest-hbars__value digest-hbars__impact', impact));
    if (hint) row.title = hint;
    row.dataset.overflowLead = name;
    row.setAttribute('aria-label', `${name}: VOC ${value}, влияние ${impact}${few ? `. ${FEW_RATINGS_NOTE}` : ''}`);
    list.append(row);
  }
  return list;
}

function hbarsHead({ title, tone, arrow }) {
  const heading = element('h4', `digest-subhead digest-subhead--${tone}`, title);
  heading.append(icon(arrow, 'digest-subhead__icon'));
  return heading;
}

export function renderDigestDko(block, context) {
  const digest = digestOf(context);
  block.setTitle('Категории негатива: антидрайверы');
  if (!digest?.groups.length) return unavailable(block, DIGEST_EMPTY);
  const damage = dkoMetric === 'damage';
  block.setHead({ controls: [segmented({
    label: 'Числа антидрайверов дайджеста',
    options: [{ value: 'damage', label: 'Урон', title: 'На сколько VOC был бы выше без этих жалоб, в пунктах VOC: доля потерь × (5 − VOC). Оценка 1 весит больше, чем 4' }, { value: 'share', label: 'Доля жалоб', title: 'Доля жалоб категории среди жалоб с любой категорией за месяц, по числу' }],
    selected: dkoMetric,
    onSelect: (value) => {
      dkoMetric = value;
      renderDigestDko(block, context);
    },
  })] });
  const shown = digest.groups.slice(0, SHOWN_GROUPS);
  const rest = digest.groups.slice(SHOWN_GROUPS);
  const valuesOf = (category) => (damage ? category.damages : category.shares);
  /* Тон — всегда по доле жалоб: при переключении на «Урон» плитки не перекрашиваются */
  const scale = shareScale(shown.flatMap(({ categories }) => categories.flatMap(({ shares }) => shares)));
  const text = (value) => (value === null ? null : damage ? formatImpact(roundImpact(value)) : percent(value));
  /* Одна шапка месяцев на всю карточку: группа — строкой-подзаголовком с числом месяца */
  const rows = shown.flatMap((group) => [
    { name: group.name, className: 'digest-table__group', cells: [text(damage ? group.damage : group.share)] },
    ...group.categories.map((category) => ({
      name: category.name,
      cells: valuesOf(category).map((value, index) => {
        const pill = heatPill(text(value), value === null ? null : scale(category.shares[index]));
        if (value !== null) pill.title = `${formatCount(category.complaints[index])} ${plural(category.complaints[index], ['жалоба', 'жалобы', 'жалоб'])}`;
        return pill;
      }),
    })),
  ]);
  const content = element('div', 'digest-dko');
  content.append(monthTable(digest.months.table, rows));
  if (rest.length) {
    const names = bindShortWords(`Ещё: ${rest.map((group) => `${text(damage ? group.damage : group.share)} — ${group.name}`).join(', ')}`);
    content.append(overflowTitle(element('p', 'digest-caption digest-dko__rest', names)));
  }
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
    item.append(stack ?? bar, value, element('span', 'digest-bars__month', monthLabel(month)));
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
  block.setHead({
    help: ruleHint('Урон группы «Сбои / тех. проблемы», в пунктах VOC', [[`Зелёная зона — план: урон не сильнее ${formatImpact(STABILITY_PLAN)}`]]),
    note: element('span', 'digest-caption', `План ${formatImpact(STABILITY_PLAN)}`),
  });
  /* J-152: урон по месяцам — серыми столбиками вниз от нуля, как на слайде заказчика: длина — модуль урона */
  /*
    План руководства (STABILITY_PLAN) — зоной от нуля до порога на шкале столбиков; шкала вмещает порог с запасом снизу.
    Столбик сильнее порога — тоном «ниже плана», и это продублировано числом под ним
  */
  const scale = Math.max(Math.abs(STABILITY_PLAN), ...points.map(({ damage }) => Math.abs(damage ?? 0))) * 1.15;
  const bars = element('div', 'digest-bars digest-bars--plan');
  bars.style.setProperty('--plan', String(Math.round((Math.abs(STABILITY_PLAN) / scale) * 1000) / 1000));
  bars.append(element('span', 'digest-bars__plan'));
  for (const { month: key, damage } of points) {
    const below = damage !== null && roundImpact(damage) < STABILITY_PLAN;
    const item = element('div', below ? 'digest-bars__item digest-bars__item--below' : 'digest-bars__item');
    /* Нет данных — пустое место, а не обрубок у нуля; ячейка ряда остаётся */
    const bar = element('span', damage === null ? null : 'digest-bars__bar');
    bar.style.setProperty('--bar', String(Math.round((Math.abs(damage ?? 0) / scale) * 1000) / 1000));
    const value = element('span', 'digest-bars__value');
    value.append(damage === null ? emptyValue() : formatImpact(roundImpact(damage)));
    item.append(bar, value, element('span', 'digest-bars__month', monthLabel(key)));
    bars.append(item);
  }
  const content = element('div', 'digest-stability');
  content.append(bars);
  block.setContent(content);
}

const PRODUCTS_HINT = [
  ['Влияние — на сколько продукт поднимает', 'или опускает VOC месяца, в пунктах VOC'],
  ['Считается как VOC месяца минус', 'VOC без оценок с этим продуктом'],
];

/* Продукты месяца — та же мера и порядок, что у драйверов и антидрайверов плиток ролей на «Главной»; полоса — доля от сильнейшего */
export function renderDigestProducts(block, context) {
  const digest = digestOf(context);
  block.setTitle('Продукты: драйверы и антидрайверы');
  if (!digest) return unavailable(block, DIGEST_EMPTY);
  const products = buildProducts({ rows: context.channelRows, month: digest.month, reference: context.reference });
  const shown = [...products.drivers, ...products.antidrivers];
  if (!shown.length) return unavailable(block, { title: 'Нет продуктов с заметным влиянием', detail: 'Или по ним мало оценок за месяц.' });
  block.setHead({ help: ruleHint('Число у продукта — его влияние на VOC', PRODUCTS_HINT) });
  const peak = Math.max(...shown.map(({ influence }) => Math.abs(influence)));
  const content = element('div', 'digest-products');
  for (const { title, key, iconName } of FACTOR_LISTS) {
    if (!products[key].length) continue;
    const tone = key === 'drivers' ? 'up' : 'down';
    const section = element('section', 'digest-products__group');
    section.append(hbarsHead({ title, tone, arrow: iconName }), hbars(products[key].map((item) => ({
      name: context.label('product', item.key), size: Math.abs(item.influence) / peak, voc: vocText(item.voc),
      impact: formatImpact(roundImpact(item.influence)), few: item.mentions < MINIMUM_RATINGS,
      hint: `VOC продукта ${vocText(item.voc)}, ${formatRatings(item.mentions)}. Без него VOC ${vocText(item.vocWithout)} вместо ${vocText(products.voc)}`,
    })), tone));
    content.append(section);
  }
  if (shown.some(({ mentions }) => mentions < MINIMUM_RATINGS)) content.append(element('p', 'digest-caption', `* ${FEW_RATINGS_NOTE}`));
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
  const version = context.state.vocVersion ?? null;
  const key = JSON.stringify([context.state.channel, month, includeCashback, version]);
  const saved = rolesCache.get(rows);
  if (saved?.key === key && saved.reference === context.reference) return saved.roles;
  /* Границы выгрузки — по всему каналу: фильтры страницы не делают месяц «незаконченным» */
  const dataRange = { to: latestDate(context.channelRows) };
  const roles = buildRoles({ rows, month, reference: context.reference, channel: context.state.channel, dataRange, includeCashback, version });
  rolesCache.set(rows, { key, reference: context.reference, roles });
  return roles;
}

/*
  Шаг линии ролей — недели месяца или месяцы полугода; переключатель в шапке страницы, выбор живёт до закрытия
  страницы, как «Урон / Доля» ДКО. Переключение перерисовывает шапку и все плитки ролей
*/
const ROLE_SCALES = [
  { value: 'weeks', label: 'Недели' },
  { value: 'months', label: 'Месяцы' },
];
const VOC_VERSIONS = [
  { value: '1.0', label: 'VOC 1.0', title: 'Средняя оценка по всем оценкам роли' },
  { value: VOC_21, label: 'VOC 2.1', title: 'VOC сценариев, взвешенный по числу срабатываний их триггеров' },
];

/* Расчёт VOC плиток ролей — в состоянии страницы (`voc` в URL): ссылка открывает те же числа */
function versionSwitch(context) {
  return segmented({
    label: 'Расчёт VOC',
    options: VOC_VERSIONS,
    selected: context.state.vocVersion ?? '1.0',
    onSelect: (value) => {
      const { vocVersion: _previous, ...state } = context.state;
      context.setState(value === VOC_21 ? { ...state, vocVersion: VOC_21 } : state);
    },
  });
}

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
  /* «VOC ролей · канал · сегмент · ОС · месяц» — для screen reader: на экране страницу называет «Главная» шапки */
  const name = [context.label('channel', context.state.channel), ...roleFilters(context).map(({ selected }) => selected.join(', '))].join(' · ');
  const heading = data?.weighted ? 'VOC 2.1 ролей' : 'VOC ролей';
  block.setTitle(data ? `${heading} · ${name} · ${monthTitle(data.month)}` : `${heading} · ${name}`);
  const versions = blockShown('voc-21', context.developer) ? [versionSwitch(context)] : [];
  if (!data?.roles.length) {
    unavailable(block);
    /* Иначе из VOC 2.1 без размеченных ролей не вернуться в VOC 1.0 */
    if (versions.length) block.setHead({ controls: versions });
    return;
  }
  block.setHead({ controls: [...versions, segmented({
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
  block.setContent(element('p', 'digest-caption roles-caption', bindShortWords(`${monthTitle(data.month)} · дельты — к прошлому месяцу · ${span}${planText(data.plan)}`)));
}

/*
  J-172: дельты нет, потому что в прошлом месяце нет оценок, — прочерк с пояснением, а не пустое место. Прочерк — общий
  компонент «нет значения» (emptyValue): один вид на всех страницах; стрелка ↗ / ↘ у дельт — из общего delta()
*/
const NO_PREVIOUS = 'в прошлом месяце оценок нет — сравнить не с чем';
const NO_PREVIOUS_WEIGHTED = 'за прошлый месяц нет данных для VOC 2.1 — сравнить не с чем';
const sentence = (text) => `${text[0].toUpperCase()}${text.slice(1)}`;

function hintedDash(reason) {
  const dash = emptyValue(reason);
  dash.title = sentence(reason);
  return dash;
}

function roleLead(value, hasPrevious, { reason = NO_PREVIOUS, ...options } = {}) {
  if (hasPrevious) return leadNode(value, options);
  const dash = hintedDash(reason);
  dash.classList.add('metric__lead');
  return dash;
}

function factorRow(factor, tone, role, context) {
  const item = element('li', 'role-card__factor');
  const name = context.label('product', factor.key);
  const influence = formatImpact(roundImpact(factor.influence));
  item.append(element('span', 'role-card__factor-name', bindShortWords(name)), element('span', `role-card__factor-value role-card__factor-value--${tone}`, influence));
  hoverTooltip(item, [name, `Влияние на VOC роли ${influence}`, `VOC продукта ${vocText(factor.voc)}, ${formatRatings(factor.mentions)}`,
    `Без него VOC роли ${vocText(factor.vocWithout)} вместо ${vocText(role.voc)}`], { follow: true });
  return item;
}

const FACTOR_LISTS = [
  { title: 'Драйверы', key: 'drivers', tone: 'positive', iconName: 'triangle-up' },
  { title: 'Антидрайверы', key: 'antidrivers', tone: 'negative', iconName: 'triangle-down' },
];

function factorList({ title, key, tone, iconName }, role, context) {
  const factors = role[key];
  const column = element('div', 'role-card__factors-column');
  const heading = element('p', 'role-card__factors-title');
  heading.append(icon(iconName, `role-card__factors-icon--${tone}`), title);
  column.append(heading);
  if (!factors.length) {
    column.append(hintedDash('нет продуктов с заметным влиянием на VOC роли или по ним мало оценок'));
    return column;
  }
  const list = element('ol', 'role-card__factors-list');
  list.setAttribute('aria-label', `${title}: продукты по влиянию на VOC роли за месяц`);
  list.append(...factors.map((factor) => factorRow(factor, tone, role, context)));
  column.append(list);
  return column;
}

function roleFactorsNode(role, context) {
  const factors = element('div', 'role-card__factors');
  factors.append(...FACTOR_LISTS.map((spec) => factorList(spec, role, context)));
  return factors;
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

/* Альфа-Босс АБМ считается в Кубе: чисел нет не из-за оценок, поэтому всё пояснение — вместе, справа от портрета */
function externalRoleNote(role) {
  const note = element('div', 'role-card__external-note');
  note.append(statusPanel('role-card__none', { title: 'Данные — в Кубе', detail: 'МП Альфа-Босс', look: 'quiet' }), roleNote(role));
  return note;
}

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
  if (point.voc === null) return `${step}: нет данных для VOC 2.1, ${formatRatings(point.count)}`;
  return `${step}: VOC ${vocText(point.voc)}, ${formatRatings(point.count)}`;
}

/* Линия роли: недели месяца или месяцы полугода с общей для плиток первой точки и общей шкалой; план — в подписи */
function roleTrend(role, data) {
  const months = roleScale === 'months';
  const points = roleSeries(role).slice(roleStart(data));
  const values = points.map(({ voc }) => voc);
  const withYear = months && spansYears(points.map(({ month }) => ({ from: month })));
  const domain = roleDomain(data);
  const band = data.plan ? { min: data.plan.min, max: data.plan.max } : null;
  const wrap = element('div', 'digest-trend digest-trend--fill');
  /* Точки роли с малой выборкой за краем общей шкалы прижаты к краю (clampToDomain), подписи — настоящие значения */
  wrap.append(sparkline(clampToDomain(values, domain), { tone: 'neutral', wide: true, fill: true, label: (_value, index) => vocText(values[index]), band, planFill: true,
    ...(domain ? { domain } : {}), axis: points.map((point) => (months ? formatMonth(`${point.month}-01`, withYear) : dayMonth(point.from))),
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
    ...(role.covered !== null && role.covered < 1 ? [[`В VOC 2.1 вошло ${formatShare(role.covered * 100)} срабатываний роли:`, 'у остальных нет оценок или сценария']] : []),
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

/* Крупный VOC плитки — с точкой (решение пользователя 10.12): исключение из D-20, только для этого числа */
function decimalDot(pair) {
  const number = pair.querySelector('.metric__value');
  const [digits] = number?.childNodes ?? [];
  if (digits) digits.textContent = digits.textContent.replace(',', '.');
  return pair;
}

/*
  Плитка роли: слева шапка карточки — портрет, название роли и правило подсчёта (шапка одна на все карточки — C-02), внизу
  VOC цветом плана с дельтой и оценки; через разделитель справа с самого верха — линия VOC с коридором плана и
  драйверы и антидрайверы месяца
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
  block.setHead({ marker: portrait ?? roleAvatar(role.role), note: role.external && !role.count ? externalRoleNote(role) : roleNote(role) });
  const lead = element('div', 'role-card__lead');
  const content = element('div', 'role-card');
  if (!role.count || role.missing) {
    content.classList.add('role-card--empty');
    if (!role.external) content.append(statusPanel('role-card__none', role.count
      ? { title: 'Нет данных для VOC 2.1', detail: role.missing, look: 'quiet' }
      : { title: 'Нет оценок за месяц', look: 'quiet' }));
    block.setContent(content);
    return;
  }
  /* J-163, J-165: VOC — крупным числом 72 px с дельтой справа; оценки — мелкой строкой под ним */
  const vocFigure = element('div', 'metric');
  const hasPrevious = role.countDelta !== null;
  /* Дельта VOC и «?» — общей группой пары числа (`pairNode({ hint })`), как у карточек сегментов */
  const pair = decimalDot(pairNode(vocText(role.voc), roleLead(role.delta, hasPrevious && !(data.weighted && role.delta === null), { strong: true, ...(hasPrevious && data.weighted ? { reason: NO_PREVIOUS_WEIGHTED } : {}) }), undefined, { hint: roleHint(role, data, hasPrevious) }));
  vocFigure.append(planToneValue(pair, role.voc, data.plan),
    /* Оценки с дельтой — общей парой карточек метрик (J-280); без прошлого месяца — прочерк (J-172) */
    roleMetaRow(role, data, hasPrevious));
  lead.append(vocFigure);
  const side = element('div', 'role-card__side');
  /* Подписи «По неделям · план» над линией нет: шаг и план — в шапке страницы */
  side.append(roleTrend(role, data), data.weighted
    ? element('p', 'digest-caption', bindShortWords('Драйверы и антидрайверы считаются только для VOC 1.0'))
    : roleFactorsNode(role, context));
  content.append(lead, side);
  block.setContent(content);
};
