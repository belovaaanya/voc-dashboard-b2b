/*
  Вторая строка метрик: `Оценок`, `% негатива с обратной связью`, `Доля 5★` (D-15).

  По уточнению заказчика: заголовок без кольца,
  справа — дельта со стрелкой, крупное значение слева внизу (`V-10a`, `V-25`).
  В wireframe этой строки нет, а её скрытый слой источником геометрии не
  является.

  `Стабильность`, `Конверсия в опрос` и `Покрытие` из того же варианта здесь
  отсутствуют намеренно: источника в выгрузке у них нет.
*/

import { EMPTY } from '../block.js';
import { element } from '../dom.js';
import { formatCount, formatShare } from '../format.js';
import { comparedPeriod } from '../period.js';
import { deltaOf, summarize } from '../metrics.js';
import { DELTA_SHAPES, GROWTH, leadNode, valueNode } from './metric-card.js';

const TALLIES = {
  count: { read: (summary) => summary.count, format: formatCount, shape: DELTA_SHAPES.count, growth: GROWTH.volume },
  negativeFeedbackShare: { read: (summary) => summary.negativeFeedbackShare, format: formatShare, shape: DELTA_SHAPES.share, growth: GROWTH.good },
  share5: { read: (summary) => summary.share5, format: formatShare, shape: DELTA_SHAPES.share, growth: GROWTH.good },
};

/** Реестр держит по строке на карточку, а показатель карточки — ключ из `TALLIES`. */
export function tally(key) {
  return (block, context) => render(block, context, TALLIES[key]);
}

function render(block, context, spec) {
  const { slice, previousSlice } = context;

  block.setHead();
  if (slice.length === 0) {
    block.setState(EMPTY);
    return;
  }

  const value = spec.read(summarize(slice));
  /* Пустой предыдущий срез — сравнивать не с чем: «+10 459» там читалось бы как рост с нуля */
  const delta = previousSlice.length === 0 ? null : deltaOf(value, spec.read(summarize(previousSlice)));

  const layout = element('div', 'metric metric--tally');
  layout.append(leadNode(delta, { shape: spec.shape, growth: spec.growth, base: comparedPeriod(context.previousPeriod, context.rows) }), valueNode(spec.format(value)));

  block.setContent(layout);
}
