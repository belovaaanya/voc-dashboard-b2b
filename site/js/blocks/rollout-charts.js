/*
  Графики страницы «Сравнение выборок» (docs/blocks-rollout.md): «бабочка» оценок и полоска строки сравнения; линии VOC — общий
  `compareChart`. Группы различают не цвет, а форма и яркость: в раскатке — сплошное, вне её — серое, точка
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

/* Ближе стольких процентов шкалы точка раскатки закрыла бы кольцо; с ореолом она шире */
const NEAR = 1;
const NEAR_HALO = 2;

/** Полоска между группами на общей шкале таблицы; числа стоят рядом в ячейках, поэтому диктору график не нужен. */
export function gapNode({ inside, outside }, scale, tone) {
  const track = element('span', 'rollout-gap');
  track.setAttribute('aria-hidden', 'true');
  const places = { inside: inside.value, outside: outside.value };
  if (inside.value !== null && outside.value !== null) {
    const [from, to] = [scale.at(inside.value), scale.at(outside.value)].sort((left, right) => left - right);
    if (to - from < (tone ? NEAR_HALO : NEAR)) track.classList.add('rollout-gap--near');
    const bar = element('span', 'rollout-gap__bar glass-bar');
    bar.style.setProperty('--rollout-from', `${from}%`);
    bar.style.setProperty('--rollout-to', `${to}%`);
    bar.append(element('span', 'rollout-gap__fill glass-bar__fill'));
    /* Неслучайная разница: от точки раскатки тон гаснет к середине полоски */
    if (tone) bar.append(element('span', `rollout-gap__tint rollout-gap__tint--${scale.at(inside.value) <= scale.at(outside.value) ? 'start' : 'end'} tone--${tone}`));
    track.append(bar);
  }
  const looks = { outside: 'glass-bar-point--ring tone--quiet', inside: tone ? `glass-bar-point--halo tone--${tone}` : 'tone--quiet' };
  /* Точка раскатки — поверх: при равных значениях видно её, а кольцо — вокруг */
  for (const key of ['outside', 'inside']) {
    if (places[key] === null) continue;
    const point = element('span', `rollout-gap__point rollout-gap__point--${key} glass-bar-point ${looks[key]}`);
    point.style.setProperty('--rollout-at', `${scale.at(places[key])}%`);
    track.append(point);
  }
  return track;
}
