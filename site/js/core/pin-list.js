/*
  Список пинов раскатки (docs/blocks-rollout.md): из вставленного текста или ячеек файла — в уникальные ключи сверки.
  Пин сверяется без ведущих нулей и хвоста «.0»: Excel теряет их, и список не совпал бы с выгрузкой
*/

const PIN = /^[\p{L}\d][\p{L}\d_-]*$/u;
const PIN_HEADERS = new Set(['legalclientid', 'legclientauthorizedpersonid', 'upin', 'xpin', 'pin', 'pins', 'пин', 'пины', 'пинклиента', 'пиныклиентов', 'пинюл', 'uпин', 'xпин', 'clientpin']);
const headerKey = (value) => String(value ?? '').toLocaleLowerCase('ru').replace(/[\s_\-.«»"']/gu, '');
const SCIENTIFIC = /^\d(?:[.,]\d+)?e\+?\d+$/i;

/** Ключ сверки пина; не пин — `null`. Число Excel в виде «1,23E+11» потеряло цифры, и пином не считается. */
export function pinKey(value) {
  const text = String(value ?? '').trim().replace(/^["'«=]+|["'»]+$/gu, '').replace(/^(\d+)[.,]0+$/, '$1');
  if (!PIN.test(text) || !/\d/.test(text) || SCIENTIFIC.test(text)) return null;
  return /^\d+$/.test(text) ? text.replace(/^0+(?=\d)/, '') : text.toLowerCase();
}

function collect(values) {
  const pins = new Set();
  let rejected = 0;
  let duplicates = 0;
  for (const value of values) {
    const text = String(value ?? '').trim();
    if (!text) continue;
    const key = pinKey(text);
    if (key === null) rejected += 1;
    else if (pins.has(key)) duplicates += 1;
    else pins.add(key);
  }
  return { pins: [...pins], rejected, duplicates };
}

/*
  Excel копирует ячейку как показано: «1,23E+11», «4567,0», «123 456» с неразрывным пробелом. Разрезанные по запятой или
  пробелу, они дали бы чужие короткие пины, поэтому число собирается до разбиения; научная запись — один отказ
*/
const LOST = '?';
const excelCells = (text) => text
  .replace(/(?<![\p{L}\d_-])\d(?:[.,]\d+)?e\+?\d+(?![\p{L}\d_-])/giu, LOST)
  .replace(/(?<=\d)[\u00a0\u202f](?=\d)/gu, '')
  .replace(/(?<=\d)[.,]0+(?=[\s;]|$)/gu, '');

/** Текст из поля: пины через пробел, запятую, точку с запятой, табуляцию или с новой строки; заголовок пропускается. */
export function parsePinText(text) {
  return collect(excelCells(String(text ?? '')).split(/[\s,;]+/u).filter((token) => !PIN_HEADERS.has(headerKey(token))));
}

const HEAD_ROWS = 10;

/** Строки CSV: разделитель — из строки `sep=` Excel или самый частый в начале файла; кавычки RFC 4180. */
export function csvRows(text) {
  const whole = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const named = whole.match(/^sep=(.)\n/i);
  const source = named ? whole.slice(named[0].length) : whole;
  const head = source.split('\n', HEAD_ROWS).join('\n');
  const delimiter = named?.[1] ?? [';', '\t', ','].reduce((best, mark) => (head.split(mark).length > head.split(best).length ? mark : best), ';');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = false;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      rows.push([...row, cell]);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

/**
 * Пины из таблицы файла: колонка с заголовком пина, а без него — единственная колонка. Несколько колонок без
 * заголовка — `null`: взять «похожую на числа» значило бы принять за пины даты или суммы.
 */
export function pinsFromRows(rows) {
  const filled = rows.filter((row) => row.some((value) => String(value ?? '').trim()));
  if (!filled.length) return collect([]);
  /* Над заголовками бывает название отчёта */
  const isHeader = (value) => PIN_HEADERS.has(headerKey(value));
  const top = filled.slice(0, HEAD_ROWS).findIndex((row) => row.some(isHeader));
  if (top !== -1) {
    const column = filled[top].findIndex(isHeader);
    return collect(filled.slice(top + 1).map((row) => row[column]));
  }
  const used = new Set(filled.flatMap((row) => row.flatMap((value, index) => (String(value ?? '').trim() ? [index] : []))));
  if (used.size > 1) return null;
  const [column] = used;
  const values = filled.map((row) => row[column]);
  return collect(pinKey(values[0]) === null ? values.slice(1) : values);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = (text) => text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name) => {
  if (name[0] !== '#') return ENTITIES[name] ?? whole;
  return String.fromCodePoint(name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
});
const textOf = (xml) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?(?<!\/)>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(([, text]) => decodeXml(text)).join('');
const columnIndex = (letters) => [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
/* Excel хранит 15 значащих цифр: у числа длиннее последние цифры потеряны, и пином оно не станет */
const EXACT_LIMIT = 1e15;
export const numberCell = (value) => (Math.abs(value) < EXACT_LIMIT ? String(value) : value.toExponential());
/* Длинное целое Excel пишет как 1.23456789012E11: точное возвращается цифрами */
const numberText = (raw) => (/e/i.test(raw) ? numberCell(Number(raw)) : raw);

/** Строки листа xlsx из его XML и общих строк книги. */
export function sheetRows(sheetXml, sharedXml = '') {
  const shared = [...sharedXml.matchAll(/<(?:\w+:)?si(?:\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map(([, item = '']) => textOf(item));
  return [...sheetXml.matchAll(/<(?:\w+:)?row(?:\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)].map(([, rowXml = '']) => {
    const row = [];
    for (const [, attributes, content = ''] of rowXml.matchAll(/<(?:\w+:)?c((?:\s[^>]*?)?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const letters = attributes.match(/\br="([A-Z]+)\d+"/)?.[1];
      const type = attributes.match(/\bt="(\w+)"/)?.[1];
      const raw = content.match(/<(?:\w+:)?v(?:\s[^>]*)?(?<!\/)>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1] ?? '';
      const value = type === 's' ? shared[Number(raw)] ?? '' : type === 'inlineStr' ? textOf(content) : type && type !== 'n' ? decodeXml(raw) : numberText(raw);
      row[letters ? columnIndex(letters) : row.length] = value;
    }
    return Array.from(row, (value) => value ?? '');
  });
}
