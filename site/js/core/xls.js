/*
  Старый Excel (.xls, BIFF8): строки первого видимого листа. Книга — поток `Workbook` внутри контейнера OLE2;
  читаются только значения ячеек, оформление и формулы пропускаются
*/

import { numberCell } from './pin-list.js';

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
/* Номера секторов от этого и выше — служебные: конец цепочки, свободный сектор */
const LAST_SECTOR = 0xfffffffa;
const RECORD = { formula: 0x06, eof: 0x0a, password: 0x2f, continue: 0x3c, sheet: 0x85, multiRk: 0xbd, strings: 0xfc, sharedText: 0xfd, number: 0x203, text: 0x204, formulaText: 0x207, rk: 0x27e };

export const isXls = (bytes) => SIGNATURE.every((value, index) => bytes[index] === value);

const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function concat(parts) {
  const whole = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

function chain(table, start) {
  const found = [];
  for (let sector = start; sector < LAST_SECTOR; sector = table[sector]) {
    if (sector >= table.length || found.length > table.length) throw new Error('повреждена цепочка секторов');
    found.push(sector);
  }
  return found;
}

const numbers = (bytes) => {
  const view = viewOf(bytes);
  return Array.from({ length: bytes.length >> 2 }, (_, index) => view.getUint32(index * 4, true));
};

function workbookStream(bytes) {
  const view = viewOf(bytes);
  const size = 1 << view.getUint16(30, true);
  const sector = (index) => bytes.subarray((index + 1) * size, (index + 2) * size);
  const tables = numbers(bytes.subarray(76, 512));
  let next = view.getUint32(68, true);
  for (let left = view.getUint32(72, true); left > 0 && next < LAST_SECTOR; left -= 1) {
    const more = numbers(sector(next));
    next = more.pop();
    tables.push(...more);
  }
  const fat = tables.filter((index) => index < LAST_SECTOR).flatMap((index) => numbers(sector(index)));
  const read = (start) => concat(chain(fat, start).map(sector));
  const directory = read(view.getUint32(48, true));
  const entries = Array.from({ length: directory.length >> 7 }, (_, index) => {
    const entry = viewOf(directory.subarray(index * 128, (index + 1) * 128));
    const name = new TextDecoder('utf-16le').decode(directory.subarray(index * 128, index * 128 + Math.max(0, entry.getUint16(64, true) - 2)));
    return { name, type: entry.getUint8(66), start: entry.getUint32(116, true), size: entry.getUint32(120, true) };
  });
  const book = entries.find(({ name }) => name.toLowerCase() === 'workbook');
  if (!book) throw new Error('в файле нет книги Excel 97–2003');
  if (book.size >= view.getUint32(56, true)) return read(book.start).subarray(0, book.size);
  /* Маленькая книга лежит в мини-секторах потока корневой записи */
  const small = 1 << view.getUint16(32, true);
  const store = read(entries.find(({ type }) => type === 5).start);
  const miniFat = numbers(read(view.getUint32(60, true)));
  return concat(chain(miniFat, book.start).map((index) => store.subarray(index * small, (index + 1) * small))).subarray(0, book.size);
}

function* recordsOf(stream, from = 0) {
  const view = viewOf(stream);
  for (let at = from; at + 4 <= stream.length;) {
    const length = view.getUint16(at + 2, true);
    const body = stream.subarray(at + 4, at + 4 + length);
    const type = view.getUint16(at, true);
    yield { type, body, view: viewOf(body) };
    if (type === RECORD.eof) return;
    at += 4 + length;
  }
}

const decodeChars = (bytes, wide) => (wide ? new TextDecoder('utf-16le').decode(bytes) : String.fromCharCode(...bytes));

/* Общие строки режутся на записи CONTINUE в любом месте; разрезанный текст в новой записи начинается со своего признака ширины */
function sharedStrings(parts) {
  let part = 0;
  let at = 0;
  const ready = () => {
    while (at >= parts[part].length) {
      at -= parts[part].length;
      part += 1;
      if (part >= parts.length) throw new Error('оборвана таблица строк');
    }
  };
  const byte = () => {
    ready();
    at += 1;
    return parts[part][at - 1];
  };
  const number = (size) => Array.from({ length: size }, byte).reduce((sum, value, index) => sum + value * 256 ** index, 0);
  const text = () => {
    let left = number(2);
    const flags = byte();
    const runs = flags & 8 ? number(2) : 0;
    const extra = flags & 4 ? number(4) : 0;
    let wide = flags & 1;
    let value = '';
    while (left) {
      if (at >= parts[part].length) {
        ready();
        wide = byte() & 1;
      }
      const count = Math.min(left, Math.floor((parts[part].length - at) / (wide ? 2 : 1)));
      if (!count) throw new Error('оборвана строка');
      value += decodeChars(parts[part].subarray(at, at + count * (wide ? 2 : 1)), wide);
      at += count * (wide ? 2 : 1);
      left -= count;
    }
    at += runs * 4 + extra;
    return value;
  };
  number(4);
  return Array.from({ length: number(4) }, text);
}

function rkNumber(view, at) {
  const raw = view.getInt32(at, true);
  let value = raw >> 2;
  if (!(raw & 2)) {
    const double = new DataView(new ArrayBuffer(8));
    double.setInt32(4, raw & ~3, true);
    value = double.getFloat64(0, true);
  }
  return raw & 1 ? value / 100 : value;
}

const shortText = (body, view) => decodeChars(body.subarray(3, 3 + view.getUint16(0, true) * (body[2] & 1 ? 2 : 1)), body[2] & 1);

function bookOf(stream) {
  const sheets = [];
  const strings = [];
  let inStrings = false;
  for (const { type, body, view } of recordsOf(stream)) {
    if (type === RECORD.password) throw new Error('книга под паролем');
    inStrings = type === RECORD.strings || (inStrings && type === RECORD.continue);
    if (inStrings) strings.push(body);
    /* Байт 4 — видимость, байт 5 — вид: 0 — обычный лист, остальные — диаграммы и макросы */
    if (type === RECORD.sheet && !(body[4] & 3) && body[5] === 0) sheets.push(view.getUint32(0, true));
  }
  if (!sheets.length) throw new Error('в книге нет видимого листа');
  return { start: sheets[0], shared: strings.length ? sharedStrings(strings) : [] };
}

/** Строки первого видимого листа: ячейки текстом, пропуски — пустой текст. */
export function xlsRows(bytes) {
  const stream = workbookStream(bytes);
  const { start, shared } = bookOf(stream);
  const rows = [];
  const put = (row, column, value) => {
    rows[row] ??= [];
    rows[row][column] = value;
  };
  let formula = null;
  /* Диаграмма внутри листа — вложенный поток со своим EOF: до её конца ячеек не бывает */
  for (const { type, body, view } of recordsOf(stream, start)) {
    if (type === RECORD.formulaText && formula) put(...formula, shortText(body, view));
    if (![RECORD.formula, RECORD.number, RECORD.text, RECORD.rk, RECORD.multiRk, RECORD.sharedText].includes(type)) continue;
    const cell = [view.getUint16(0, true), view.getUint16(2, true)];
    if (type === RECORD.number) put(...cell, numberCell(view.getFloat64(6, true)));
    else if (type === RECORD.rk) put(...cell, numberCell(rkNumber(view, 6)));
    else if (type === RECORD.sharedText) put(...cell, shared[view.getUint32(6, true)] ?? '');
    else if (type === RECORD.text) put(...cell, shortText(body.subarray(6), viewOf(body.subarray(6))));
    else if (type === RECORD.multiRk) for (let at = 4; at + 6 <= body.length - 2; at += 6) put(cell[0], cell[1] + (at - 4) / 6, numberCell(rkNumber(view, at + 2)));
    else {
      /* Итог формулы — число; 0xFFFF в старших байтах — текст, он в следующей записи */
      formula = view.getUint16(12, true) === 0xffff ? cell : null;
      if (!formula) put(...cell, numberCell(view.getFloat64(6, true)));
    }
  }
  return Array.from(rows, (row) => Array.from(row ?? [], (value) => value ?? ''));
}
