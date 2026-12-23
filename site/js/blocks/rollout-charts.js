/*
  Графики страницы «Сравнение выборок» (docs/blocks-rollout.md): «бабочка» оценок; линии VOC — общий `compareChart`,
  полоска строки сравнения — `components/gap-table.js`. Группы различают не цвет, а форма и яркость: в раскатке — сплошное, вне её — серое, точка
  кольцом. Зелёный и красный — только у разницы, которая вряд ли случайна
*/

import { formatRatings, formatShare } from '../core/format.js';
import { element } from '../ui/dom.js';
import { withStars } from '../ui/icons.js';

export const GROUPS = { inside: 'В раскатке', outside: 'Вне раскатки' };

/** Доли оценок: от общей оси влево — в раскатке, вправо — вне её. */
export function marksChart(marks) {
  const chart = element('div', 'rollout-marks');
  for (const { score, inside, outside } of marks) {
    const row = element('div', 'rollout-marks__row');
    row.setAttribute('role', 'img');
    row.setAttribute('aria-label', `Оценка ${score}: ${GROUPS.inside} — ${formatShare(inside.share)}, ${GROUPS.outside} — ${formatShare(outside.share)}`);
    row.title = `${GROUPS.inside}: ${formatRatings(inside.count)} · ${GROUPS.outside}: ${formatRatings(outside.count)}`;
    const side = (key, item) => {
      const track = element('span', `rollout-marks__track rollout-marks__track--${key}`);
      const fill = element('span', 'rollout-marks__fill');
      fill.style.setProperty('--rollout-share', `${item.share}%`);
      track.append(fill);
      return track;
    };
    const mark = element('span', 'rollout-marks__score');
    mark.append(...withStars(`${score}★`));
    row.append(element('span', 'rollout-marks__share', formatShare(inside.share)), side('inside', inside), mark,
      side('outside', outside), element('span', 'rollout-marks__share rollout-marks__share--outside', formatShare(outside.share)));
    chart.append(row);
  }
  return chart;
}
