/*
  Графики страницы «Раскатки» (docs/blocks-rollout.md): «бабочка» оценок и «гантель» строки сравнения; линии VOC — общий
  `compareChart`. Группы различают не цвет, а яркость и форма: в раскатке — сплошное и яркое, вне её — серое, точка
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
    const row = element('div', `rollout-marks__row rollout-marks__row--${score}`);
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

/** «Гантель»: две точки на общей шкале таблицы; числа стоят рядом в ячейках, поэтому диктору график не нужен. */
export function gapNode({ inside, outside }, scale, tone) {
  const track = element('span', tone ? `rollout-gap rollout-gap--toned tone--${tone}` : 'rollout-gap');
  track.setAttribute('aria-hidden', 'true');
  const places = { inside: inside.value, outside: outside.value };
  if (inside.value !== null && outside.value !== null) {
    const [from, to] = [scale.at(inside.value), scale.at(outside.value)].sort((left, right) => left - right);
    const bridge = element('span', 'rollout-gap__bridge');
    bridge.style.setProperty('--rollout-from', `${from}%`);
    bridge.style.setProperty('--rollout-to', `${to}%`);
    track.append(bridge);
  }
  /* Точка раскатки — поверх: при равных значениях видно её, а кольцо — вокруг */
  for (const key of ['outside', 'inside']) {
    if (places[key] === null) continue;
    const dot = element('span', `rollout-gap__end rollout-gap__end--${key}`);
    dot.style.setProperty('--rollout-at', `${scale.at(places[key])}%`);
    track.append(dot);
  }
  return track;
}
