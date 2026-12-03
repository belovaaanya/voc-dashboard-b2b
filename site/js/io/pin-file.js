/* Файл со списком пинов: CSV, TXT, XLSX или старый XLS. Читается в браузере и никуда не отправляется (docs/blocks-rollout.md) */

import { csvRows, parsePinText, pinsFromRows, sheetRows } from '../core/pin-list.js';
import { isXls, xlsRows } from '../core/xls.js';

export const PIN_FILE_TYPES = '.csv,.txt,.xlsx,.xls';
const MAX_BYTES = 50 * 1024 * 1024;
const END_RECORD = 0x06054b50;
const CENTRAL_RECORD = 0x02014b50;

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/* Файлы архива по оглавлению zip; распаковывается только запрошенный */
function zipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== END_RECORD) end -= 1;
  if (end < 0) throw new Error('не архив xlsx');
  const entries = new Map();
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left -= 1) {
    if (view.getUint32(at, true) !== CENTRAL_RECORD) throw new Error('повреждено оглавление архива');
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name, { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), offset: view.getUint32(at + 42, true) });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return async (name) => {
    const entry = entries.get(name);
    if (!entry) return null;
    const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
    const packed = bytes.subarray(start, start + entry.size);
    return new TextDecoder().decode(entry.method === 0 ? packed : await inflate(packed));
  };
}

/* Первый видимый лист — по порядку вкладок, а не по имени файла в архиве; скрытый служебный лист пропускается */
async function firstSheetPath(read) {
  const sheets = (await read('xl/workbook.xml'))?.match(/<(?:\w+:)?sheet\s[^>]*>/g) ?? [];
  const id = sheets.find((sheet) => !/\bstate="(?:hidden|veryHidden)"/.test(sheet))?.match(/\br:id="([^"]+)"/)?.[1];
  const relation = (await read('xl/_rels/workbook.xml.rels'))?.match(/<Relationship\s[^>]*>/g)?.find((item) => item.includes(`Id="${id}"`));
  const target = relation?.match(/\bTarget="([^"]+)"/)?.[1];
  if (!target) return 'xl/worksheets/sheet1.xml';
  return target.startsWith('/') ? target.slice(1) : `xl/${target}`;
}

async function xlsxRows(bytes) {
  const read = zipEntries(bytes);
  const sheet = await read(await firstSheetPath(read));
  if (sheet === null) throw new Error('в книге нет листа');
  return sheetRows(sheet, (await read('xl/sharedStrings.xml')) ?? '');
}

/* CSV из Excel под Windows — в windows-1251, «Текст Юникод» — в UTF-16 */
function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1251').decode(bytes);
  }
}

const isZip = (bytes) => bytes[0] === 0x50 && bytes[1] === 0x4b;

/* Текст без колонки пинов — просто список, как в поле ввода; у CSV и Excel колонку не угадываем */
async function parseFile(name, bytes) {
  /* Вид книги — по содержимому: .xlsx и выгрузки сайтов часто сохранены с расширением .xls */
  if (isXls(bytes)) return pinsFromRows(xlsRows(bytes));
  if (/\.xlsx$/i.test(name) || isZip(bytes)) return pinsFromRows(await xlsxRows(bytes));
  const text = decodeText(bytes);
  if (/^\s*</.test(text)) throw new Error('это веб-страница, а не таблица');
  const table = pinsFromRows(csvRows(text));
  return /\.txt$/i.test(name) && !table?.pins.length ? parsePinText(text) : table;
}

/** `{ pins, rejected, duplicates }`; нечитаемый файл — ошибка с текстом для пользователя. */
export async function readPinFile(file) {
  if (file.size > MAX_BYTES) throw new Error('Файл больше 50 МБ. Оставьте в нём только колонку с пинами');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let parsed;
  try {
    parsed = await parseFile(file.name, bytes);
  } catch {
    throw new Error('Файл не прочитался. Сохраните его заново как .xlsx или .csv');
  }
  if (!parsed) throw new Error('В файле несколько колонок, и непонятно, где пины. Назовите колонку «ПИН» или оставьте её одну');
  if (!parsed.pins.length) throw new Error('В файле нет пинов');
  return parsed;
}
