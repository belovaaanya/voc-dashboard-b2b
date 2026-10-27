/*
  Большая карточка: VOC текущего среза, объём, дельта к предыдущему
  аналогичному периоду и плановый коридор канала.

  Композиция — `MetricCell/Big` из wireframe (design-spec §3.1): заголовок и
  бейдж в шапке, дельта под бейджем справа, крупное значение слева внизу,
  коридор — справа от него. Геометрия наша (V-01…V-03).

  Заголовок ставит сама карточка: он обязан называть тот же срез, который
  показан числом. «VOC канала» над значением одного сегмента — то же
  противоречие интерфейса самому себе, от которого защищает D-22.
*/

import { EMPTY } from '../block.js';
import { CHANNEL_DIMENSION } from '../dimensions.js';
import { appendAll, element } from '../dom.js';
import { formatVoc } from '../format.js';
import { comparedPeriod } from '../period.js';
import { voc, vocDelta } from '../metrics.js';
import { planForSlice } from '../plan.js';
import {
  badgeNode,
  leadNode,
  planCaptionNode,
  sufficiencyNode,
  valueNode,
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

export function renderVocChannel(block, context) {
  const { slice, previousSlice, state, period, reference, label, dimensions } = context;

  const title = titleOf(state, dimensions, label);
  block.setTitle(title.text, title.full);
  /* Бейдж живёт в шапке карточки и обязан исчезать вместе с содержимым */
  block.setHead();
  if (slice.length === 0) {
    block.setState(EMPTY);
    return;
  }

  const value = voc(slice);
  const plan = planForSlice(reference?.plan, {
    channel: state.channel,
    from: period.from,
    to: period.to,
    filters: state.filters,
  });

  block.setHead({ note: badgeNode(value, plan) });

  /*
    Правая колонка — дельта, пометка выборки и коридор — сверху, значение — слева внизу (§3.1).
    Карточка высотой в две строки метрик: колонки не делят одну строку и не переносятся на узкой странице
  */
  const aside = plan ? appendAll(element('div', 'metric__aside'), planCaptionNode(plan)) : null;
  const layout = element('div', 'metric metric--big');
  block.setContent(appendAll(layout, leadNode(vocDelta(slice, previousSlice), { large: true, base: comparedPeriod(context.previousPeriod, context.rows) }), sufficiencyNode(slice), aside, valueNode(formatVoc(value), 'metric__value--big')));
}
