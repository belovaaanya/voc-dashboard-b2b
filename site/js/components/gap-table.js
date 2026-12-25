/*
  Таблица сравнения двух величин (docs/ui-library.md): в строке — оба числа, стеклянная полоска между ними на общей шкале и разница.
  «Сравнение выборок» и «VOC 1.0 и 2.1». Величины различает форма точки: `inside` — сплошная, `outside` — кольцо
*/

import { element } from '../ui/dom.js';
import { emptyTableRow } from './status-panel.js';

/* Ближе стольких процентов шкалы сплошная точка закрыла бы кольцо; с ореолом она шире */
const NEAR = 1;
const NEAR_HALO = 2;

/** Полоска между величинами на общей шкале таблицы; числа стоят рядом в ячейках, поэтому диктору график не нужен. `zero` — отметка нуля. */
export function gapNode({ inside, outside }, scale, tone, { zero = false } = {}) {
  const track = element('span', 'gap-strip');
  track.setAttribute('aria-hidden', 'true');
  if (zero) {
    const mark = element('span', 'gap-strip__zero');
    mark.style.setProperty('--gap-at', `${scale.at(0)}%`);
    track.append(mark);
  }
  const places = { inside: inside.value, outside: outside.value };
  if (inside.value !== null && outside.value !== null) {
    const [from, to] = [scale.at(inside.value), scale.at(outside.value)].sort((left, right) => left - right);
    if (to - from < (tone ? NEAR_HALO : NEAR)) track.classList.add('gap-strip--near');
    const bar = element('span', 'gap-strip__bar glass-bar');
    bar.style.setProperty('--gap-from', `${from}%`);
    bar.style.setProperty('--gap-to', `${to}%`);
    bar.append(element('span', 'gap-strip__fill glass-bar__fill'));
    /* Неслучайная разница: от сплошной точки тон гаснет к середине полоски */
    if (tone) bar.append(element('span', `gap-strip__tint gap-strip__tint--${scale.at(inside.value) <= scale.at(outside.value) ? 'start' : 'end'} tone--${tone}`));
    track.append(bar);
  }
  const looks = { outside: 'glass-bar-point--ring tone--quiet', inside: tone ? `glass-bar-point--halo tone--${tone}` : 'tone--quiet' };
  /* Сплошная точка — поверх: при равных значениях видно её, а кольцо — вокруг */
  for (const key of ['outside', 'inside']) {
    if (places[key] === null) continue;
    const point = element('span', `gap-strip__point gap-strip__point--${key} glass-bar-point ${looks[key]}`);
    point.style.setProperty('--gap-at', `${scale.at(places[key])}%`);
    track.append(point);
  }
  return track;
}

/** Вторая строка ячейки: число оценок, вывод словом; `wrap` — фраза, которая переносится по ширине колонки. */
export const gapNote = (text, { wrap = false } = {}) => element('span', wrap ? 'gap-table__note gap-table__note--wrap' : 'gap-table__note', text);

/** Число и подпись под ним — текстом, узлом `gapNote` или списком узлов. */
export function gapValue(value, note) {
  const number = element('span', 'gap-table__value');
  number.append(value);
  if (!note) return [number];
  return [number, ...(typeof note === 'string' ? [gapNote(note)] : [note].flat())];
}

/* Шкала полосок подписана в шапке колонки краями */
function scaleHead(scale, format) {
  const node = element('span', 'gap-table__scale');
  node.setAttribute('aria-hidden', 'true');
  node.append(element('span', null, format(scale.min)), element('span', null, format(scale.max)));
  return node;
}

/**
 * `head` — подписи колонок, `null` — колонка полосок; `rows` — `{ name, cells, nested }`, в `cells` полоска стоит на месте `null` шапки.
 * `scale: { scale, format }` подписывает края шкалы.
 */
export function gapTable({ caption, head, rows, scale, empty }) {
  const table = element('table', 'gap-table');
  const chartAt = head.indexOf(null);
  const titles = element('tr');
  head.forEach((text, index) => {
    const cell = element(index === chartAt ? 'td' : 'th', index === chartAt ? 'gap-table__chart' : null, text);
    if (index !== chartAt) cell.scope = 'col';
    else if (scale) cell.append(scaleHead(scale.scale, scale.format));
    titles.append(cell);
  });
  const body = element('tbody');
  for (const { name, cells, nested = false } of rows) {
    const line = element('tr', nested ? 'gap-table__nested' : null);
    const title = element('th');
    title.scope = 'row';
    title.append(...[name].flat());
    line.append(title, ...cells.map((content, index) => {
      const cell = element('td', index + 1 === chartAt ? 'gap-table__chart' : null);
      cell.append(...[content].flat());
      return cell;
    }));
    body.append(line);
  }
  if (!rows.length) body.append(emptyTableRow(head.length, empty, 'gap-table__empty'));
  const thead = element('thead');
  thead.append(titles);
  table.append(element('caption', 'visually-hidden', caption), thead, body);
  return table;
}
