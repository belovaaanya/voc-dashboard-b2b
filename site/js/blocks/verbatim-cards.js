import { EMPTY, ERROR, LOADING, stateText } from '../block.js';
import { delta } from '../components/delta.js';
import { icon } from '../icons.js';
import { element, withFullLabel } from '../dom.js';
import { formatBucket, formatCount, formatDate, formatInterval, formatNumber, formatShare, plural, quoted } from '../format.js';
import { miniBars } from '../components/mini-bars.js';
import { metricSegments } from '../dimensions.js';
import { segmented } from '../components/segmented.js';
import { sharePie } from '../components/share-pie.js';
import { buildTimeSeries } from '../timeseries.js';
import { NO_CATEGORY_GROUP, NO_DOMAIN, PEAK_RULE, POSITIVE_GROUP, buildProblemCards } from '../verbatim.js';

let selectedMode = 'frequent';
let selectedCut = 'domainProblem';
/* J-114: шаг частотности — недели или месяцы; дней нет */
let selectedScale = 'week';
/* J-113, J-114: таблица топ-5 проблем слева и лента комментариев выбранной справа; «Показать ещё» добавляет по столько же */
const PROBLEM_PAGE = 5;
/* J-119: у каждой группы (ФО или группы негатива) сначала три частых значения, остальные — по кнопке или клику по группе */
const DOMAIN_TOP = 3;
const FEED_PAGE = 20;
const FEED_ID = 'verbatim-problem-feed';
const viewStates = new WeakMap();

function viewState(block, context) {
  const key = JSON.stringify([context.state.channel, context.period, context.state.filters, context.state.includeCashback !== false, selectedCut, selectedMode]);
  let state = viewStates.get(block);
  if (state?.key !== key) {
    state = { key, shown: PROBLEM_PAGE, selected: null, feedShown: FEED_PAGE, expanded: new Set() };
    viewStates.set(block, state);
  }
  return state;
}

/*
  J-119: ФО и проблематика — одна вкладка: колонка ФО и колонка её проблем.
  J-121: ДКО — так же: группа негатива `categorygroup_main_name` и категории `categoryname_main_name` под ней (R-38, R-49)
*/
export const CUT_OPTIONS = [
  { value: 'domainProblem', label: 'ФО и проблематика', title: 'Функциональная область и проблематика', empty: 'с проблематикой' },
  { value: 'categoryPair', label: 'ДКО', title: 'Группа и категория основного негатива', empty: 'с категорией негатива' },
];
const GROUPINGS = {
  domainProblem: { groupHead: 'ФО', groupTitle: 'Функциональная область', nameHead: 'Проблематика', none: NO_DOMAIN,
    unit: 'ФО', names: ['проблема', 'проблемы', 'проблем'], namesAccusative: ['проблему', 'проблемы', 'проблем'] },
  categoryPair: { groupHead: 'Группа негатива', groupTitle: 'Группа категорий основного негатива', nameHead: 'Категория', nameTitle: 'Категория основного негатива', none: NO_CATEGORY_GROUP,
    unit: 'группы', names: ['категория', 'категории', 'категорий'], namesAccusative: ['категорию', 'категории', 'категорий'] },
};
const grouping = () => GROUPINGS[selectedCut];
const nameOf = (item) => item.name ?? item.key;
/* Ключ выбранной группы — отдельный префикс: не совпадёт с ключом пары */
const GROUP_KEY = '\u001e';
const groupKey = (group) => `${GROUP_KEY}${group}`;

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

function modeTabs(block, context) {
  return segmented({
    label: 'Вид прямой речи',
    options: [
      { value: 'frequent', label: 'Частотные' },
      { value: 'emerging', label: 'Новые' },
    ],
    selected: selectedMode,
    onSelect: (value) => {
      selectedMode = value;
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
  прочие сегменты — за ними по убыванию жалоб, «без сегмента» последней
*/
const SEGMENT_ORDER = metricSegments();
const segmentRank = (key) => (SEGMENT_ORDER.includes(key) ? SEGMENT_ORDER.indexOf(key) : SEGMENT_ORDER.length);

function segmentColumns(cards) {
  const totals = new Map();
  for (const card of cards) for (const { code, count } of card.segments) totals.set(segmentKey(code), (totals.get(segmentKey(code)) ?? 0) + count);
  return [...totals].sort((left, right) => (left[0] === '') - (right[0] === '') || segmentRank(left[0]) - segmentRank(right[0])
    || right[1] - left[1] || left[0].localeCompare(right[0], 'ru'))
    .map(([key]) => key || null);
}

const countCell = (value) => element('td', 'problem-table__count', value ? formatCount(value) : '—');

/*
  J-120: частотность — мини-график в одной ячейке: столбик на шаг периода, вид столбиков урона динамики VOC
  (красный градиент, гаснет к оси). Шкала общая для видимых строк — высоты сравнимы между проблемами
*/
const bucketCount = (item, { from, to }) => item.rows.filter(({ appeal_date: date }) => date >= from && date <= to).length;
const bucketCaption = (bucket) => (selectedScale === 'month' ? formatBucket(bucket.from, 'month') : formatInterval(bucket));

function sparkCell(item, columns) {
  const cell = element('td', 'problem-table__spark');
  const values = columns.buckets.map((bucket) => bucketCount(item, bucket));
  cell.append(miniBars(values, {
    peak: columns.peak,
    /* J-123: позитив — зелёным, жалобы — красным, как столбики урона */
    tone: item.positive ? 'positive' : 'negative',
    titles: columns.buckets.map((bucket, index) => `${bucketCaption(bucket)}: ${complaints(values[index])}`),
    label: `Жалобы ${selectedScale === 'month' ? 'по месяцам' : 'по неделям'}: ${columns.buckets
      .map((bucket, index) => `${bucketCaption(bucket)} — ${formatCount(values[index])}`).join(', ')}`,
  }));
  return cell;
}
const valueShare = (found) => (found ? `${found.value} · ${formatShare(found.share)}` : '—');

/* J-120: частая версия — номер и сектор её доли среди жалоб проблемы; процент — в подсказке */
function versionCell(found, positive = false) {
  if (!found) return textCell('—');
  const cell = element('td', 'problem-table__version');
  const body = element('span', 'problem-table__version-body');
  body.append(element('span', null, found.value), sharePie(found.share, { tone: positive ? 'positive' : 'negative', label: `Версия ${found.value}: ${formatShare(found.share)} ${positive ? 'отзывов' : 'жалоб проблемы'}` }));
  cell.append(body);
  return cell;
}

function textCell(text, className = 'problem-table__text') {
  const cell = element('td', className);
  const value = element('span', null, text);
  if (text !== '—') value.title = text;
  cell.append(value);
  return cell;
}

/*
  J-114: строка таблицы — проблема разреза. Первая колонка — кнопка выбора (лента справа, D-26: выбор — подложкой строки и жирным названием);
  дальше жалобы с долей и треугольником (J-29), сегменты, iOS / Android и частая версия у АБМ, частый триггер
  с долей в жалобах проблемы, когда жалоб больше обычного и частотность по неделям или месяцам
*/
function problemRow(item, { label, columns, selected, onSelect, domainCell = null }) {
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
  button.setAttribute('aria-label', `${item.group ? `${item.group}: ` : ''}${nameOf(item)}. ${complaints(item.count)} за период${Number.isFinite(item.previousCount) ? `, было ${formatCount(item.previousCount)}` : ''}, ${formatShare(item.currentShare)}, ${trend.label}. ${comments(item.feed.length)}. Показать комментарии`);
  button.append(nameOf(item));
  head.append(button);

  const total = element('td', 'problem-table__total');
  const totalBody = element('div', 'problem-table__total-body');
  const frequency = element('span', 'verbatim-card__frequency');
  frequency.append(element('strong', null, formatCount(item.count)));
  if (Number.isFinite(item.previousCount)) frequency.append(element('small', null, `было ${formatCount(item.previousCount)}`));
  total.append(totalBody);
  totalBody.append(frequency, delta({ text: formatShare(item.currentShare), direction: trend.direction, tone: trend.tone, caption: trend.label, plain: true, triangle: true }));

  const bySegment = new Map(item.segments.map(({ code, count }) => [segmentKey(code), count]));
  if (domainCell) row.append(domainCell);
  /* J-120: частотность — сразу за числом жалоб: динамика читается рядом с итогом */
  row.append(head, total, sparkCell(item, columns), ...columns.segments.map((code) => countCell(bySegment.get(segmentKey(code)))));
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
  row.append(th(groupHead, groupTitle), th(nameHead, nameTitle));
  row.append(th('Жалоб', 'Жалоб за период, было — за прошлый; доля — от всех оценок среза'));
  row.append(th('Частотность', `Жалобы ${selectedScale === 'month' ? 'по месяцам' : 'по неделям'}: столбик на шаг, высота — от максимума среди строк таблицы`));
  for (const code of columns.segments) {
    const cell = th(code ?? 'Без сегм.', code ? context.label('segment', code) : 'Без сегмента');
    row.append(cell);
  }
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

/*
  J-119: группы ФО собираются из уже посчитанных строк, без второго расчёта карточек. Число жалоб ФО — уникальные
  оценки её проблем. «Частотные» — ФО по числу жалоб, «Новые» — по самой новой проблеме ФО; «Без ФО» — в конце
*/
/* J-121: лента группы — комментарии всех её значений, каждая оценка один раз, свежие сверху, как у значения */
const feedOrder = (left, right) => right.date.localeCompare(left.date) || left.rating - right.rating || left.id.localeCompare(right.id);

function domainGroups(cards) {
  const byDomain = new Map();
  cards.forEach((item, index) => {
    if (!byDomain.has(item.group)) byDomain.set(item.group, { domain: item.group, items: [], rows: new Set(), feed: new Map(), first: index });
    const group = byDomain.get(item.group);
    group.items.push(item);
    for (const row of item.rows) group.rows.add(row);
    for (const entry of item.feed) group.feed.set(entry.id, entry);
  });
  const rank = selectedMode === 'frequent'
    ? (left, right) => right.rows.size - left.rows.size || left.first - right.first
    : (left, right) => left.first - right.first;
  const none = grouping().none;
  return [...byDomain.values()]
    /* «Без ФО» / «Без группы» — после групп жалоб, «Позитив» — последней: это не жалобы (J-123) */
    .sort((left, right) => (left.domain === POSITIVE_GROUP) - (right.domain === POSITIVE_GROUP)
      || (left.domain === none) - (right.domain === none) || rank(left, right))
    .map(({ domain, items, rows, feed }) => ({
      domain, items, count: rows.size,
      /* Группа в ленте — как значение: ключ, название и комментарии */
      entry: { key: groupKey(domain), name: domain, group: null, isGroup: true, feed: [...feed.values()].sort(feedOrder) },
    }));
}

/*
  Ячейка группы — на всю высоту группы; число жалоб — уникальные оценки, а не сумма значений.
  J-121: группа — кнопка: клик раскрывает все её значения и показывает в ленте комментарии всей группы,
  повторный клик сворачивает и возвращает выбор первому значению; выбор — подложкой и жирным (D-26)
*/
function domainHead(group, { rowSpan, selected, expandable, onSelect }) {
  const cell = element('th', `problem-table__domain${selected ? ' is-selected' : ''}`);
  cell.setAttribute('scope', 'rowgroup');
  cell.rowSpan = rowSpan;
  const button = element('button', 'problem-table__group');
  button.type = 'button';
  button.dataset.domain = group.domain;
  button.setAttribute('aria-pressed', String(selected));
  button.setAttribute('aria-controls', FEED_ID);
  if (expandable) button.setAttribute('aria-expanded', String(selected));
  button.setAttribute('aria-label', `${group.domain}. ${complaints(group.count)}, ${comments(group.entry.feed.length)}. ${selected ? 'Свернуть' : 'Показать все значения и комментарии группы'}`);
  button.append(element('span', 'problem-table__domain-name', group.domain));
  if (Number.isFinite(group.count)) button.append(element('small', 'problem-table__domain-count', complaints(group.count)));
  button.addEventListener('click', (event) => {
    event.stopPropagation?.();
    onSelect();
  });
  cell.append(button);
  return cell;
}

function toggleRow(group, { open, hidden, colSpan, onToggle }) {
  const row = element('tr', 'problem-table__toggle-row');
  const head = element('th', 'problem-table__problem');
  head.setAttribute('scope', 'row');
  const { names, namesAccusative, groupHead } = grouping();
  const button = element('button', 'problem-table__toggle', open ? 'Свернуть' : `Ещё ${formatCount(hidden)} ${plural(hidden, names)}`);
  button.type = 'button';
  button.dataset.domain = group.domain;
  button.setAttribute('aria-expanded', String(open));
  button.setAttribute('aria-label', open ? `Свернуть: ${groupHead} ${group.domain}` : `Показать ещё ${formatCount(hidden)} ${plural(hidden, namesAccusative)}: ${groupHead} ${group.domain}`);
  button.addEventListener('click', onToggle);
  head.append(button);
  const rest = element('td');
  rest.colSpan = colSpan;
  row.append(head, rest);
  return row;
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
  content.append(column, feed);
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
  /* J-49: выбранный на графике день меняет только группу аналитики, прямая речь — за период */
  if (context.slice.length === 0) {
    block.setState(EMPTY);
    return;
  }
  /* Гранулярность — справа, как у остальных блоков; разрез и вид — рядом */
  const head = (extra = {}) => block.setHead({ controls: [cutTabs(block, context), modeTabs(block, context), scaleTabs(block, context)], ...extra });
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

  const cards = buildProblemCards(
    context.previousSlice,
    context.slice,
    context.period,
    context.verbatim.data,
    selectedMode,
    { cut: selectedCut, limit: Infinity, reference: context.reference },
  );
  /* Табы остаются и у пустого режима или разреза: иначе из него не вернуться */
  if (!cards.length) {
    head();
    const marked = CUT_OPTIONS.find(({ value }) => value === selectedCut).empty;
    block.setContent(unavailable(
      selectedMode === 'emerging' ? 'Новых тем в этом периоде нет' : 'Нет размеченной прямой речи',
      `Для выбранного среза нет комментариев ${marked}.`,
    ));
    return;
  }

  /*
    J-119, J-121: строки сгруппированы — ФО и её проблемы или группа негатива и её категории; порядок групп тем же
    видом, «Без ФО» / «Без группы» — последней. «Показать ещё» под таблицей добавляет группы, кнопка в группе
    или клик по группе раскрывает её значения
  */
  const groups = domainGroups(cards);
  const groupItems = (group) => (!state.expanded.has(group.domain) ? group.items.slice(0, DOMAIN_TOP) : group.items);
  const visibleGroups = () => groups.slice(0, state.shown);
  const visible = () => visibleGroups().flatMap(groupItems);
  const firstItem = () => groups[0].items[0];
  /* Выбранная проблема или группа остаётся видимой: скрытая списком она уступает выбор первой */
  const keepSelection = () => {
    if (visible().some(({ key }) => key === state.selected)) return false;
    if (visibleGroups().some(({ entry }) => entry.key === state.selected)) return false;
    state.selected = firstItem().key;
    state.feedShown = FEED_PAGE;
    return true;
  };
  keepSelection();

  const content = element('div', 'verbatim-problems');
  const column = element('div', 'verbatim-problems__list');
  const scroll = element('div', 'problem-table-scroll');
  const table = element('table', 'problem-table');
  table.classList.add('problem-table--grouped');
  const columns = {
    segments: segmentColumns(cards),
    os: context.state.channel === CHANNEL_WITH_OS,
    buckets: buildTimeSeries([], context.period, selectedScale),
  };
  const body = element('tbody');
  table.append(tableHead(context, columns), body);
  /* Шкала подсветки — по видимым строкам: раскрытие списка её пересчитывает */
  const peakOf = () => Math.max(1, ...visible().flatMap((item) => columns.buckets.map((bucket) => bucketCount(item, bucket))));
  scroll.append(table);
  const buttons = element('div', 'verbatim-problems__actions');
  /* Слот ленты: выбор проблемы меняет только его содержимое, таблица и фокус остаются */
  const feedSlot = element('div', 'verbatim-problems__feed');
  const byKey = (key) => cards.find((item) => item.key === key) ?? groups.find(({ entry }) => entry.key === key)?.entry;
  const showFeed = (item) => feedSlot.replaceChildren(feedPanel(item, state, context.label));
  showFeed(byKey(state.selected));

  const select = (item) => {
    if (state.selected === item.key) return;
    state.selected = item.key;
    state.feedShown = FEED_PAGE;
    showFeed(item);
    paint(item.key);
  };
  const buttonOf = (key) => [...body.querySelectorAll('.problem-table__name')].find((node) => node.dataset.problemKey === key);
  const toggleOf = (domain) => [...body.querySelectorAll('.problem-table__toggle')].find((node) => node.dataset.domain === domain);
  const groupButtonOf = (domain) => [...body.querySelectorAll('.problem-table__group')].find((node) => node.dataset.domain === domain);
  /* Клик по группе: выбрать её и раскрыть; повторный — свернуть и вернуть выбор первому значению */
  const selectGroup = (group) => {
    const selectedNow = state.selected === group.entry.key;
    if (selectedNow) {
      state.expanded.delete(group.domain);
      state.selected = group.items[0].key;
    } else {
      state.expanded.add(group.domain);
      state.selected = group.entry.key;
    }
    state.feedShown = FEED_PAGE;
    showFeed(byKey(state.selected));
    paint();
    groupButtonOf(group.domain)?.focus();
  };
  const columnCount = () => 3 + columns.segments.length + (columns.os ? 3 : 0) + 2 + 1;

  const groupRows = (group) => {
    const items = groupItems(group);
    const hidden = group.items.length - DOMAIN_TOP;
    const toggle = hidden > 0;
    const domainCell = domainHead(group, {
      rowSpan: items.length + (toggle ? 1 : 0), selected: state.selected === group.entry.key, expandable: toggle, onSelect: () => selectGroup(group),
    });
    const rows = items.map((item, index) => problemRow(item, {
      label: context.label, columns, selected: item.key === state.selected, onSelect: () => select(item),
      domainCell: index === 0 ? domainCell : null,
    }));
    if (toggle) {
      const open = state.expanded.has(group.domain);
      rows.push(toggleRow(group, { open, hidden, colSpan: columnCount() - 2, onToggle: () => {
        if (open) state.expanded.delete(group.domain);
        else state.expanded.add(group.domain);
        if (keepSelection()) showFeed(byKey(state.selected));
        const firstNew = open ? null : group.items[DOMAIN_TOP]?.key;
        paint(firstNew);
        if (!firstNew) toggleOf(group.domain)?.focus();
      } }));
    }
    return rows;
  };

  const paint = (focusKey = null) => {
    columns.peak = peakOf();
    body.replaceChildren(...visibleGroups().flatMap(groupRows));
    if (focusKey) buttonOf(focusKey)?.focus();
    buttons.replaceChildren();
    const { unit } = grouping();
    if (state.shown < groups.length) {
      buttons.append(moreButton('verbatim-problems__more', 'Показать ещё', () => {
        const firstNew = state.shown;
        state.shown += PROBLEM_PAGE;
        paint();
        buttonOf(groups[firstNew]?.items[0]?.key)?.focus();
      }, `Показать ещё ${unit}`));
    }
    if (state.shown > PROBLEM_PAGE) {
      buttons.append(moreButton('verbatim-problems__collapse', 'Скрыть', () => {
        state.shown = PROBLEM_PAGE;
        if (keepSelection()) showFeed(byKey(state.selected));
        paint();
        buttons.querySelector('.verbatim-problems__more')?.focus();
      }, `Скрыть дополнительные ${unit}`));
    }
  };
  paint();
  column.append(scroll, buttons);
  content.append(column, feedSlot);
  head({ ai: true });
  block.setContent(content);
}
