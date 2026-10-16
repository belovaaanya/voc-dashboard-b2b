import { EMPTY, ERROR, LOADING } from '../block.js';
import { delta } from '../components/delta.js';
import { focusChip } from '../components/focus-chip.js';
import { sparkline } from '../components/sparkline.js';
import { tag } from '../components/tag.js';
import { element, withFullLabel } from '../dom.js';
import { focusedContext } from '../focus.js';
import { formatBucket, formatCount, formatDate, formatDateRange, formatShare, plural } from '../format.js';
import { segmented } from '../components/segmented.js';
import { buildProblemCards, nextProblemQuote } from '../verbatim.js';

let selectedMode = 'frequent';
let selectedCut = 'problem';
const PAGE_SIZE = 5;
const viewStates = new WeakMap();

function viewState(block, context) {
  const key = JSON.stringify([context.state.channel, context.period, context.state.filters, context.state.focus, selectedCut, selectedMode]);
  let state = viewStates.get(block);
  if (state?.key !== key) {
    state = { key, shown: PAGE_SIZE, quotes: new Map() };
    viewStates.set(block, state);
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

/* Рост доли жалобы — плохо: тон обратный направлению */
export function shareTrend(shareDelta, day = false) {
  if (shareDelta === null) return { direction: 'flat', tone: 'neutral', label: day ? 'нет данных предыдущих рабочих дней' : 'нет данных прошлого периода' };
  if (shareDelta > 0) return { direction: 'up', tone: 'negative', label: 'доля выросла' };
  if (shareDelta < 0) return { direction: 'down', tone: 'positive', label: 'доля снизилась' };
  return { direction: 'flat', tone: 'neutral', label: 'доля без изменения' };
}

const complaints = (count) => `${formatCount(count)} ${plural(count, ['жалоба', 'жалобы', 'жалоб'])}`;
const TREND_CAPTION = { week: 'По неделям', month: 'По месяцам', quarter: 'По кварталам' };

/* Тренд — число жалоб по интервалам; значения точек — в подсказке строки, по одной точке линии не строится (R-21) */
function trendRow(item, tone) {
  const row = element('div', 'verbatim-card__trend');
  const bucket = ({ from, to, partial }) => (partial ? formatDateRange(from, to) : formatBucket(from, item.trendScale));
  const values = item.trend.map((point) => `${bucket(point)} — ${formatCount(point.count)}`).join(', ');
  row.title = values;
  row.append(element('span', null, TREND_CAPTION[item.trendScale]));
  if (item.trend.length > 1) row.append(sparkline(item.trend.map(({ count }) => count), { tone }));
  return { row, spoken: `Жалоб ${TREND_CAPTION[item.trendScale].toLowerCase()}: ${values}` };
}

const NO_SEGMENT = 'без сегмента';

/* Сегмент цитируемой оценки — кодом, полная подпись в подсказке (D-53) */
function quoteSource(item, label) {
  const source = element('p', 'verbatim-card__source');
  const code = element('span', null, item.quoteSegment ?? NO_SEGMENT);
  if (item.quoteSegment) withFullLabel(code, label('segment', item.quoteSegment));
  source.append('— ', code);
  return source;
}

const spokenSegment = (item, label) => {
  if (!item.quoteSegment) return NO_SEGMENT;
  const full = label('segment', item.quoteSegment);
  return full && full !== item.quoteSegment ? `сегмент ${item.quoteSegment} — ${full}` : `сегмент ${item.quoteSegment}`;
};

/* За выбранный день тренд из одной точки не строится: под итогом жалоб дня строки тренда нет (R-41) */
function problemCard(item, { day = false, label = (dimension, code) => code, onQuote } = {}) {
  const trend = shareTrend(item.shareDelta, day);
  const card = element('article', `verbatim-card tone--${trend.tone}`);
  const shownTrend = day ? null : trendRow(item, trend.tone);
  card.setAttribute('tabindex', '0');
  const interactive = item.quoteOptions?.length > 1;
  const updateLabel = () => card.setAttribute(
    'aria-label',
    `${item.key}. ${formatShare(item.currentShare)}, ${trend.label}. ${complaints(item.count)} за ${day ? 'день' : 'период'}. Цитата: ${item.quote} — ${spokenSegment(item, label)}.${shownTrend ? ` ${shownTrend.spoken}.` : ''}${interactive ? ' Показать другую цитату.' : ''}`,
  );
  updateLabel();
  card.title = item.quote;

  const head = element('div', 'verbatim-card__head');
  head.append(tag(item.key, trend.tone, { truncate: true }));
  const share = element('span', 'verbatim-card__share');
  share.append(
    delta({ text: formatShare(item.currentShare), direction: trend.direction, tone: trend.tone, caption: trend.label, plain: true, triangle: true }),
    element('small', null, 'Доля от ОС'),
  );
  head.append(share);

  const quote = element('blockquote', 'verbatim-card__quote', `“${item.quote}”`);
  const source = quoteSource(item, label);
  if (interactive) {
    card.setAttribute('role', 'button');
    quote.setAttribute('aria-live', 'polite');
    const rotate = () => {
      const chosen = nextProblemQuote(item, item.quote);
      item = { ...item, ...chosen };
      quote.textContent = `“${item.quote}”`;
      source.replaceChildren(...quoteSource(item, label).childNodes);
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
  const total = element('div', 'verbatim-card__count');
  total.append(element('span', null, day ? 'Жалоб за день' : 'Жалоб за период'), element('strong', null, formatCount(item.count)));
  /* Сначала итог жалоб, под ним их ход по интервалам: подпись тренда читается продолжением итога */
  card.append(head, quote, source, total, ...(shownTrend ? [shownTrend.row] : []));
  return card;
}

const SKELETON_ITEM = { key: '\u00a0', quoteSegment: '\u00a0', currentShare: 0, shareDelta: 0, count: 0, quote: '\u00a0', trendScale: 'month', trend: [{ count: 0 }, { count: 0 }] };
const SKELETON_CARDS = 5;

function skeletonCards() {
  const list = element('div', 'verbatim-cards');
  list.setAttribute('aria-hidden', 'true');
  for (let index = 0; index < SKELETON_CARDS; index += 1) {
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
  state.append(element('p', 'state__title', message), element('p', 'state__detail', detail));
  return state;
}

/** Выбранный день (R-41): карточки — за него, доля сравнивается с окном его коридора, как у антидрайверов (D-50). */
function dayComparison(view) {
  return view.previousPeriod ? `Доля сравнивается с рабочими днями ${formatDateRange(view.previousPeriod.from, view.previousPeriod.to)}` : undefined;
}

export function renderVerbatimCards(block, context) {
  const state = viewState(block, context);
  block.setHead();
  if (context.slice.length === 0 && !context.state.focus) {
    block.setState(EMPTY);
    return;
  }
  const view = focusedContext(context);
  const day = Boolean(context.state.focus);
  const chip = day ? focusChip(context, dayComparison(view)) : null;
  const head = (extra = {}) => block.setHead({ controls: [chip, cutTabs(block, context), modeTabs(block, context)].filter(Boolean), ...extra });
  if (view.slice.length === 0) {
    block.setHead({ controls: chip });
    block.setContent(unavailable(`Нет оценок за ${formatDate(context.state.focus)}`, 'Выберите другой день или сбросьте дату.'));
    return;
  }
  if (context.verbatim.status === 'idle') context.requestVerbatim();
  if (context.verbatim.status === 'idle' || context.verbatim.status === 'loading') {
    head();
    block.setState(LOADING, skeletonCards());
    return;
  }
  if (context.verbatim.status === 'error') {
    block.setState(ERROR, context.verbatim.error);
    return;
  }

  const cards = buildProblemCards(
    view.previousSlice,
    view.slice,
    view.period,
    context.verbatim.data,
    selectedMode,
    { cut: selectedCut, limit: Infinity, reference: context.reference },
  );
  /* Табы остаются и у пустого режима или разреза: иначе из него не вернуться */
  if (!cards.length) {
    head();
    const scope = day ? `за ${formatDate(context.state.focus)}` : 'в этом периоде';
    const marked = CUT_OPTIONS.find(({ value }) => value === selectedCut).empty;
    block.setContent(unavailable(
      selectedMode === 'emerging' ? `Новых тем ${scope} нет` : `Нет размеченной прямой речи${day ? ` ${scope}` : ''}`,
      `${day ? 'За выбранный день' : 'Для выбранного среза'} нет комментариев ${marked}.`,
    ));
    return;
  }

  const list = element('div', 'verbatim-cards');
  const content = element('div', 'verbatim-problems');
  content.append(list);
  const appendCards = (from, to) => {
    for (const item of cards.slice(from, to)) {
      const saved = state.quotes.get(item.key);
      const current = saved && item.quoteOptions.find(({ quote, quoteSegment }) => quote === saved.quote && quoteSegment === saved.quoteSegment);
      if (saved && !current) state.quotes.delete(item.key);
      list.append(problemCard({ ...item, ...current }, {
        day, label: context.label, onQuote: (quote) => state.quotes.set(item.key, quote),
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
        state.shown += PAGE_SIZE;
        appendCards(firstNew, state.shown);
        updateButtons();
        list.children[firstNew]?.focus();
      });
      buttons.append(more);
    }
    if (state.shown > PAGE_SIZE) {
      const hide = element('button', 'verbatim-detail__more verbatim-problems__collapse', 'Скрыть');
      hide.type = 'button';
      hide.setAttribute('aria-label', 'Скрыть дополнительные карточки топа проблем');
      hide.addEventListener('click', () => {
        state.shown = PAGE_SIZE;
        [...list.children].slice(PAGE_SIZE).forEach((card) => card.remove());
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
