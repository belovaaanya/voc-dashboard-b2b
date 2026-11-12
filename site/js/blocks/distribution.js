import { EMPTY } from '../block.js';
import { delta } from '../components/delta.js';
import { distributionForDisplay } from '../distribution.js';
import { element } from '../dom.js';
import { formatCount, formatShare, formatSigned } from '../format.js';
import { withStars } from '../icons.js';

/*
  J-130: у строки — число оценок, в скобках доля и изменение доли к прошлому периоду той же базы, что у карточек
  метрик. Изменение — в п. п. показанных долей: так оно сходится с тем, что видно. Рост пятёрок — хорошо,
  рост 1–3 — плохо, у четвёрок тон нейтральный; до ±0,1 п. п. — нейтральный, как у «Топ проблем» (J-29)
*/
function shareChange(mark, change) {
  if (change === null) return null;
  const direction = change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
  const quiet = Math.abs(change) <= 0.1 + 1e-9 || mark === 4;
  const rising = mark === 5 ? 'positive' : 'negative';
  const tone = quiet || direction === 'flat' ? 'neutral' : direction === 'up' ? rising : rising === 'positive' ? 'negative' : 'positive';
  const caption = direction === 'up' ? 'доля выросла' : direction === 'down' ? 'доля снизилась' : 'доля без изменения';
  return { direction, tone, caption, text: `${formatSigned(change, 1)} п. п.` };
}

function ratingLabel(mark, count, share, change) {
  const tail = change ? `, ${change.text} к прошлому периоду` : '';
  return `${mark} звёзд: ${formatCount(count)} оценок, ${formatShare(share)}${tail}`;
}

const appendStars = (node, text) => {
  node.append(...withStars(text));
  return node;
};

function distributionRow({ mark, count, share }, previousShare) {
  const change = shareChange(mark, previousShare === null ? null : Math.round((share - previousShare) * 10) / 10);
  const row = element('div', `distribution-row distribution-row--${mark}`);
  const label = ratingLabel(mark, count, share, change);
  row.setAttribute('tabindex', '0');
  row.setAttribute('role', 'img');
  row.setAttribute('aria-label', label);
  row.title = label;

  const track = element('span', 'distribution-row__track');
  const fill = element('span', 'distribution-row__fill');
  fill.style.setProperty('--distribution-share', `${share}%`);
  track.append(fill);

  row.append(
    appendStars(element('span', 'distribution-row__mark'), `${mark}★`),
    track,
    element('span', 'distribution-row__share', `${formatCount(count)} (${formatShare(share)})`),
    change ? delta({ ...change, plain: true, triangle: true, className: 'distribution-row__change' })
      : element('span', 'distribution-row__change distribution-row__change--none', '—'),
  );
  return row;
}

export function renderDistribution(block, context) {
  block.setHead();
  if (context.slice.length === 0) {
    block.setState(EMPTY);
    return;
  }

  block.setHead({ note: `${formatCount(context.slice.length)} оценок` });
  const chart = element('div', 'distribution');
  /* Доли прошлого периода — из того же расчёта округления, что и текущие (D-40) */
  const previous = new Map(context.previousSlice?.length
    ? distributionForDisplay(context.previousSlice).map(({ mark, share }) => [mark, share]) : []);
  for (const bucket of distributionForDisplay(context.slice).reverse()) {
    const { mark } = bucket;
    chart.append(distributionRow(bucket, previous.get(mark) ?? null));
  }
  block.setContent(chart);
}
