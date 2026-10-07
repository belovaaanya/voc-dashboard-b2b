import { EMPTY, ERROR, LOADING } from '../block.js';
import { tag } from '../components/tag.js';
import { element, withFullLabel } from '../dom.js';
import { formatCount, formatDate } from '../format.js';
import { buildVerbatimRows, searchVerbatimRows } from '../verbatim.js';

const COLUMN_LABELS = ['Дата', 'Канал', 'Сегмент', 'Триггер', 'Категория', 'Оценка', 'Комментарий'];
const PAGE_SIZE = 20;
let tableQuery = '';

function tableHead() {
  const head = element('thead');
  const row = element('tr');
  for (const label of COLUMN_LABELS) row.append(element('th', null, label));
  head.append(row);
  return head;
}

export function tableRow(item, label) {
  const row = element('tr');
  const cell = (value, className) => row.appendChild(element('td', className, value));
  cell(formatDate(item.date));
  withFullLabel(cell(item.channel), label('channel', item.channel));
  withFullLabel(cell(item.segment), label('segment', item.segment));
  cell(item.trigger);
  /* Тон тега — у карточки по влиянию на VOC; у строки влияния нет, поэтому нейтральный */
  const category = row.appendChild(element('td'));
  category.append(tag(item.category, 'neutral'));
  cell(String(item.rating));
  cell(item.comment, 'verbatim-table__comment').title = item.comment;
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

  const allRows = buildVerbatimRows(context.slice, context.verbatim.data);
  if (!allRows.length) {
    block.setContent(element('p', 'state__title', 'В выбранном срезе нет клиентских комментариев'));
    return;
  }
  const { search, input } = searchControl();
  block.setHead({ controls: search });

  const wrap = element('div', 'verbatim-detail');
  const status = element('p', 'verbatim-detail__status');
  const scroll = element('div', 'verbatim-table-scroll');
  const table = element('table', 'verbatim-table');
  const body = element('tbody');
  table.append(tableHead(), body);
  scroll.append(table);
  const more = element('button', 'verbatim-detail__more', 'Показать ещё');
  more.type = 'button';
  let shown = PAGE_SIZE;

  function paint() {
    const found = searchVerbatimRows(allRows, tableQuery, context.label);
    body.replaceChildren(...found.slice(0, shown).map((item) => tableRow(item, context.label)));
    status.textContent = tableCounter(shown, found.length);
    more.hidden = shown >= found.length;
    if (!found.length) {
      const row = element('tr');
      const cell = element('td', 'verbatim-table__empty', 'Поиск не дал результатов');
      cell.colSpan = COLUMN_LABELS.length;
      row.append(cell);
      body.append(row);
    }
  }

  input.addEventListener('input', () => {
    tableQuery = input.value;
    shown = PAGE_SIZE;
    paint();
  });
  more.addEventListener('click', () => {
    shown += PAGE_SIZE;
    paint();
  });
  wrap.append(status, scroll, more);
  paint();
  block.setContent(wrap);
}
