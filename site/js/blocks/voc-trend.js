/*
  J-100: мини-тренд VOC карточек канала и сегментов — три периода подряд: выбранный и два
  предыдущих такого же вида. Без чисел на карточке: форма читается сразу, значения — в подсказке.
  Период без вида (произвольный диапазон) тренда не имеет: сравнивать не с чем.
  Цвет — последний шаг ряда, как у дельты рядом (рост зелёный, снижение красное, без изменения серый):
  линия и дельта одной карточки не спорят; округление как на экране (D-22).
*/

import { hoverTooltip } from '../components/hover-tooltip.js';
import { sparkline } from '../components/sparkline.js';
import { element } from '../dom.js';
import { formatBucket, formatDate, formatRatings, formatVoc } from '../format.js';
import { voc } from '../metrics.js';
import { trendPeriods } from '../period.js';
import { roundVoc } from '../round.js';

const TITLES = { day: 'VOC за три дня', week: 'VOC за три недели', month: 'VOC за три месяца', quarter: 'VOC за три квартала' };

/**
 * Срез всего окна один на карточки канала и сегментов (кэш выборки): `filters` без сегмента, сегмент
 * отбирает `matches` по уже узкому срезу. Меньше двух периодов с оценками — тренда нет.
 */
export function trendSeries(context, filters, matches = null) {
  const trail = context.select?.range && trendPeriods(context.period);
  if (!trail) return null;
  const window = context.select.range({ from: trail.periods[0].from, to: trail.periods.at(-1).to, filters });
  const rows = matches ? window.filter(matches) : window;
  const points = trail.periods.map(({ from, to }) => {
    const ratings = rows.filter(({ appeal_date: date }) => date >= from && date <= to);
    return { label: trail.scale === 'day' ? formatDate(from) : formatBucket(from, trail.scale), value: voc(ratings), count: ratings.length };
  });
  if (points.filter(({ value }) => value !== null).length < 2) return null;
  return { title: TITLES[trail.scale], points };
}

function trendTone(points) {
  const shown = points.filter(({ value }) => value !== null).map(({ value }) => roundVoc(value));
  const change = shown.at(-1) - shown.at(-2);
  if (change > 0) return 'positive';
  return change < 0 ? 'negative' : 'neutral';
}

const pointLine = ({ label, value, count }) => (value === null ? `${label}: нет оценок` : `${label}: ${formatVoc(value)}, ${formatRatings(count)}`);

/** Текст ряда для доступного имени кнопки сегмента: внутри кнопки у тренда нет своего фокуса. */
export function trendDescription({ title, points }) {
  return `${title}: ${points.map(pointLine).join('; ')}`;
}

export function trendNode(series, { focusable = false, large = false } = {}) {
  const node = element('span', 'metric__trend');
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', trendDescription(series));
  if (focusable) node.setAttribute('tabindex', '0');
  node.append(sparkline(series.points.map(({ value }) => value), { tone: trendTone(series.points), area: false, large }));
  hoverTooltip(node, [series.title, ...series.points.map(pointLine)]);
  return node;
}
