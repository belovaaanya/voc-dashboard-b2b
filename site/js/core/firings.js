/**
 * Лист `firings` — срабатывания триггеров опроса по дню, каналу и роли, веса VOC 2.1 (`docs/data-model.md` §3.8).
 * Таблица — строки ячеек с заголовком (`csvRows`, `sheetRows`); ошибки называют строку и причину, без значений ячеек.
 */

import { isIsoDate, isoDate, MS_PER_DAY } from './dates.js';
import { osCode } from './dimensions.js';

export const FIRINGS_SHEET = 'firings';
const COLUMNS = { канал: 'channel', дата: 'date', роль: 'role', триггер: 'trigger', срабатываний: 'count' };
const OPTIONAL_COLUMNS = { ос: 'os', сегмент: 'segment' };
/* СКБ — прежнее имя СБ, как при чтении оценок (data-model §3.1) */
const SEGMENTS = new Map([['ммб', 'ММБ'], ['сб', 'СБ'], ['скб', 'СБ'], ['киб', 'КИБ']]);
const CHANNEL_ALIASES = new Map([['nib', 'НИБ'], ['abm', 'АБМ'], ['ниб', 'НИБ'], ['абм', 'АБМ']]);
/* Как PLACEHOLDERS в tools/voc_schema.py: заглушка — не значение */
const PLACEHOLDERS = new Set(['n/a', '#n/a', 'н/д', '#н/д', 'null', 'none', 'nan', '-', '—', '–']);
/* Первый день счёта дат Excel (1900-система с ложным 29.02.1900) */
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

const text = (value) => String(value ?? '').trim();
const isPlaceholder = (value) => PLACEHOLDERS.has(text(value).toLowerCase());

function channelOf(value) {
  const written = text(value);
  return CHANNEL_ALIASES.get(written.toLowerCase()) ?? written;
}

/** `ГГГГ-ММ-ДД`, `Д.М.ГГГГ` или число дат Excel → ISO; иное — `null`. */
export function firingDate(value) {
  const written = text(value);
  if (isIsoDate(written)) return written;
  const dotted = written.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (dotted) {
    const iso = `${dotted[3]}-${dotted[2].padStart(2, '0')}-${dotted[1].padStart(2, '0')}`;
    return isIsoDate(iso) ? iso : null;
  }
  /* Дробная часть числа Excel — время дня */
  if (/^\d{5}(?:[.,]\d+)?$/.test(written)) return isoDate(new Date(EXCEL_EPOCH + Number.parseInt(written, 10) * MS_PER_DAY));
  return null;
}

/** Целое не меньше нуля; пробел — разделитель тысяч, `1234.0` из CSV — тоже целое. Иное — `null`. */
export function firingCount(value) {
  const spaced = text(value).replace(/[\s\u00a0\u202f]/gu, '');
  /* «1,000» и «1.000» — тысяча или единица по локали: ошибка строки вместо веса в 1000 раз меньше */
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(spaced)) return null;
  const written = spaced.replace(/[.,]0+$/, '');
  return /^\d+$/.test(written) ? Number(written) : null;
}

function headerOf(header) {
  const positions = {};
  for (const [index, cell] of header.entries()) {
    const name = text(cell).toLowerCase();
    if (!name) continue;
    const field = COLUMNS[name] ?? OPTIONAL_COLUMNS[name];
    if (!field) return { error: 'лишняя колонка' };
    if (field in positions) return { error: 'повтор колонки' };
    positions[field] = index;
  }
  const missing = Object.entries(COLUMNS).filter(([, field]) => !(field in positions)).map(([name]) => name);
  return missing.length ? { error: `нет обязательных колонок: ${missing.join(', ')}` } : { positions };
}

function readRow(cells, positions, channels) {
  const cell = (field) => (field in positions ? cells[positions[field]] : '');
  const channel = channelOf(cell('channel'));
  if (!channel || isPlaceholder(channel)) return { reason: 'пустой канал' };
  if (channels && !channels.includes(channel)) return { reason: 'канал не из оценок' };
  const date = firingDate(cell('date'));
  if (!date) return { reason: 'нечитаемая дата' };
  const writtenSegment = text(cell('segment'));
  const segment = writtenSegment ? SEGMENTS.get(writtenSegment.toLowerCase()) ?? null : null;
  if (writtenSegment && !segment) return { reason: 'сегмент не ММБ, СБ или КИБ' };
  const written = text(cell('role'));
  if (isPlaceholder(written)) return { reason: 'пустая роль' };
  /* Пустая роль — оценки без роли, которые правило роли относит к Фин.эксперту по сегменту (roleRule) */
  if (!written && !segment) return { reason: 'segment' in positions ? 'пустая роль без сегмента' : 'пустая роль' };
  const role = written || null;
  const trigger = text(cell('trigger'));
  if (!trigger || isPlaceholder(trigger)) return { reason: 'пустой триггер' };
  const count = firingCount(cell('count'));
  if (count === null) return { reason: 'число срабатываний не целое неотрицательное' };
  const writtenOs = text(cell('os'));
  const os = writtenOs ? osCode(writtenOs) : null;
  if (writtenOs && !os) return { reason: 'ОС не ios и не and' };
  return { row: { channel, date, role, segment, trigger, os, count } };
}

/**
 * Строки листа: колонки по имени, без учёта регистра, в любом порядке. Ошибка заголовка — весь лист отклонён
 * (`sheetError`); ошибка строки — номер строки листа и причина, строка не входит в `rows`.
 */
export function parseFirings(table, { channels = null } = {}) {
  const [header = [], ...body] = table;
  const { positions, error } = headerOf(header);
  if (error) return { rows: [], errors: [], sheetError: error };
  const rows = [];
  const errors = [];
  const seen = new Map();
  const segmented = new Map();
  body.forEach((cells, index) => {
    const line = index + 2;
    if (!cells.some((value) => text(value))) return;
    const { row, reason } = readRow(cells, positions, channels);
    if (reason) {
      errors.push({ row: line, reason });
      return;
    }
    const day = [row.channel, row.date, row.role].join('\u0000');
    const key = [day, row.trigger, row.segment].join('\u0000');
    const same = seen.get(key) ?? [];
    /* Строки дня роли с сегментом и без него сложились бы в двойной вес */
    if (segmented.has(day) && segmented.get(day) !== (row.segment !== null)) errors.push({ row: line, reason: 'смешаны строки с сегментом и без' });
    else if (same.some(({ os }) => os === row.os)) errors.push({ row: line, reason: 'повтор строки' });
    /* Общая строка и строки по ОС одного дня сложились бы в двойной вес */
    else if (same.some(({ os }) => (os === null) !== (row.os === null))) errors.push({ row: line, reason: 'смешаны строка без ОС и строки по ОС' });
    else {
      seen.set(key, [...same, row]);
      segmented.set(day, row.segment !== null);
      rows.push(row);
    }
  });
  return { rows, errors, sheetError: null };
}
