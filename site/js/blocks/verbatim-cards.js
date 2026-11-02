import { EMPTY, ERROR, LOADING, stateText } from '../block.js';
import { delta } from '../components/delta.js';
import { icon } from '../icons.js';
import { tag } from '../components/tag.js';
import { element, withFullLabel } from '../dom.js';
import { formatCount, formatDate, formatShare, plural, quoted } from '../format.js';
import { segmented } from '../components/segmented.js';
import { sparkline } from '../components/sparkline.js';
import { buildProblemCards, nextProblemQuote } from '../verbatim.js';

let selectedMode = 'frequent';
let selectedCut = 'problem';
const WIDE_ROW = 960;
const layouts = new WeakMap();

const pageSizeOf = (block) => {
  const width = block.element?.querySelector('.card__body')?.getBoundingClientRect().width ?? 0;
  return width > 0 && width < WIDE_ROW ? 3 : 4;
};

/* ResizeObserver смотрит только переход 3↔4: высота и смена цитаты не вызывают render. */
function watchLayout(block, context, columns) {
  if (!block.element || typeof ResizeObserver === 'undefined') return;
  let layout = layouts.get(block);
  if (!layout) {
    layout = { context, columns };
    layout.observer = new ResizeObserver(() => {
      if (pageSizeOf(block) === layout.columns) return;
      const active = document.activeElement;
      const inside = block.element.contains(active);
      const key = inside ? active?.dataset?.problemKey : null;
      const label = inside ? active?.dataset?.label : null;
      const wasMore = inside && active?.classList.contains('verbatim-problems__more');
      const wasHide = inside && active?.classList.contains('verbatim-problems__collapse');
      renderVerbatimCards(block, layout.context);
      const nodes = [...block.element.querySelectorAll('.verbatim-card')];
      if (key) (nodes.find((node) => node.dataset.problemKey === key) ?? nodes.at(-1))?.focus();
      else if (label) [...block.element.querySelectorAll('.segmented__tab')].find((tab) => tab.dataset.label === label)?.focus();
      else if (wasMore || wasHide) (block.element.querySelector(wasMore ? '.verbatim-problems__more' : '.verbatim-problems__collapse')
        ?? block.element.querySelector('.verbatim-problems__more') ?? nodes[0])?.focus();
    });
    layouts.set(block, layout);
    layout.observer.observe(block.element.querySelector('.card__body'));
  }
  layout.context = context;
  layout.columns = columns;
}
const viewStates = new WeakMap();

function viewState(block, context, pageSize) {
  const key = JSON.stringify([context.state.channel, context.period, context.state.filters, selectedCut, selectedMode]);
  let state = viewStates.get(block);
  if (state?.key !== key) {
    state = { key, shown: pageSize, pageSize, quotes: new Map() };
    viewStates.set(block, state);
  }
  if (state.pageSize !== pageSize) {
    state.shown = Math.ceil(state.shown / state.pageSize) * pageSize;
    state.pageSize = pageSize;
  }
  return state;
}

/* Тег карточки — значение выбранного разреза; ДКО — категория основного негатива оценки (R-38, R-49) */
export const CUT_OPTIONS = [
  { value: 'problem', label: 'Проблематика', empty: 'с проблематикой' },
  { value: 'domain', label: 'ФО', title: 'Функциональная область', empty: 'с функциональной областью' },
  { value: 'category', label: 'ДКО', title: 'Категория основного негатива', empty: 'с категорией негатива' },
];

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
export function shareTrend(shareDelta) {
  if (shareDelta === null) return { direction: 'flat', tone: 'neutral', label: 'нет данных прошлого периода' };
  /* Разность долей на границе может отличаться на погрешность float. */
  const neutral = Math.abs(shareDelta) <= 0.1 + 1e-12;
  if (shareDelta > 0) return { direction: 'up', tone: neutral ? 'neutral' : 'negative', label: 'доля выросла' };
  if (shareDelta < 0) return { direction: 'down', tone: neutral ? 'neutral' : 'positive', label: 'доля снизилась' };
  return { direction: 'flat', tone: 'neutral', label: 'доля без изменения' };
}

const complaints = (count) => `${formatCount(count)} ${plural(count, ['жалоба', 'жалобы', 'жалоб'])}`;
/* Разные тексты комментариев, которые листает клик, — не число жалоб: пустые и повторы не считаются */
const comments = (count) => `${formatCount(count)} ${plural(count, ['комментарий', 'комментария', 'комментариев'])}`;
const TREND_SCALE = { day: 'по дням', week: 'по неделям', month: 'по месяцам', quarter: 'по кварталам' };

/* Обрезанный краем периода интервал в жалобах всегда выглядит провалом: при двух целых точках он не рисуется */
const trendBuckets = (item) => {
  const whole = (item.trend ?? []).filter(({ partial }) => !partial);
  return whole.length > 1 ? whole : item.trend ?? [];
};

/* J-51: динамика жалоб за период — sparkline шага `problemTrendScale`; без двух точек форму не показать */
function trendLine(item, tone) {
  const values = trendBuckets(item).map(({ count }) => count);
  if (values.length < 2) return null;
  const trend = sparkline(values, { tone, domain: { min: 0, max: Math.max(1, ...values) } });
  trend.classList.add('verbatim-card__trend');
  return trend;
}

const spokenTrend = (item) => {
  const buckets = trendBuckets(item);
  return buckets.length > 1
    ? ` Динамика жалоб${TREND_SCALE[item.trendScale] ? ` ${TREND_SCALE[item.trendScale]}` : ''}: ${buckets.map(({ count }) => formatCount(count)).join(', ')}.`
    : '';
};

/* Цитата — `quoted` из format.js: та же, что при копировании отзыва из детализации (J-44) */
export { quoted };

/* Оценка именно цитируемого отзыва: пять звёзд, заполнено по mark. */
function quoteStars(item) {
  const stars = element('span', 'verbatim-card__rating');
  stars.setAttribute('role', 'img');
  stars.setAttribute('aria-label', `Оценка отзыва: ${item.quoteRating} из 5`);
  for (let index = 1; index <= 5; index += 1) {
    stars.append(icon('star', `verbatim-card__star${index <= item.quoteRating ? ' verbatim-card__star--filled' : ''}`));
  }
  return stars;
}

const NO_SEGMENT = 'без сегмента';

/* Сегмент цитируемой оценки — кодом, полная подпись в подсказке (D-53) */
function quoteSource(item, label) {
  const source = element('p', 'verbatim-card__source');
  const code = element('span', null, item.quoteSegment ?? NO_SEGMENT);
  if (item.quoteSegment) withFullLabel(code, label('segment', item.quoteSegment));
  const date = element('time', 'verbatim-card__date', formatDate(item.quoteDate));
  if (item.quoteDate) date.setAttribute('datetime', item.quoteDate);
  source.append(date, ' · ', code);
  return source;
}

const spokenSegment = (item, label) => {
  if (!item.quoteSegment) return NO_SEGMENT;
  const full = label('segment', item.quoteSegment);
  return full && full !== item.quoteSegment ? `сегмент ${item.quoteSegment} — ${full}` : `сегмент ${item.quoteSegment}`;
};

/*
  J-23: оценка цитируемого отзыва и его метаданные. J-51: карточка — вход в отзывы проблемы
  (клик листает их комментарии, их число видно), частотность за период к прошлому и динамика жалоб
*/
function problemCard(item, { label = (dimension, code) => code, onQuote } = {}) {
  const trend = shareTrend(item.shareDelta);
  const card = element('article', `verbatim-card tone--${trend.tone}`);
  card.dataset.problemKey = item.key;
  card.setAttribute('tabindex', '0');
  const interactive = item.quoteOptions?.length > 1;
  const updateLabel = () => card.setAttribute(
    'aria-label',
    `${item.key}. ${formatShare(item.currentShare)}, ${trend.label}. ${complaints(item.count)} за период${Number.isFinite(item.previousCount) ? `, было ${formatCount(item.previousCount)}` : ''}.${spokenTrend(item)} ${comments(item.quoteOptions?.length ?? 1)}. Оценка отзыва: ${item.quoteRating} из 5, ${formatDate(item.quoteDate)}. Цитата: ${item.quote} — ${spokenSegment(item, label)}.${interactive ? ' Показать другую цитату.' : ''}`,
  );
  updateLabel();
  card.title = item.quote;

  const head = element('div', 'verbatim-card__head');
  head.append(tag(item.key, trend.tone));
  const share = element('span', 'verbatim-card__share');
  share.append(
    delta({ text: formatShare(item.currentShare), direction: trend.direction, tone: trend.tone, caption: trend.label, plain: true, triangle: true }),
    element('small', null, 'Доля с обратной связью'),
  );
  head.append(share);

  const quote = element('blockquote', 'verbatim-card__quote', quoted(item.quote));
  const source = quoteSource(item, label);
  const reviewCount = element('span', 'verbatim-card__reviews', comments(item.quoteOptions?.length ?? 1));
  if (interactive) reviewCount.title = 'Клик по карточке покажет другой комментарий';
  const stars = quoteStars(item);
  if (interactive) {
    card.setAttribute('role', 'button');
    quote.setAttribute('aria-live', 'polite');
    const rotate = () => {
      const chosen = nextProblemQuote(item, item.quote);
      item = { ...item, ...chosen };
      quote.textContent = quoted(item.quote);
      source.replaceChildren(...quoteSource(item, label).childNodes, reviewCount);
      const updatedStars = quoteStars(item);
      stars.replaceChildren(...updatedStars.childNodes);
      stars.setAttribute('aria-label', updatedStars.getAttribute('aria-label'));
      card.title = item.quote;
      updateLabel();
      onQuote?.(chosen);
    };
    card.addEventListener('click', rotate);
    card.addEventListener('keydown', (event) => {
      if ((event.key !== 'Enter' && event.key !== ' ') || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      if (event.repeat) return;
      rotate();
    });
  }
  source.append(reviewCount);
  const total = element('div', 'verbatim-card__count');
  const frequency = element('span', 'verbatim-card__frequency');
  frequency.append(element('span', null, 'Жалоб за период'), element('strong', null, formatCount(item.count)));
  if (Number.isFinite(item.previousCount)) frequency.append(element('small', null, `было ${formatCount(item.previousCount)}`));
  total.append(frequency);
  const line = trendLine(item, trend.tone);
  if (line) {
    line.setAttribute('aria-hidden', 'true');
    total.append(line);
  }
  card.append(head, stars, quote, source, total);
  return card;
}

const SKELETON_ITEM = { key: '\u00a0', quoteSegment: '\u00a0', quoteDate: '2026-01-01', quoteRating: 3, currentShare: 0, shareDelta: 0, count: 0, quote: '\u00a0', trendScale: 'month', trend: [{ count: 0 }, { count: 0 }] };

function skeletonCards(columns) {
  const list = element('div', 'verbatim-cards');
  list.setAttribute('aria-hidden', 'true');
  list.style.setProperty('--problem-columns', String(columns));
  for (let index = 0; index < columns; index += 1) {
    const card = problemCard(SKELETON_ITEM);
    card.classList.add('verbatim-card--skeleton');
    card.removeAttribute('tabindex');
    card.removeAttribute('title');
    list.append(card);
  }
  return list;
}

function unavailable(message, detail) {
  const state = element('div', 'verbatim-unavailable');
  state.setAttribute('role', 'status');
  state.append(stateText('title', message), stateText('detail', detail));
  return state;
}

export function renderVerbatimCards(block, context) {
  const pageSize = pageSizeOf(block);
  watchLayout(block, context, pageSize);
  const state = viewState(block, context, pageSize);
  block.setHead();
  /* J-49: выбранный на графике день меняет только группу аналитики, прямая речь — за период */
  if (context.slice.length === 0) {
    block.setState(EMPTY);
    return;
  }
  const head = (extra = {}) => block.setHead({ controls: [cutTabs(block, context), modeTabs(block, context)], ...extra });
  if (context.verbatim.status === 'idle') context.requestVerbatim();
  if (context.verbatim.status === 'idle' || context.verbatim.status === 'loading') {
    head();
    block.setState(LOADING, skeletonCards(pageSize));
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

  const list = element('div', 'verbatim-cards');
  list.style.setProperty('--problem-columns', String(pageSize));
  const content = element('div', 'verbatim-problems');
  content.append(list);
  const appendCards = (from, to) => {
    for (const item of cards.slice(from, to)) {
      const saved = state.quotes.get(item.key);
      const current = saved && item.quoteOptions.find(({ quote, quoteSegment }) => quote === saved.quote && quoteSegment === saved.quoteSegment);
      if (saved && !current) state.quotes.delete(item.key);
      list.append(problemCard({ ...item, ...current }, {
        label: context.label, onQuote: (quote) => state.quotes.set(item.key, quote),
      }));
    }
  };
  appendCards(0, state.shown);
  const buttons = element('div', 'verbatim-problems__actions');
  const updateButtons = () => {
    buttons.replaceChildren();
    if (state.shown < cards.length) {
      const more = element('button', 'verbatim-detail__more verbatim-problems__more', 'Показать ещё');
      more.type = 'button';
      more.addEventListener('click', () => {
        const firstNew = list.children.length;
        state.shown += pageSize;
        appendCards(firstNew, state.shown);
        updateButtons();
        list.children[firstNew]?.focus();
      });
      buttons.append(more);
    }
    if (state.shown > pageSize) {
      const hide = element('button', 'verbatim-detail__more verbatim-problems__collapse', 'Скрыть');
      hide.type = 'button';
      hide.setAttribute('aria-label', 'Скрыть дополнительные карточки топа проблем');
      hide.addEventListener('click', () => {
        state.shown = pageSize;
        [...list.children].slice(pageSize).forEach((card) => card.remove());
        updateButtons();
        buttons.querySelector('.verbatim-problems__more')?.focus();
      });
      buttons.append(hide);
    }
  };
  updateButtons();
  if (buttons.children.length) content.append(buttons);
  head({ ai: true });
  block.setContent(content);
}
