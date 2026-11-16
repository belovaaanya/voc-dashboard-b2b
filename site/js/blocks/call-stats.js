/*
  Статистика обзвона по месяцам — «Для аналитика», над таблицей прямой речи (неделя 16–22.11). Срез и период — шапки
  дашборда; экспертиза — из lazy `verbatim`, как у таблицы прямой речи. Расчёт — `core/call-stats.js`
*/

import { EMPTY, ERROR, LOADING } from '../shell/block.js';
import { emptyValue } from '../components/empty-value.js';
import { hScroll } from '../components/h-scroll.js';
import { CALL_COLUMNS, callStats } from '../core/call-stats.js';
import { earliestDate, latestDate } from '../core/dates.js';
import { formatCount, formatDate, formatShare, monthName } from '../core/format.js';
import { element, withFullLabel } from '../ui/dom.js';

/* Звонка в выгрузке нет: подсказка шапки и строка под таблицей называют приближение */
export const CALL_NOTE = 'Поля «звонок» в выгрузке нет: попытка — сниженная оценка с экспертизой УИУКО, '
  + 'недозвон и отказ одной фразой экспертизы не различить.';

const capitalized = (text) => text.charAt(0).toLocaleUpperCase('ru') + text.slice(1);
const shortDate = (iso) => formatDate(iso).slice(0, 5);

/** Подпись месяца: «Ноябрь 2026», незаконченный — «Ноябрь 2026 · по 16.11», начатый с середины — «· с 05.10». */
export function monthLabel({ month, from, to, partial }) {
  const name = `${capitalized(monthName(month))} ${month.slice(0, 4)}`;
  if (!partial) return name;
  const edges = [from.slice(8) !== '01' ? `с ${shortDate(from)}` : null, to < monthLast(month) ? `по ${shortDate(to)}` : null];
  return [name, ...edges.filter(Boolean)].join(' · ');
}

function monthLast(month) {
  const [year, index] = month.split('-').map(Number);
  return new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10);
}

function cell(column, values) {
  const td = element('td', column.share ? 'call-stats__share' : null);
  const value = values[column.key];
  if (!column.share) td.textContent = formatCount(value);
  else td.append(value === null ? emptyValue('нет базы') : formatShare(value));
  return td;
}

function headCell(column) {
  const th = element('th', column.share ? 'call-stats__share' : null, column.label);
  th.scope = 'col';
  return withFullLabel(th, column.full);
}

function bodyRow(name, values, className) {
  const row = element('tr', className);
  const title = element('th', 'call-stats__month', name);
  title.scope = 'row';
  row.append(title, ...CALL_COLUMNS.map((column) => cell(column, values)));
  return row;
}

function statsTable({ months, total }) {
  const table = element('table', 'call-stats');
  const head = element('tr');
  const month = element('th', 'call-stats__month', 'Месяц');
  month.scope = 'col';
  head.append(month, ...CALL_COLUMNS.map(headCell));
  const thead = element('thead');
  thead.append(head);
  const body = element('tbody');
  body.append(...months.map((item) => bodyRow(monthLabel(item), item)));
  /* Итог — только когда месяцев больше одного: иначе он повторяет строку */
  if (months.length > 1) body.append(bodyRow('Итого за период', total, 'call-stats__total'));
  table.append(thead, body);
  return table;
}

export function renderCallStats(block, context) {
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
  const stats = callStats(context.slice, context.verbatim.data, context.period, { from: earliestDate(context.rows), to: latestDate(context.rows) });
  const wrap = element('div', 'call-stats-wrap');
  wrap.append(hScroll(statsTable(stats), { label: 'Статистика обзвона' }), element('p', 'call-stats__note', CALL_NOTE));
  block.setContent(wrap);
}
