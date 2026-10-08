import { EMPTY, ERROR, LOADING } from '../block.js';
import { tag } from '../components/tag.js';
import { element, withFullLabel } from '../dom.js';
import { formatCount, formatDate } from '../format.js';
import {
  buildVerbatimRows,
  filterVerbatimRows,
  searchVerbatimRows,
  verbatimFilterOptions,
} from '../verbatim.js';

const NONE = '—';
const PAGE_SIZE = 20;
let tableQuery = '';
let tableFilters = {};

const joined = (values) => values.length ? values.join(' · ') : NONE;

/* Порядок и состав — D-17; `filter` — ключ фильтра по значению из verbatim.js */
const COLUMNS = [
  { key: 'date', label: 'Дата', text: (row) => formatDate(row.date) },
  { key: 'segment', label: 'Сегмент', filter: 'segment', text: (row) => row.segment ?? NONE },
  { key: 'triggers', label: 'Триггер', filter: 'triggers', text: (row) => joined(row.triggers) },
  { key: 'cps', label: 'КП', filter: 'cps', text: (row) => joined(row.cps) },
  { key: 'domain', label: 'ФО', filter: 'domain', text: (row) => row.domain ?? NONE },
  { key: 'categoryGroup', label: 'Группа негатива', filter: 'categoryGroup', text: (row) => row.categoryGroup ?? NONE },
  { key: 'category', label: 'Категория негатива', filter: 'category', text: (row) => row.category ?? NONE },
  { key: 'os', label: 'ОС', filter: 'os', text: (row) => row.os ?? NONE },
  { key: 'appVersion', label: 'Версия приложения', filter: 'appVersion', text: (row) => row.appVersion ?? NONE },
  { key: 'rating', label: 'Оценка', filter: 'rating', text: (row) => String(row.rating) },
  { key: 'comment', label: 'Комментарий', text: (row) => row.comment ?? NONE },
  { key: 'expertise', label: 'Экспертиза ОСЛК', text: (row) => row.expertise ?? NONE },
];

export const COLUMN_LABELS = COLUMNS.map(({ label }) => label);

/* Столбец, пустой во всей выборке (ОС и версия вне АБМ), не показывается: ему нечего сказать */
export function visibleColumns(rows) {
  return COLUMNS.filter((column) => !column.filter || column.key === 'rating'
    || verbatimFilterOptions(rows, column.filter).length > 0);
}

function filterSelect(column, options, onChange) {
  const select = element('select', 'verbatim-filter');
  select.setAttribute('aria-label', `Фильтр: ${column.label}`);
  for (const [value, text] of [['', 'Все'], ...options.map((option) => [option, option])]) {
    const option = select.appendChild(element('option', null, text));
    option.value = value;
  }
  select.value = tableFilters[column.filter] ?? '';
  select.classList.toggle('verbatim-filter--active', Boolean(select.value));
  select.addEventListener('change', () => {
    select.classList.toggle('verbatim-filter--active', Boolean(select.value));
    onChange(column.filter, select.value);
  });
  return select;
}

function tableHead(columns, rows, onFilter) {
  const head = element('thead');
  const titles = element('tr');
  const filters = element('tr', 'verbatim-table__filters');
  for (const column of columns) {
    titles.append(element('th', `verbatim-table__col--${column.key}`, column.label));
    const cell = element('td');
    if (column.filter) cell.append(filterSelect(column, verbatimFilterOptions(rows, column.filter), onFilter));
    filters.append(cell);
  }
  head.append(titles, filters);
  return head;
}

export function tableRow(item, label, columns = COLUMNS) {
  const row = element('tr');
  for (const column of columns) {
    const cell = row.appendChild(element('td'));
    const text = column.text(item);
    const tagged = column.key === 'category' && item.category;
    /* Тон тега — у карточки по изменению доли; у строки его нет, поэтому нейтральный */
    if (tagged) cell.append(tag(text, 'neutral'));
    else cell.textContent = text;
    if (column.key === 'segment' && item.segment) withFullLabel(cell, label('segment', item.segment));
    if (column.key === 'comment' || column.key === 'expertise') {
      cell.className = `verbatim-table__text verbatim-table__text--${column.key}`;
      cell.title = text;
    }
  }
  return row;
}

function searchControl() {
  const search = element('label', 'verbatim-search');
  search.append(element('span', 'visually-hidden', 'Поиск по прямой речи'));
  const input = element('input', 'verbatim-search__input');
  input.type = 'search';
  input.placeholder = 'Поиск…';
  input.value = tableQuery;
  input.setAttribute('aria-label', 'Поиск по прямой речи');
  search.append(input);
  return { search, input };
}

export function tableCounter(shown, total) {
  return `Показано ${formatCount(Math.min(shown, total))} из ${formatCount(total)}`;
}

/* Выбор, которого нет в новой выборке (сменили канал или период), снимается: иначе таблица пуста без видимой причины */
function keepReachableFilters(rows) {
  tableFilters = Object.fromEntries(Object.entries(tableFilters)
    .filter(([key, value]) => value && verbatimFilterOptions(rows, key).includes(value)));
}

/* Поиск появляется вместе с данными: введённое во время загрузки потерялось бы при перерисовке */
export function renderVerbatimTable(block, context) {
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

  const allRows = buildVerbatimRows(context.slice, context.verbatim.data, context.reference);
  if (!allRows.length) {
    block.setContent(element('p', 'state__title', 'В выбранном срезе нет комментариев и экспертизы'));
    return;
  }
  keepReachableFilters(allRows);
  const columns = visibleColumns(allRows);
  const { search, input } = searchControl();
  block.setHead({ controls: search });

  const wrap = element('div', 'verbatim-detail');
  const bar = element('div', 'verbatim-detail__bar');
  const status = element('p', 'verbatim-detail__status');
  const reset = element('button', 'verbatim-detail__reset', 'Сбросить фильтры');
  reset.type = 'button';
  bar.append(status, reset);
  const scroll = element('div', 'verbatim-table-scroll');
  const table = element('table', 'verbatim-table');
  const body = element('tbody');
  const more = element('button', 'verbatim-detail__more', 'Показать ещё');
  more.type = 'button';
  let shown = PAGE_SIZE;

  function paintHead() {
    table.replaceChildren(tableHead(columns, allRows, (key, value) => {
      tableFilters = { ...tableFilters, [key]: value };
      shown = PAGE_SIZE;
      paint();
    }), body);
  }

  function paint() {
    const found = searchVerbatimRows(filterVerbatimRows(allRows, tableFilters), tableQuery, context.label);
    body.replaceChildren(...found.slice(0, shown).map((item) => tableRow(item, context.label, columns)));
    status.textContent = tableCounter(shown, found.length);
    reset.hidden = !Object.values(tableFilters).some(Boolean);
    more.hidden = shown >= found.length;
    if (!found.length) {
      const row = element('tr');
      const cell = element('td', 'verbatim-table__empty', 'Нет строк по поиску и фильтрам');
      cell.colSpan = columns.length;
      row.append(cell);
      body.append(row);
    }
  }

  input.addEventListener('input', () => {
    tableQuery = input.value;
    shown = PAGE_SIZE;
    paint();
  });
  reset.addEventListener('click', () => {
    tableFilters = {};
    shown = PAGE_SIZE;
    paintHead();
    paint();
    input.focus();
  });
  more.addEventListener('click', () => {
    shown += PAGE_SIZE;
    paint();
  });
  scroll.append(table);
  wrap.append(bar, scroll, more);
  paintHead();
  paint();
  block.setContent(wrap);
}
