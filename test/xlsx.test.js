import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { buildXlsx, columnName, crc32, safeFileName } from '../site/js/core/xlsx.js';
import { downloadXlsx } from '../site/js/ui/download.js';

const root = path.resolve(import.meta.dirname, '..');
const decoder = new TextDecoder();

function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = bytes.length - 22;
  assert.equal(view.getUint32(eocd, true), 0x06054b50);
  const count = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  let pos = view.getUint32(eocd + 16, true);
  assert.equal(pos + centralSize, eocd);
  const entries = new Map();
  for (let i = 0; i < count; i += 1) {
    assert.equal(view.getUint32(pos, true), 0x02014b50);
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const crc = view.getUint32(pos + 16, true);
    const size = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const offset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    assert.equal(flags & 0x0800, 0x0800, 'UTF-8 name flag');
    assert.equal(method, 0, 'STORE');
    assert.equal(view.getUint32(offset, true), 0x04034b50);
    const localNameLen = view.getUint16(offset + 26, true);
    const dataStart = offset + 30 + localNameLen + view.getUint16(offset + 28, true);
    const data = bytes.subarray(dataStart, dataStart + size);
    assert.equal(view.getUint32(offset + 14, true), crc, 'local CRC equals central CRC');
    assert.equal(crc32(data), crc, `CRC of ${name}`);
    entries.set(name, decoder.decode(data));
    pos += 46 + nameLen;
  }
  return entries;
}

const wideRow = Array.from({ length: 28 }, (_, i) => `h${i + 1}`);
const sheets = [
  {
    name: 'Итоги: [Q1]/2?',
    rows: [
      ['Имя', 'Значение', 'Заметка'],
      ['Пицца & "сыр"', 4.5, 'a < b > c'],
      ['Пусто', null, undefined],
      ['NaN', Number.NaN, 'x'],
    ],
  },
  { name: 'Итоги Q1/2', rows: [wideRow, wideRow.map((_, i) => i)] },
  { name: '', rows: [] },
];

test('crc32 совпадает с эталонным вектором', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array()), 0);
});

test('columnName считает буквы за пределами Z', () => {
  assert.deepEqual([0, 25, 26, 27, 51, 52, 701, 702].map(columnName), ['A', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
});

test('zip содержит обязательные части и корректные CRC', () => {
  const zip = readZip(buildXlsx(sheets));
  assert.deepEqual([...zip.keys()], [
    '[Content_Types].xml',
    '_rels/.rels',
    'xl/workbook.xml',
    'xl/_rels/workbook.xml.rels',
    'xl/styles.xml',
    'xl/worksheets/sheet1.xml',
    'xl/worksheets/sheet2.xml',
    'xl/worksheets/sheet3.xml',
  ]);
  assert.match(zip.get('xl/styles.xml'), /<b\/>/);
});

test('результат детерминирован', () => {
  assert.deepEqual(buildXlsx(sheets), buildXlsx(sheets));
});

test('имена листов очищены и уникальны', () => {
  const workbook = readZip(buildXlsx(sheets)).get('xl/workbook.xml');
  const names = [...workbook.matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(names, ['Итоги Q12', 'Итоги Q12 (2)', 'Лист1']);
  const long = readZip(buildXlsx([{ name: 'x'.repeat(40), rows: [] }, { name: 'x'.repeat(40), rows: [] }]));
  const longNames = [...long.get('xl/workbook.xml').matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]);
  assert.equal(longNames[0].length, 31);
  assert.equal(longNames[1].length, 31);
  assert.ok(longNames[1].endsWith(' (2)'));
});

test('ячейки: строки экранированы, числа в <v>, пустые пропущены, ссылки за 26 колонок', () => {
  const zip = readZip(buildXlsx(sheets));
  const first = zip.get('xl/worksheets/sheet1.xml');
  assert.match(first, /<c r="A1" t="inlineStr" s="1"><is><t xml:space="preserve">Имя<\/t><\/is><\/c>/);
  assert.ok(first.includes('Пицца &amp; &quot;сыр&quot;'));
  assert.ok(first.includes('a &lt; b &gt; c'));
  assert.ok(first.includes('<c r="B2"><v>4.5</v></c>'));
  assert.ok(!first.includes('r="B3"') && !first.includes('r="C3"') && !first.includes('r="B4"'));
  const second = zip.get('xl/worksheets/sheet2.xml');
  assert.ok(second.includes('<c r="AA1" t="inlineStr" s="1">'));
  assert.ok(second.includes('<c r="AB1" t="inlineStr" s="1"><is><t xml:space="preserve">h28</t>'));
  assert.ok(second.includes('<c r="AA2"><v>26</v></c>'));
});

test('заголовок жирный, закреплён, ширины колонок ограничены', () => {
  const first = readZip(buildXlsx(sheets)).get('xl/worksheets/sheet1.xml');
  assert.ok(first.includes('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'));
  assert.ok(!/<c r="A2"[^>]* s="1"/.test(first));
  assert.ok(first.includes('<col min="1" max="1" width="15" customWidth="1"/>'));
  const wide = readZip(buildXlsx([{ name: 'w', rows: [['x'.repeat(200)], ['y']] }])).get('xl/worksheets/sheet1.xml');
  assert.ok(wide.includes('width="60"'));
  const narrow = readZip(buildXlsx([{ name: 'n', rows: [['a']] }])).get('xl/worksheets/sheet1.xml');
  assert.ok(narrow.includes('width="8"'));
});

test('недопустимые в XML 1.0 символы удаляются', () => {
  const xml = readZip(buildXlsx([{ name: 's', rows: [['a\u0000b\u0008c\ud800d￿e\tf']] }])).get('xl/worksheets/sheet1.xml');
  assert.ok(xml.includes('>abcde\tf<'));
  assert.ok(!/[\u0000\u0008\ud800￿]/.test(xml));
});

test('safeFileName заменяет запрещённые символы и режет длину', () => {
  assert.equal(safeFileName('  a/b:c*d?e"f<g>h|i\\j\u0001k  \n l '), 'a_b_c_d_e_f_g_h_i_j_k l');
  assert.equal(safeFileName('x'.repeat(300)).length, 120);
  assert.equal(safeFileName(null), '');
});

test('downloadXlsx создаёт ссылку, кликает и освобождает URL не сразу', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  const link = { style: {}, click: () => calls.push('click'), remove: () => calls.push('remove') };
  const doc = { createElement: (tag) => (calls.push(tag), link), body: { append: () => calls.push('append') } };
  const revoked = [];
  const originalRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = (url) => revoked.push(url);
  try {
    downloadXlsx('отчёт', sheets, doc);
    assert.deepEqual(calls, ['a', 'append', 'click', 'remove']);
    assert.equal(link.download, 'отчёт.xlsx');
    assert.match(link.href, /^blob:/);
    t.mock.timers.tick(1000);
    assert.equal(revoked.length, 0, 'URL жив, пока браузер читает Blob');
    t.mock.timers.tick(60_000);
    assert.deepEqual(revoked, [link.href]);
    downloadXlsx('a.XLSX', sheets, doc);
    assert.equal(link.download, 'a.XLSX');
  } finally {
    URL.revokeObjectURL = originalRevoke;
  }
});

const python = spawnSync('python3', ['--version']);
const venvPython = path.join(root, '.venv', 'bin', 'python3');
const openpyxlAvailable = existsSync(venvPython) && spawnSync(venvPython, ['-c', 'import openpyxl']).status === 0;

test('python zipfile принимает архив', { skip: python.status !== 0 && 'python3 недоступен' }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'xlsx-test-'));
  try {
    const file = path.join(dir, 'out.xlsx');
    writeFileSync(file, buildXlsx(sheets));
    const run = spawnSync('python3', ['-c', 'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None', file], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('openpyxl читает книгу', { skip: !openpyxlAvailable && 'openpyxl недоступен' }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'xlsx-test-'));
  try {
    const file = path.join(dir, 'out.xlsx');
    writeFileSync(file, buildXlsx(sheets));
    const script = [
      'import openpyxl, sys',
      'wb = openpyxl.load_workbook(sys.argv[1])',
      'ws = wb.worksheets[0]',
      'print("|".join([",".join(wb.sheetnames), ws["A2"].value, str(ws["B2"].value), str(ws["A1"].font.b), ws.freeze_panes, wb.worksheets[1]["AA1"].value]))',
    ].join('\n');
    const run = spawnSync(venvPython, ['-c', script, file], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout.trim(), 'Итоги Q12,Итоги Q12 (2),Лист1|Пицца & "сыр"|4.5|True|A2|h27');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
