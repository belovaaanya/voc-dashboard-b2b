import { EMPTY, ERROR, LOADING, stateText } from '../block.js';
import { delta } from '../components/delta.js';
import { driverChip } from '../components/driver-chip.js';
import { icon } from '../icons.js';
import { element, withFullLabel } from '../dom.js';
import { formatBucket, formatCount, formatDate, formatInterval, formatNumber, formatShare, plural, quoted } from '../format.js';
import { metricSegments } from '../dimensions.js';
import { driverRows, normalizeDriver } from '../driver-pick.js';
import { roundImpact } from '../round.js';
import { segmented } from '../components/segmented.js';
import { sharePie } from '../components/share-pie.js';
import { buildTimeSeries } from '../timeseries.js';
import { FEW_COMPLAINTS, NO_CATEGORY_GROUP, NO_DOMAIN, PEAK_RULE, POSITIVE_GROUP, buildProblemCards, negativeShare } from '../verbatim.js';

let selectedCut = 'domainProblem';
/*
  J-128: режим чисел — частотность (жалобы) или J-129 доля негатива: часть потерь размеченного негатива (оценки 1–4),
  растянутая на весь негатив; порядок строк всегда по числу жалоб
*/
let selectedMetric = 'count';
/* J-114: шаг частотности — недели или месяцы; дней нет */
let selectedScale = 'week';
/* J-128: плоский список значений по убыванию жалоб, по десять; группы — списком слева */
const PROBLEM_PAGE = 10;
/* J-130: поиск по названию значения и его группы — вхождением строки, как в таблице детализации (D-57); до закрытия страницы */
let problemQuery = '';
export const matchesProblemQuery = (item, query) => {
  const needle = String(query ?? '').trim().toLocaleLowerCase('ru');
  return !needle || `${item.name ?? item.key} ${item.group ?? ''}`.toLocaleLowerCase('ru').includes(needle);
};
const FEED_PAGE = 20;
const FEED_ID = 'verbatim-problem-feed';
const viewStates = new WeakMap();

function viewState(block, context) {
  const key = JSON.stringify([context.state.channel, context.period, context.state.filters, context.state.includeCashback !== false,
    normalizeDriver(context.state.driver), selectedCut]);
  let state = viewStates.get(block);
  if (state?.key !== key) {
    state = { key, shown: PROBLEM_PAGE, side: null, selected: null, feedShown: FEED_PAGE };
    viewStates.set(block, state);
  }
  return state;
}

/*
  J-128: слева — группы разреза (ФО или группы негатива ДКО), в таблице — значения одним списком по убыванию жалоб.
  ДКО считается как в антидрайверах (J-33, J-34, J-109), урон — формулой ДКО (J-110)
*/
export const CUT_OPTIONS = [
  { value: 'domainProblem', label: 'ФО и проблематика', title: 'Функциональная область и проблематика', empty: 'с проблематикой' },
  { value: 'categoryPair', label: 'ДКО', title: 'Группа и категория основного негатива', empty: 'с категорией негатива' },
];
const GROUPINGS = {
  domainProblem: { groupHead: 'ФО', groupTitle: 'Функциональная область', nameHead: 'Проблематика', none: NO_DOMAIN, all: 'Все ФО',
    unit: 'проблемы' },
  categoryPair: { groupHead: 'Группа негатива', groupTitle: 'Группа категорий основного негатива', nameHead: 'Категория', nameTitle: 'Категория основного негатива', none: NO_CATEGORY_GROUP,
    all: 'Все группы', unit: 'категории' },
};
const grouping = () => GROUPINGS[selectedCut];
const nameOf = (item) => item.name ?? item.key;
/* Ключ выбранной группы — отдельный префикс: не совпадёт с ключом пары */
const GROUP_KEY = '\u001e';
const groupKey = (group) => `${GROUP_KEY}${group}`;
const isShare = () => selectedMetric === 'share';

function cutTabs(block, context) {
  return segmented({
    label: 'Разрез топа проблем',
    options: CUT_OPTIONS.map(({ value, label, title }) => ({ value, label, title })),
    selected: selectedCut,
    onSelect: (value) => {
      selectedCut = value;
      renderVerbatimCards(block, context);
    },
  });
}

const SHARE_TITLE = 'Доля значения в потерях (5 − оценка) размеченных оценок 1–4: размеченные отзывы растянуты на весь негатив. Оценка с несколькими проблемами входит в каждую';

function metricTabs(block, context) {
  return segmented({
    label: 'Числа топа проблем',
    options: [
      { value: 'count', label: 'Частотность', title: 'Число жалоб' },
      { value: 'share', label: 'Доля негатива', title: SHARE_TITLE },
    ],
    selected: selectedMetric,
    onSelect: (value) => {
      selectedMetric = value;
      renderVerbatimCards(block, context);
    },
  });
}

/* J-29: ±0,1 п. п. — нейтральный тон, направление и точные доли сохраняются. */
/* J-123: у позитива рост доли — хорошо: тоны меняются местами, направление и подпись те же */
export function shareTrend(shareDelta, { positive = false } = {}) {
  if (shareDelta === null) return { direction: 'flat', tone: 'neutral', label: 'нет данных прошлого периода' };
  /* Разность долей на границе может отличаться на погрешность float. */
  const neutral = Math.abs(shareDelta) <= 0.1 + 1e-12;
  const [rise, fall] = positive ? ['positive', 'negative'] : ['negative', 'positive'];
  if (shareDelta > 0) return { direction: 'up', tone: neutral ? 'neutral' : rise, label: 'доля выросла' };
  if (shareDelta < 0) return { direction: 'down', tone: neutral ? 'neutral' : fall, label: 'доля снизилась' };
  return { direction: 'flat', tone: 'neutral', label: 'доля без изменения' };
}

const complaints = (count) => `${formatCount(count)} ${plural(count, ['жалоба', 'жалобы', 'жалоб'])}`;
const comments = (count) => `${formatCount(count)} ${plural(count, ['комментарий', 'комментария', 'комментариев'])}`;
/* Цитата — `quoted` из format.js: та же, что при копировании отзыва из детализации (J-44) */
export { quoted };

const NO_SEGMENT = 'без сегмента';

/* Оценка отзыва: пять звёзд, заполнено по оценке. */
function reviewStars(rating) {
  const stars = element('span', 'verbatim-card__rating');
  stars.setAttribute('role', 'img');
  stars.setAttribute('aria-label', `Оценка отзыва: ${rating} из 5`);
  for (let index = 1; index <= 5; index += 1) {
    stars.append(icon('star', `verbatim-card__star${index <= rating ? ' verbatim-card__star--filled' : ''}`));
  }
  return stars;
}

/* Сегмент — кодом, полная подпись в подсказке (D-53) */
function segmentCode(code, label) {
  const node = element('span', null, code ?? NO_SEGMENT);
  if (code) withFullLabel(node, label('segment', code));
  return node;
}

const CHANNEL_WITH_OS = 'АБМ';
const SCALE_TABS = [{ value: 'week', label: 'Недели' }, { value: 'month', label: 'Месяцы' }];
const segmentKey = (code) => (!code || code === 'Без сегмента' ? '' : code);

function scaleTabs(block, context) {
  return segmented({
    label: 'Шаг частотности проблем',
    options: SCALE_TABS,
    selected: selectedScale,
    onSelect: (value) => {
      selectedScale = value;
      renderVerbatimCards(block, context);
    },
  });
}

/*
  Колонки сегментов — по всем проблемам среза. J-120: порядок как у карточек метрик (J-42) — ММБ, СБ, КИБ;
  прочие сегменты — за ними по убыванию жалоб. J-128: колонки «без сегмента» нет — такие оценки только в общем числе
*/
const SEGMENT_ORDER = metricSegments();
const segmentRank = (key) => (SEGMENT_ORDER.includes(key) ? SEGMENT_ORDER.indexOf(key) : SEGMENT_ORDER.length);

function segmentColumns(cards) {
  const totals = new Map();
  for (const card of cards) for (const { code, count } of card.segments) {
    if (segmentKey(code)) totals.set(segmentKey(code), (totals.get(segmentKey(code)) ?? 0) + count);
  }
  return [...totals].sort((left, right) => segmentRank(left[0]) - segmentRank(right[0])
    || right[1] - left[1] || left[0].localeCompare(right[0], 'ru'))
    .map(([key]) => key);
}

const formatNegative = (value) => formatShare(value * 100);
/* В пунктах VOC — доля × (5 − VOC среза): на сколько вырос бы VOC без этих жалоб */
const pointsCaption = (share, base) => (share === null || !base ? '' : `VOC без этих жалоб — выше примерно на ${formatNumber(roundImpact(share * base.gap), 3)}`);
/* J-128: пустое значение — серым прочерком, а не цветом числа */
function valueCell(text, className = 'problem-table__count') {
  return text === null ? element('td', `${className} problem-table__none`, '—') : element('td', className, text);
}
const countCell = (value) => valueCell(value ? formatCount(value) : null);
const bucketCaption = (bucket) => (selectedScale === 'month' ? formatBucket(bucket.from, 'month') : formatInterval(bucket));
/*
  J-131: шапка шага — коротко, без года: «01–07.05», через границу месяца — «28.04–04.05»; год у периода блока уже есть.
  Полный диапазон — в подсказке заголовка. Месяц — «май 26», как был
*/
const dayMonth = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
export function shortBucket({ from, to }) {
  if (from.slice(0, 7) === to.slice(0, 7)) return from === to ? dayMonth(from) : `${from.slice(8, 10)}–${dayMonth(to)}`;
  return `${dayMonth(from)}–${dayMonth(to)}`;
}
const headCaption = (bucket) => (selectedScale === 'month' ? formatBucket(bucket.from, 'month') : shortBucket(bucket));
/* J-128: частотность — числом в колонке на шаг; J-129: в режиме «Доля негатива» — доля шага */
function bucketCell(bucket, positive) {
  if (isShare()) return valueCell(positive || bucket.negativeShare === null ? null : formatNegative(bucket.negativeShare));
  return countCell(bucket.count);
}
const valueShare = (found) => (found ? `${found.value} · ${formatShare(found.share)}` : '—');

/* J-120: частая версия — номер и сектор её доли среди жалоб проблемы; процент — в подсказке */
function versionCell(found, positive = false) {
  if (!found) return valueCell(null, 'problem-table__version');
  const cell = element('td', 'problem-table__version');
  const body = element('span', 'problem-table__version-body');
  body.append(element('span', null, found.value), sharePie(found.share, { tone: positive ? 'positive' : 'negative', label: `Версия ${found.value}: ${formatShare(found.share)} ${positive ? 'отзывов' : 'жалоб проблемы'}` }));
  cell.append(body);
  return cell;
}

function textCell(text, className = 'problem-table__text') {
  if (text === '—') return valueCell(null, className);
  const cell = element('td', className);
  const value = element('span', null, text);
  value.title = text;
  cell.append(value);
  return cell;
}

/*
  J-114, J-128: строка — значение разреза. Первая колонка — кнопка выбора (лента справа, D-26: выбор — подложкой строки
  и жирным названием); дальше группа, жалобы с долей и треугольником (J-29), урон в его режиме, шаги периода числами,
  сегменты, iOS / Android и частая версия у АБМ, частый триггер и когда чаще
*/
function problemRow(item, { columns, selected, onSelect, base }) {
  const trend = shareTrend(item.shareDelta, { positive: item.positive });
  const row = element('tr', `problem-table__row${selected ? ' is-selected' : ''}${item.positive ? ' problem-table__row--positive' : ''}`);
  row.dataset.problemKey = item.key;
  const head = element('th', 'problem-table__problem');
  head.setAttribute('scope', 'row');
  const button = element('button', 'problem-table__name');
  button.type = 'button';
  button.dataset.problemKey = item.key;
  button.setAttribute('aria-pressed', String(selected));
  button.setAttribute('aria-controls', FEED_ID);
  const few = item.count < FEW_COMPLAINTS;
  const shareText = isShare() && item.negativeShare !== null ? `, доля негатива ${formatNegative(item.negativeShare)}${few ? ', мало жалоб' : ''}` : '';
  /* J-132: значения нет в прошлом периоде — «было —» без стрелки, а не «было 0» с ростом */
  const absent = item.previousCount === 0;
  const was = !Number.isFinite(item.previousCount) ? '' : absent ? ', в прошлом периоде не было' : `, было ${formatCount(item.previousCount)}`;
  button.setAttribute('aria-label', `${item.group ? `${item.group}: ` : ''}${nameOf(item)}. ${complaints(item.count)} за период${was}, ${formatShare(item.currentShare)}${absent ? '' : `, ${trend.label}`}${shareText}. ${comments(item.feed.length)}. Показать комментарии`);
  button.append(nameOf(item));
  head.append(button);

  const total = element('td', 'problem-table__total');
  const totalBody = element('div', 'problem-table__total-body');
  const frequency = element('span', 'verbatim-card__frequency');
  frequency.append(element('strong', null, formatCount(item.count)));
  if (Number.isFinite(item.previousCount)) {
    const previous = element('small', null, `было ${absent ? '—' : formatCount(item.previousCount)}`);
    if (absent) previous.title = 'В прошлом периоде этого значения не было';
    frequency.append(previous);
  }
  total.append(totalBody);
  totalBody.append(frequency, delta({ text: formatShare(item.currentShare), direction: trend.direction, tone: trend.tone, caption: absent ? 'в прошлом периоде не было' : trend.label,
    plain: true, triangle: true, arrow: !absent }));

  const bySegment = new Map(item.segments.map(({ code, count }) => [segmentKey(code), count]));
  row.append(head, textCell(item.group ?? '—', 'problem-table__text problem-table__group-name'), total);
  if (isShare()) {
    if (item.negativeShare === null) row.append(valueCell(null, 'problem-table__count problem-table__share'));
    else {
      /* J-129: при малом числе жалоб доля неустойчива — тихая подпись рядом, значение остаётся */
      const cell = element('td', 'problem-table__count problem-table__share');
      cell.append(element('span', null, formatNegative(item.negativeShare)));
      if (few) cell.append(element('small', 'problem-table__few', 'мало жалоб'));
      cell.title = [pointsCaption(item.negativeShare, base), few ? `меньше ${FEW_COMPLAINTS} жалоб — доля неустойчива` : ''].filter(Boolean).join('. ');
      row.append(cell);
    }
  }
  row.append(...item.buckets.map((bucket) => bucketCell(bucket, item.positive)));
  row.append(...columns.segments.map((code) => countCell(bySegment.get(code))));
  if (columns.os) row.append(countCell(item.os.ios), countCell(item.os.and), versionCell(item.version, item.positive));
  row.append(textCell(valueShare(item.trigger)), textCell(item.peak.label, `problem-table__peak problem-table__peak--${item.peak.kind}`));
  row.addEventListener('click', onSelect);
  return row;
}

function tableHead(context, columns) {
  const head = element('thead');
  const row = element('tr');
  const th = (text, title) => {
    const cell = element('th', 'problem-table__head', text);
    cell.setAttribute('scope', 'col');
    if (title) cell.title = title;
    return cell;
  };
  const { groupHead, groupTitle, nameHead, nameTitle } = grouping();
  row.append(th(nameHead, nameTitle), th(groupHead, groupTitle));
  row.append(th('Жалоб', 'Жалоб за период, было — за прошлый; доля — от кейсов с обратной связью, где проблема выявлена: без недозвонов, «без категории» и «Невозможно выделить проблему»'));
  if (isShare()) row.append(th('Доля негатива', SHARE_TITLE));
  for (const bucket of columns.buckets) row.append(th(headCaption(bucket), `${isShare() ? 'Доля негатива' : 'Жалоб'} за ${bucketCaption(bucket)}`));
  for (const code of columns.segments) row.append(th(code, context.label('segment', code)));
  if (columns.os) row.append(th('iOS'), th('Android'), th('Частая версия', 'Версия приложения, у которой больше всего жалоб, и её доля'));
  row.append(th('Частый триггер', 'Триггер, у которого больше всего жалоб, и его доля'),
    th('Когда чаще', `Доля жалоб в день недели против среза: от ${PEAK_RULE.minComplaints} жалоб, перекос от ${formatNumber(PEAK_RULE.ratio, 1)} раза`));
  head.append(row);
  return head;
}

function feedEntry(entry, label) {
  const node = element('article', 'verbatim-feed__item');
  const text = element('p', 'verbatim-feed__quote', quoted(entry.comment));
  const source = element('p', 'verbatim-feed__source');
  const date = element('time', null, formatDate(entry.date));
  date.setAttribute('datetime', entry.date);
  source.append(date, ' · ', segmentCode(entry.segment, label));
  const device = [entry.os, entry.version && `версия ${entry.version}`].filter(Boolean).join(' ');
  for (const part of [device, entry.products.join(', '), entry.triggers.join(', ')].filter(Boolean)) source.append(' · ', part);
  node.append(reviewStars(entry.rating), text, source);
  return node;
}

/* J-121: лента группы — комментарии всех её значений, каждая оценка один раз, свежие сверху, как у значения */
const feedOrder = (left, right) => right.date.localeCompare(left.date) || left.rating - right.rating || left.id.localeCompare(right.id);

/*
  J-128: группы для списка слева — по числу жалоб (уникальные оценки, а не сумма значений); «Без ФО» / «Без группы» —
  после групп жалоб, «Позитив» — последней: это не жалобы (J-123). J-129: доля негатива группы — по её уникальным оценкам
*/
function sideGroups(cards) {
  const byGroup = new Map();
  for (const item of cards) {
    if (!byGroup.has(item.group)) byGroup.set(item.group, { name: item.group, items: [], rows: new Set(), feed: new Map() });
    const group = byGroup.get(item.group);
    group.items.push(item);
    for (const row of item.rows) group.rows.add(row);
    for (const entry of item.feed) group.feed.set(entry.id, entry);
  }
  const none = grouping().none;
  return [...byGroup.values()]
    .sort((left, right) => (left.name === POSITIVE_GROUP) - (right.name === POSITIVE_GROUP)
      || (left.name === none) - (right.name === none) || right.rows.size - left.rows.size || left.name.localeCompare(right.name, 'ru'))
    .map(({ name, items, rows, feed }) => ({
      name, items, rows, count: rows.size, positive: name === POSITIVE_GROUP,
      entry: { key: groupKey(name), name, group: null, isGroup: true, feed: [...feed.values()].sort(feedOrder) },
    }));
}

/*
  J-128: список групп слева — «Все» и группы; число справа — жалобы или доля негатива по режиму; выбор — подложкой и
  жирным (D-26). J-129: у «Все» в режиме доли — покрытие: какая часть оценок 1–4 размечена
*/
function sideList(groups, all, state, onSelect, base) {
  const nav = element('nav', 'problem-groups');
  nav.setAttribute('aria-label', grouping().groupTitle);
  const button = (name, value, key) => {
    const node = element('button', 'problem-groups__item');
    node.type = 'button';
    node.dataset.group = key ?? '';
    const pressed = state.side === key;
    node.setAttribute('aria-pressed', String(pressed));
    node.setAttribute('aria-controls', FEED_ID);
    node.append(element('span', 'problem-groups__name', name), element('span', 'problem-groups__value', value));
    const unit = !isShare() ? '' : key === null ? ' негатива размечено' : ' негатива';
    node.setAttribute('aria-label', `${name}: ${value}${unit}. ${key === null ? 'Показать все' : 'Показать значения и комментарии группы'}`);
    if (isShare()) node.title = key === null ? 'Размечено оценок 1–4: чем меньше, тем грубее растягивание на весь негатив' : SHARE_TITLE;
    node.addEventListener('click', () => onSelect(key));
    return node;
  };
  const shareOf = (group) => (group.positive || !base ? null : negativeShare([...group.rows], base));
  const shown = (count, share) => (isShare() ? (share === null ? '—' : formatNegative(share)) : formatCount(count));
  const coverage = base?.coverage ?? null;
  nav.append(button(grouping().all, isShare() ? (coverage === null ? '—' : `${formatNegative(coverage)} разм.`) : formatCount(all.count), null));
  for (const group of groups) nav.append(button(group.name, shown(group.count, shareOf(group)), group.name));
  return nav;
}

function moreButton(className, text, onClick, ariaLabel) {
  const button = element('button', `verbatim-detail__more ${className}`, text);
  button.type = 'button';
  if (ariaLabel) button.setAttribute('aria-label', ariaLabel);
  button.addEventListener('click', onClick);
  return button;
}

function feedPanel(item, state, label) {
  const panel = element('section', 'verbatim-feed');
  panel.setAttribute('id', FEED_ID);
  panel.setAttribute('aria-label', `Комментарии: ${nameOf(item)}`);
  /* J-125: сверху служебная строка «группа · N комментариев», под ней название на всю ширину ленты — длинная проблема не дробится узким столбиком */
  const title = element('p', 'verbatim-feed__title');
  title.append(element('small', null, [item.isGroup ? `${grouping().groupHead} целиком` : item.group, comments(item.feed.length)].filter(Boolean).join(' · ')), element('span', null, nameOf(item)));
  const list = element('div', 'verbatim-feed__list');
  const paint = () => {
    list.replaceChildren(...item.feed.slice(0, state.feedShown).map((entry) => feedEntry(entry, label)));
    actions.replaceChildren();
    if (state.feedShown < item.feed.length) {
      actions.append(moreButton('verbatim-feed__more', 'Показать ещё', () => {
        const firstNew = state.feedShown;
        state.feedShown += FEED_PAGE;
        paint();
        list.children[firstNew]?.setAttribute('tabindex', '-1');
        list.children[firstNew]?.focus();
      }, `Показать ещё комментарии: ${nameOf(item)}`));
    }
    if (state.feedShown > FEED_PAGE) {
      actions.append(moreButton('verbatim-feed__collapse', 'Скрыть', () => {
        state.feedShown = FEED_PAGE;
        paint();
        actions.querySelector('.verbatim-feed__more')?.focus();
      }, `Скрыть дополнительные комментарии: ${nameOf(item)}`));
    }
  };
  const actions = element('div', 'verbatim-problems__actions');
  paint();
  panel.append(title, list, actions);
  return panel;
}

const SKELETON_ENTRY = { comment: '\u00a0', date: '2026-01-01', rating: 3, segment: '\u00a0', products: [], triggers: [] };

/* Скелет — та же раскладка со скрытым содержимым: лента и таблица из пяти строк */
function skeleton() {
  const content = element('div', 'verbatim-problems');
  content.setAttribute('aria-hidden', 'true');
  const feed = element('section', 'verbatim-feed verbatim-feed--skeleton');
  const entries = element('div', 'verbatim-feed__list');
  for (let index = 0; index < 3; index += 1) entries.append(feedEntry(SKELETON_ENTRY, (dimension, code) => code));
  feed.append(element('p', 'verbatim-feed__title', '\u00a0'), entries);
  const table = element('table', 'problem-table problem-table--skeleton');
  const body = element('tbody');
  for (let index = 0; index < PROBLEM_PAGE; index += 1) {
    const row = element('tr', 'problem-table__row');
    row.append(element('td', null, '\u00a0'));
    body.append(row);
  }
  table.append(body);
  const column = element('div', 'verbatim-problems__list');
  column.append(table);
  content.append(element('nav', 'problem-groups'), column, feed);
  return content;
}

function unavailable(message, detail) {
  const state = element('div', 'verbatim-unavailable');
  state.setAttribute('role', 'status');
  state.append(stateText('title', message), stateText('detail', detail));
  return state;
}

export function renderVerbatimCards(block, context) {
  const state = viewState(block, context);
  block.setHead();
  const driver = normalizeDriver(context.state.driver);
  /* J-49: выбранный на графике день блок не сужает — только период группы. J-128: выбор антидрайвера — сужает */
  const current = driverRows(context.slice, driver, context.reference);
  /* У ячейки свой интервал: прошлого периода для сравнения доли у неё нет */
  const previous = driver?.from ? [] : driverRows(context.previousSlice, driver, context.reference);
  const controls = () => [driverChip(context), cutTabs(block, context), metricTabs(block, context), scaleTabs(block, context)].filter(Boolean);
  const head = (extra = {}) => block.setHead({ controls: controls(), ...extra });
  if (current.length === 0) {
    head();
    if (driver) block.setContent(unavailable('Нет оценок с выбранным антидрайвером', 'Снимите выбор в шапке блока или выберите другую строку.'));
    else block.setState(EMPTY);
    return;
  }
  if (context.verbatim.status === 'idle') context.requestVerbatim();
  if (context.verbatim.status === 'idle' || context.verbatim.status === 'loading') {
    head();
    block.setState(LOADING, skeleton());
    return;
  }
  if (context.verbatim.status === 'error') {
    block.setState(ERROR, context.verbatim.error);
    return;
  }

  const buckets = buildTimeSeries([], driver?.from ? { from: driver.from, to: driver.to } : context.period, selectedScale)
    .map(({ from, to }) => ({ from, to }));
  const cards = buildProblemCards(previous, current, context.period, context.verbatim.data, 'frequent',
    { cut: selectedCut, limit: Infinity, reference: context.reference, buckets });
  /* Табы остаются и у пустого разреза: иначе из него не вернуться */
  if (!cards.length) {
    head();
    const marked = CUT_OPTIONS.find(({ value }) => value === selectedCut).empty;
    block.setContent(unavailable('Нет размеченной прямой речи', `Для выбранного среза нет комментариев ${marked}.`));
    return;
  }

  const groups = sideGroups(cards);
  if (state.side !== null && !groups.some(({ name }) => name === state.side)) state.side = null;
  const complaintCards = cards.filter((item) => !item.positive);
  const all = { count: new Set(complaintCards.flatMap((item) => item.rows)).size };
  const base = cards.negative?.base ?? null;
  /* «Все» — жалобы без похвалы: позитив виден, только когда выбрана его группа (J-123) */
  const listed = () => (state.side === null ? complaintCards : groups.find(({ name }) => name === state.side).items);
  const items = () => listed().filter((item) => matchesProblemQuery(item, problemQuery));
  const groupOf = () => groups.find(({ name }) => name === state.side) ?? null;
  const visible = () => items().slice(0, state.shown);
  const byKey = (key) => cards.find((item) => item.key === key) ?? groups.find(({ entry }) => entry.key === key)?.entry ?? null;
  /* Выбор остаётся видимым: без группы — первое значение; в группе без выбранного значения — лента всей группы */
  const keepSelection = () => {
    if (visible().some(({ key }) => key === state.selected)) return;
    if (groupOf() && state.selected === groupOf().entry.key) return;
    state.selected = groupOf() ? groupOf().entry.key : visible()[0]?.key ?? null;
    state.feedShown = FEED_PAGE;
  };
  keepSelection();

  const content = element('div', 'verbatim-problems');
  const sideSlot = element('div', 'verbatim-problems__groups');
  const column = element('div', 'verbatim-problems__list');
  const scroll = element('div', 'problem-table-scroll');
  const table = element('table', 'problem-table');
  const columns = {
    segments: segmentColumns(cards),
    os: context.state.channel === CHANNEL_WITH_OS,
    buckets,
  };
  const body = element('tbody');
  table.append(tableHead(context, columns), body);
  scroll.append(table);
  const buttons = element('div', 'verbatim-problems__actions');
  /* Слот ленты: выбор проблемы меняет только его содержимое, таблица и фокус остаются */
  const feedSlot = element('div', 'verbatim-problems__feed');
  const showFeed = () => {
    const item = byKey(state.selected);
    feedSlot.replaceChildren(item ? feedPanel(item, state, context.label) : element('div'));
  };
  const buttonOf = (key) => [...body.querySelectorAll('.problem-table__name')].find((node) => node.dataset.problemKey === key);

  /* Повторный клик по выбранному значению внутри группы возвращает ленту всей группы */
  const select = (item) => {
    if (state.selected === item.key) {
      if (!groupOf()) return;
      state.selected = groupOf().entry.key;
    } else state.selected = item.key;
    state.feedShown = FEED_PAGE;
    showFeed();
    paint(item.key);
  };
  const selectGroup = (name) => {
    state.side = state.side === name ? null : name;
    state.shown = PROBLEM_PAGE;
    state.selected = null;
    keepSelection();
    showFeed();
    paintSide();
    paint();
    [...sideSlot.querySelectorAll('.problem-groups__item')].find((node) => node.dataset.group === (state.side ?? ''))?.focus();
  };
  const paintSide = () => sideSlot.replaceChildren(sideList(groups, all, state, selectGroup, base));

  const paint = (focusKey = null) => {
    body.replaceChildren(...visible().map((item) => problemRow(item, {
      columns, base, selected: item.key === state.selected, onSelect: () => select(item),
    })));
    if (!visible().length) {
      const row = element('tr');
      const cell = element('td', 'problem-table__empty', 'Нет проблем по поиску');
      cell.colSpan = table.children[0]?.children[0]?.children.length ?? 1;
      row.append(cell);
      body.append(row);
    }
    if (focusKey) buttonOf(focusKey)?.focus();
    buttons.replaceChildren();
    const { unit } = grouping();
    if (state.shown < items().length) {
      buttons.append(moreButton('verbatim-problems__more', 'Показать ещё', () => {
        const firstNew = state.shown;
        state.shown += PROBLEM_PAGE;
        paint();
        buttonOf(items()[firstNew]?.key)?.focus();
      }, `Показать ещё ${unit}`));
    }
    if (state.shown > PROBLEM_PAGE) {
      buttons.append(moreButton('verbatim-problems__collapse', 'Скрыть', () => {
        state.shown = PROBLEM_PAGE;
        keepSelection();
        showFeed();
        paint();
        buttons.querySelector('.verbatim-problems__more')?.focus();
      }, `Скрыть дополнительные ${unit}`));
    }
  };
  showFeed();
  paintSide();
  paint();
  /* J-130: поиск — над таблицей: сужает список значений, список групп слева и лента остаются */
  const search = element('label', 'verbatim-search problem-search');
  search.append(element('span', 'visually-hidden', 'Поиск по проблематике'));
  const input = element('input', 'verbatim-search__input');
  input.type = 'search';
  input.placeholder = selectedCut === 'categoryPair' ? 'Поиск по категории…' : 'Поиск по проблематике…';
  input.value = problemQuery;
  input.setAttribute('aria-label', selectedCut === 'categoryPair' ? 'Поиск по категории и группе' : 'Поиск по проблематике и ФО');
  input.addEventListener('input', () => {
    problemQuery = input.value;
    state.shown = PROBLEM_PAGE;
    keepSelection();
    showFeed();
    paint();
  });
  search.append(input);
  column.append(search, scroll, buttons);
  content.append(sideSlot, column, feedSlot);
  head({ ai: true });
  block.setContent(content);
}
