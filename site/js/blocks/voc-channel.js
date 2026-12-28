/*
  Большая карточка: VOC текущего среза, объём всех оценок среза (J-85), дельта к предыдущему
  аналогичному периоду и плановый коридор канала.

  Композиция (J-65): заголовок и бейдж в шапке, под бейджем справа — коридор плана;
  внизу крупное значение, справа сверху от него дельта VOC, под ним строкой — объём
  с дельтой объёма и пометка выборки. Геометрия наша (V-01…V-03).

  Заголовок ставит сама карточка: он обязан называть тот же срез, который
  показан числом. «VOC канала» над значением одного сегмента — то же
  противоречие интерфейса самому себе, от которого защищает D-22.

  J-95: выбран один сегмент — карточка, как и соседние сегменты, считает срез без
  него и серая (metrics.css): клик по сегменту не меняет число канала. Только сегмент со
  своей плиткой (ММБ, СБ, КИБ): у «Без сегмента» плитки нет, и карточка канала —
  единственное место, где виден выбранный срез, — считает его.
*/

import { EMPTY } from '../shell/block.js';
import { emptyValue } from '../components/empty-value.js';
import { CHANNEL_DIMENSION, metricSegments } from '../core/dimensions.js';
import { appendAll, element } from '../ui/dom.js';
import { formatVoc } from '../core/format.js';
import { CHANNEL_VOC, ROLE_VOC } from '../core/calc/indicators.js';
import { deltaOf } from '../core/metrics.js';
import { NO_EXPORT, VOC_21, missingWeighted } from '../core/voc-weighted.js';
import { planFor } from '../core/plan.js';
import { withFilter } from '../state/url-state.js';
import {
  badgeNode,
  countGroupNode,
  setPlanGlow,
  statusGlow,
  forecastNode,
  leadNode,
  metaRowNode,
  pairNode,
  planCaptionNode,
  sufficiencyNode,
} from './metric-card.js';

/** Заголовок называет срез: канал, а при сужении одним сегментом — ещё и его; `full` — подписи только названных кодов (D-53). */
export function titleOf(state, dimensions, label) {
  const applied = dimensions.filter((dimension) => state.filters?.[dimension.key]?.length);
  const segment = state.filters?.segment ?? [];
  const singleSegment = applied.length === 1 && segment.length === 1;
  const named = [state.channel && [CHANNEL_DIMENSION, state.channel], singleSegment && ['segment', segment[0]]].filter(Boolean);
  const text = [
    state.channel ? `VOC ${state.channel}` : 'VOC канала',
    singleSegment && segment[0],
    applied.length && !singleSegment && 'срез по фильтрам',
  ].filter(Boolean).join(', ');
  const full = named.map(([key, code]) => label(key, code)).filter((name, index) => name !== named[index][1]);
  return { text, full: full.join(', ') };
}

/* Без плана (НИБ) строка коридора пустая той же высоты: при смене канала число и карточка не прыгают */
function emptyPlanCaption() {
  const row = element('span', 'metric__meta metric__plan metric__caption--empty', '\u00a0');
  row.setAttribute('aria-hidden', 'true');
  return row;
}

const TILE_SEGMENTS = new Set(metricSegments());

/**
 * J-95: один выбранный сегмент со своей плиткой не сужает карточку канала; два и больше — срез фильтра, сегмент-кнопки при
 * этом не нажаты. Сегмент без плитки («Без сегмента») — тоже срез: иначе фильтр стоит, а число нигде его не показывает.
 */
export function channelView({ slice, previousSlice, state, select }) {
  const segment = state.filters?.segment ?? [];
  if (segment.length !== 1 || !TILE_SEGMENTS.has(segment[0])) return { rows: slice, previous: previousSlice, state };
  const filters = withFilter(state.filters, 'segment', []);
  /* Только читаемые ключи: копия всего состояния сделала бы карточку зависимой от даты и выбора (docs/ui-shell.md) */
  return { ...select({ filters }), state: { channel: state.channel, filters } };
}

/* Оценки прошлого периода есть, а VOC 2.1 за него нет: тире с причиной, а не пустое место */
function changeNode(delta, missingPrevious) {
  if (!missingPrevious) return leadNode(delta, { large: true, strong: true });
  const dash = emptyValue(missingPrevious);
  dash.title = missingPrevious;
  dash.classList.add('metric__lead');
  return dash;
}

export function renderVocChannel(block, context) {
  const { period, reference, label, dimensions } = context;
  const { rows: slice, previous: previousSlice, state } = channelView(context);

  const title = titleOf(state, dimensions, label);
  const { weighted } = context;
  block.setTitle(weighted ? title.text.replace(/^VOC/, 'VOC 2.1') : title.text, title.full);
  /* Бейдж и стекло статуса живут на карточке и обязаны исчезать вместе с содержимым */
  block.setHead();
  setPlanGlow(block, null);
  if (slice.length === 0) {
    block.setState(EMPTY, weighted && !context.channelRows.length ? NO_EXPORT : undefined);
    return;
  }

  const { formula } = context.state.roleFocus ? ROLE_VOC : CHANNEL_VOC;
  const measured = weighted?.(slice, period);
  const value = weighted ? measured.voc : formula(slice);
  if (value === null) {
    block.setState(EMPTY, missingWeighted(measured));
    return;
  }
  const before = weighted?.(previousSlice, context.previousPeriod);
  const previousValue = weighted ? before.voc : formula(previousSlice);
  const missingPrevious = weighted && previousSlice.length && previousValue === null ? `За прошлый период нет VOC 2.1. ${missingWeighted(before)}` : null;
  const delta = deltaOf(value, previousValue);
  const plan = planFor(reference?.plan, {
    channel: state.channel,
    from: period.from,
    to: period.to,
    version: weighted ? VOC_21 : null,
  });

  block.setHead({ note: badgeNode(value, plan) });
  setPlanGlow(block, statusGlow(value, plan, slice));

  /*
    Анатомия сегментов: дельта VOC справа сверху от числа; без сравнения слот пуст и держит место (B-07).
    Нижняя строка — как у сегментов: объём с дельтой, прогноз незаконченного периода и пометка выборки.
    Коридор плана — справа сверху, под бейджем плана: читается вместе с ним. Число — сразу над объёмом
  */
  const count = slice.length;
  const previousCount = previousSlice?.length;
  /*
    «?» незаконченного периода — у дельты VOC, «!» мало оценок — сразу за «N оценок», перед дельтой оценок; в незаконченном
    периоде дельты оценок нет: часть месяца против целого прошлого ничего не значит (решение после созвона 17.11)
  */
  const forecast = forecastNode(count, previousCount, period, { focusable: true });
  const warning = sufficiencyNode(slice, { focusable: true });
  const caption = metaRowNode(countGroupNode(count, previousCount, period, { warning, unfinishedDelta: false }));
  const layout = element('div', 'metric metric--big');
  appendAll(layout, planCaptionNode(plan, { corner: true }) ?? emptyPlanCaption(), pairNode(formatVoc(value), changeNode(delta, missingPrevious), 'metric__value--big', { hint: forecast }), caption);
  block.setContent(layout);
}
