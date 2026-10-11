import { EMPTY, ERROR, LOADING } from '../block.js';
import { delta } from '../components/delta.js';
import { focusChip } from '../components/focus-chip.js';
import { sparkline } from '../components/sparkline.js';
import { tag } from '../components/tag.js';
import { element } from '../dom.js';
import { focusedContext } from '../focus.js';
import { formatBucket, formatCount, formatDate, formatDateRange, formatShare, plural } from '../format.js';
import { segmented } from '../components/segmented.js';
import { buildProblemCards } from '../verbatim.js';

let selectedMode = 'frequent';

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

/* За выбранный день тренд из одной точки не строится: под итогом жалоб дня строки тренда нет (R-41) */
function problemCard(item, day = false) {
  const trend = shareTrend(item.shareDelta, day);
  const card = element('article', `verbatim-card tone--${trend.tone}`);
  const shownTrend = day ? null : trendRow(item, trend.tone);
  card.setAttribute('tabindex', '0');
  card.setAttribute(
    'aria-label',
    `${item.category}. ${formatShare(item.currentShare)}, ${trend.label}. ${complaints(item.count)} за ${day ? 'день' : 'период'}. Цитата: ${item.quote}${shownTrend ? ` ${shownTrend.spoken}` : ''}.`,
  );
  card.title = item.quote;

  const head = element('div', 'verbatim-card__head');
  head.append(tag(item.category, trend.tone));
  const share = element('span', 'verbatim-card__share');
  share.append(delta({ text: formatShare(item.currentShare), direction: trend.direction, tone: trend.tone, plain: true }), element('small', null, 'Доля от ОС'));
  head.append(share);

  const quote = element('blockquote', 'verbatim-card__quote', `“${item.quote}”`);
  const total = element('div', 'verbatim-card__count');
  total.append(element('span', null, day ? 'Жалоб за день' : 'Жалоб за период'), element('strong', null, formatCount(item.count)));
  /* Сначала итог жалоб, под ним их ход по интервалам: подпись тренда читается продолжением итога */
  card.append(head, quote, total, ...(shownTrend ? [shownTrend.row] : []));
  return card;
}

const SKELETON_ITEM = { category: '\u00a0', currentShare: 0, shareDelta: 0, count: 0, quote: '\u00a0', trendScale: 'month', trend: [{ count: 0 }, { count: 0 }] };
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
  block.setHead();
  if (context.slice.length === 0 && !context.state.focus) {
    block.setState(EMPTY);
    return;
  }
  const view = focusedContext(context);
  const day = Boolean(context.state.focus);
  const chip = day ? focusChip(context, dayComparison(view)) : null;
  const head = (extra = {}) => block.setHead({ controls: [chip, modeTabs(block, context)].filter(Boolean), ...extra });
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
  );
  /* Табы остаются и у пустого режима: иначе из него не вернуться */
  if (!cards.length) {
    head();
    const scope = day ? `за ${formatDate(context.state.focus)}` : 'в этом периоде';
    block.setContent(unavailable(
      selectedMode === 'emerging' ? `Новых тем ${scope} нет` : `Нет размеченной прямой речи${day ? ` ${scope}` : ''}`,
      day ? 'За выбранный день нет комментариев с категорией проблемы.' : 'Для выбранного среза нет комментариев с категорией проблемы.',
    ));
    return;
  }

  const list = element('div', 'verbatim-cards');
  for (const item of cards) list.append(problemCard(item, day));
  head({ ai: true });
  block.setContent(list);
}
