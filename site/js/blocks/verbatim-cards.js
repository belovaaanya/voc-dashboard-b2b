import { EMPTY, ERROR, LOADING } from '../block.js';
import { delta } from '../components/delta.js';
import { sparkline } from '../components/sparkline.js';
import { tag } from '../components/tag.js';
import { element } from '../dom.js';
import { formatImpact, formatShare } from '../format.js';
import { roundImpact } from '../round.js';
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
function trendDirection(shareDelta) {
  if (shareDelta > 0) return { direction: 'up', tone: 'negative', label: 'доля выросла' };
  if (shareDelta < 0) return { direction: 'down', tone: 'positive', label: 'доля снизилась' };
  return { direction: 'flat', tone: 'neutral', label: 'доля без изменения' };
}

function problemCard(item) {
  const impactTone = item.impact < 0 ? 'negative' : 'positive';
  const trend = trendDirection(item.shareDelta);
  const card = element('article', `verbatim-card verbatim-card--${impactTone}`);
  card.setAttribute('tabindex', '0');
  card.setAttribute(
    'aria-label',
    `${item.category}. ${formatShare(item.currentShare)}, ${trend.label}. Цитата: ${item.quote} Влияние на VOC ${formatImpact(roundImpact(item.impact))}`,
  );
  card.title = item.quote;

  const head = element('div', 'verbatim-card__head');
  head.append(tag(item.category, impactTone));
  const share = element('span', 'verbatim-card__share');
  share.append(delta({ text: formatShare(item.currentShare), direction: trend.direction, tone: trend.tone }), element('small', null, 'Доля от ОС'));
  head.append(share);

  const quote = element('blockquote', 'verbatim-card__quote', `“${item.quote}”`);
  const trendRow = element('div', 'verbatim-card__trend');
  trendRow.append(element('span', null, 'Тренд'), sparkline(item.trend.map(({ share }) => share), { tone: impactTone, domain: item.trendDomain }));
  const impact = element('div', 'verbatim-card__impact');
  impact.append(
    element('span', null, 'Влияние на VOC'),
    element('strong', null, formatImpact(roundImpact(item.impact))),
  );
  card.append(head, quote, trendRow, impact);
  return card;
}

function unavailable(message, detail) {
  const state = element('div', 'verbatim-unavailable');
  state.setAttribute('role', 'status');
  state.append(element('p', 'state__title', message), element('p', 'state__detail', detail));
  return state;
}

export function renderVerbatimCards(block, context) {
  block.setHead();
  if (context.slice.length === 0) {
    block.setState(EMPTY);
    return;
  }
  if (context.verbatim.status === 'idle') context.requestVerbatim();
  if (context.verbatim.status === 'idle' || context.verbatim.status === 'loading') {
    block.setState(LOADING);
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
  );
  /* Табы остаются и у пустого режима: иначе из него не вернуться */
  if (!cards.length) {
    block.setHead({ controls: modeTabs(block, context) });
    block.setContent(unavailable(
      selectedMode === 'emerging' ? 'Новых тем в этом периоде нет' : 'Нет размеченной прямой речи',
      'Для выбранного среза нет комментариев с категорией проблемы.',
    ));
    return;
  }

  const list = element('div', 'verbatim-cards');
  for (const item of cards) list.append(problemCard(item));
  block.setHead({ controls: modeTabs(block, context), ai: true });
  block.setContent(list);
}
