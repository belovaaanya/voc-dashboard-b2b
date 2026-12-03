/** Чтение старого .xls (BIFF8 в контейнере OLE2) для списка пинов — docs/blocks-rollout.md. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { isXls, xlsRows } = await import('../site/js/core/xls.js');
const { readPinFile } = await import('../site/js/io/pin-file.js');

const u16 = (...values) => Buffer.from(new Uint16Array(values).buffer);
const u32 = (...values) => Buffer.from(new Uint32Array(values).buffer);
const f64 = (value) => Buffer.from(new Float64Array([value]).buffer);
const record = (type, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u16(type, body.length), body]);
};
const EOF = record(0x0a);
const START = record(0x809, Buffer.alloc(16));
const sheetRecord = (offset, hidden) => record(0x85, u32(offset), Buffer.from([hidden, 0, 1, 0, 0x41]));

/* Контейнер: заголовок, сектор FAT, каталог, дальше книга; книга меньше 4096 байт ушла бы в мини-поток, поэтому `padding` */
function container(book, { mini = false } = {}) {
  const SIZE = 512;
  const FREE = 0xffffffff;
  const END = 0xfffffffe;
  const padded = Buffer.concat([book, Buffer.alloc(mini ? 0 : Math.max(0, 4096 - book.length))]);
  const count = Math.ceil(padded.length / SIZE);
  const fat = new Uint32Array(128).fill(FREE);
  fat.set([0xfffffffd, END, END]);
  for (let index = 0; index < count; index += 1) fat[3 + index] = index === count - 1 ? END : 4 + index;
  const miniFat = new Uint32Array(128).fill(FREE);
  const smalls = Math.ceil(padded.length / 64);
  for (let index = 0; index < smalls; index += 1) miniFat[index] = index === smalls - 1 ? END : index + 1;
  const entry = (name, type, start, size) => {
    const node = Buffer.alloc(128);
    node.write(name, 'utf16le');
    node.writeUInt16LE((name.length + 1) * 2, 64);
    node[66] = type;
    node.writeUInt32LE(start, 116);
    node.writeUInt32LE(size, 120);
    return node;
  };
  const header = Buffer.alloc(SIZE, 0xff);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header);
  header.writeUInt16LE(9, 30);
  header.writeUInt16LE(6, 32);
  for (const [at, value] of [[44, 1], [48, 1], [56, 4096], [60, 2], [64, 1], [68, END], [72, 0], [76, 0]]) header.writeUInt32LE(value, at);
  const directory = Buffer.concat([entry('Root Entry', 5, mini ? 3 : END, mini ? padded.length : 0), entry('Workbook', 2, mini ? 0 : 3, padded.length), Buffer.alloc(256)]);
  return Buffer.concat([header, Buffer.from(fat.buffer), directory, Buffer.from(miniFat.buffer), padded, Buffer.alloc(count * SIZE - padded.length)]);
}

/* Вторая общая строка разрезана записью CONTINUE посреди текста и меняет ширину символов */
function workbook(sheets) {
  const wide = Buffer.from('ПИН', 'utf16le');
  const strings = Buffer.concat([
    record(0xfc, u32(3, 3), u16(3), Buffer.from([1]), wide, u16(4), Buffer.from([0]), Buffer.from('00')),
    record(0x3c, Buffer.from([1]), Buffer.from('42', 'utf16le'), u16(2), Buffer.from([8]), u16(1), Buffer.from('77'), Buffer.alloc(4)),
  ]);
  let offset = START.length + sheets.length * sheetRecord(0, 0).length + strings.length + EOF.length;
  const heads = sheets.map(({ hidden = 0, body }) => {
    const head = sheetRecord(offset, hidden);
    offset += START.length + body.length + EOF.length;
    return head;
  });
  return Buffer.concat([START, ...heads, strings, EOF, ...sheets.flatMap(({ body }) => [START, body, EOF])]);
}

const cells = Buffer.concat([
  record(0xfd, u16(0, 1, 0), u32(0)),
  record(0xfd, u16(1, 1, 0), u32(1)),
  record(0x203, u16(2, 1, 0), f64(123456789012)),
  record(0x27e, u16(3, 1, 0), u32((4567 << 2) | 2)),
  record(0xbd, u16(4, 0), u16(0), u32((5 << 2) | 2), u16(0), u32((890000 << 2) | 3), u16(1)),
  record(0x06, u16(5, 1, 0), Buffer.from([0, 0, 0, 0, 0, 0, 0xff, 0xff]), Buffer.alloc(8)),
  record(0x207, u16(3), Buffer.from([0]), Buffer.from('X99')),
  record(0x06, u16(7, 1, 0), f64(31), Buffer.alloc(8)),
  record(0xfd, u16(8, 1, 0), u32(2)),
  record(0x203, u16(9, 1, 0), f64(1.23456789012345e16)),
]);
const ROWS = [['', 'ПИН'], ['', '0042'], ['', '123456789012'], ['', '4567'], ['5', '8900'], ['', 'X99'], [], ['', '31'], ['', '77'], ['', '1.23456789012345e+16']];

test('xls: строки первого видимого листа — числа, общие строки через CONTINUE, формулы; обычный поток и мини-поток', () => {
  const book = workbook([{ hidden: 1, body: Buffer.alloc(0) }, { body: cells }]);
  for (const mini of [false, true]) {
    const file = container(book, { mini });
    assert.ok(isXls(file));
    assert.deepEqual(xlsRows(new Uint8Array(file)), ROWS, mini ? 'мини-поток' : 'обычный поток');
  }
});

test('xls: пины берутся по заголовку; книга под паролем и оборванный файл — понятный отказ', async () => {
  const file = container(workbook([{ body: cells }]));
  const { pins, rejected } = await readPinFile(new File([file], 'пины.xls'));
  assert.deepEqual(pins, ['42', '123456789012', '4567', '8900', 'x99', '31', '77']);
  assert.equal(rejected, 1, 'у числа длиннее 15 цифр Excel потерял последние: чужой пин не подставляется');
  const locked = container(Buffer.concat([START, record(0x2f, Buffer.alloc(6)), EOF]));
  for (const broken of [locked, file.subarray(0, 1000)]) await assert.rejects(readPinFile(new File([broken], 'a.xls')), /не прочитался/);
});
