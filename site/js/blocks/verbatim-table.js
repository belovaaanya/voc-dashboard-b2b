import { EMPTY, ERROR, LOADING } from '../block.js';
import { tag } from '../components/tag.js';
import { toggleSelectedValue } from '../controls.js';
import { element, withFullLabel } from '../dom.js';
import { formatCount, formatDate } from '../format.js';
import { icon } from '../icons.js';
import { bindPopover } from '../popover.js';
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

/* Popover живёт вне scroll-контейнера таблицы, иначе его обрезает overflow: встаёт под своим заголовком */
function placePopover(panel, trigger, host) {
  const hostBox = host.getBoundingClientRect();
  const box = trigger.getBoundingClientRect();
  const left = Math.min(box.left - hostBox.left, hostBox.width - panel.offsetWidth);
  panel.style.setProperty('--popover-x', `${Math.max(0, left)}px`);
  panel.style.setProperty('--popover-y', `${box.bottom - hostBox.top}px`);
}

/* Заголовок колонки — сам фильтр (как фильтры шапки): подпись, число выбранных и стрелка; выбор — чекбоксами */
function filterHeader(column, options, host, onChange) {
  const selected = tableFilters[column.filter] ?? [];
  let draft = [...selected];
  const trigger = element('button', 'verbatim-head__trigger');
  trigger.type = 'button';
  trigger.dataset.filter = column.filter;
  trigger.dataset.active = String(selected.length > 0);
  trigger.setAttribute('aria-label', `Фильтр: ${column.label}${selected.length ? `, выбрано ${formatCount(selected.length)}` : ''}`);
  trigger.append(element('span', 'verbatim-head__label', column.label));
  if (selected.length) trigger.append(element('span', 'verbatim-head__count', formatCount(selected.length)));
  trigger.append(icon('chevron-down', 'verbatim-head__icon'));

  const panel = element('div', 'control-popover verbatim-popover');
  panel.id = `verbatim-filter-${column.filter}`;
  panel.setAttribute('aria-label', `Фильтр: ${column.label}`);
  panel.append(element('h2', 'control-popover__title', column.label));
  const choices = element('fieldset', 'control-popover__choices');
  choices.append(element('legend', 'visually-hidden', column.label));
  for (const [index, value] of options.entries()) {
    const option = element('label', 'control-popover__option');
    const input = element('input', 'control-popover__checkbox');
    input.type = 'checkbox';
    input.value = value;
    input.checked = selected.includes(value);
    input.id = `${panel.id}-${index}`;
    input.addEventListener('change', () => {
      draft = toggleSelectedValue(draft, value);
    });
    option.append(input, element('span', null, value));
    choices.append(option);
  }
  const actions = element('div', 'control-popover__actions');
  const reset = element('button', 'control-popover__reset', 'Сбросить');
  reset.type = 'button';
  const apply = element('button', 'control-popover__apply', 'Применить');
  apply.type = 'button';
  actions.append(reset, apply);
  panel.append(choices, actions);

  trigger.addEventListener('click', () => placePopover(panel, trigger, host));
  const cell = element('span', 'verbatim-head');
  cell.append(trigger);
  const close = bindPopover(cell, trigger, panel);
  reset.addEventListener('click', () => {
    close();
    onChange(column.filter, []);
  });
  apply.addEventListener('click', () => {
    close();
    onChange(column.filter, draft);
  });
  return { cell, panel, trigger };
}

function tableHead(columns, rows, host, onFilter) {
  const head = element('thead');
  const titles = element('tr');
  const panels = [];
  const triggers = new Map();
  for (const column of columns) {
    const th = element('th', `verbatim-table__col--${column.key}`);
    if (column.filter) {
      const { cell, panel, trigger } = filterHeader(column, verbatimFilterOptions(rows, column.filter), host, onFilter);
      th.append(cell);
      panels.push(panel);
      triggers.set(column.filter, trigger);
    } else th.textContent = column.label;
    titles.append(th);
  }
  head.append(titles);
  return { head, panels, triggers };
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
    .map(([key, values]) => [key, values.filter((value) => verbatimFilterOptions(rows, key).includes(value))])
    .filter(([, values]) => values.length));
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
  const popovers = element('div', 'verbatim-detail__popovers');
  const scroll = element('div', 'verbatim-table-scroll');
  const table = element('table', 'verbatim-table');
  const body = element('tbody');
  const more = element('button', 'verbatim-detail__more', 'Показать ещё');
  more.type = 'button';
  let shown = PAGE_SIZE;

  function paintHead() {
    const { head, panels, triggers } = tableHead(columns, allRows, wrap, (key, values) => {
      tableFilters = { ...tableFilters, [key]: values };
      shown = PAGE_SIZE;
      paintHead().get(key)?.focus();
      paint();
    });
    table.replaceChildren(head, body);
    popovers.replaceChildren(...panels);
    return triggers;
  }

  function paint() {
    const found = searchVerbatimRows(filterVerbatimRows(allRows, tableFilters), tableQuery, context.label);
    body.replaceChildren(...found.slice(0, shown).map((item) => tableRow(item, context.label, columns)));
    status.textContent = tableCounter(shown, found.length);
    reset.hidden = !Object.values(tableFilters).some((values) => values.length);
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
  /* Горизонтальная прокрутка уводит заголовок из-под открытого popover — он закрывается */
  scroll.addEventListener('scroll', () => {
    for (const panel of popovers.children) if (!panel.hidden) table.querySelector(`[aria-controls="${panel.id}"]`)?.click();
  });
  wrap.append(bar, popovers, scroll, more);
  paintHead();
  paint();
  block.setContent(wrap);
}
