import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { antidriverSheets, dynamicsSheets, exportFileName, parameterSheet } from '../site/js/core/export.js';
import { formatDateRange } from '../site/js/core/format.js';
import { buildXlsx } from '../site/js/core/xlsx.js';

const root = new URL('../', import.meta.url);
const read = (file) => readFileSync(new URL(file, root), 'utf8');
const LABELS = { channel: { ABM: 'АБМ' }, trigger: { pay: 'Платежи', stmt: 'Выписка' }, segment: { mmb: 'ММБ' }, category: { slow: 'Медленно' } };
const context = (filters = {}, focus = null) => ({
  state: { channel: 'ABM', filters, focus },
  period: { from: '2026-05-01', to: '2026-05-03' },
  label: (dimension, code) => LABELS[dimension]?.[code] ?? code,
});
const days = ['2026-05-01', '2026-05-02', '2026-05-03'].map((day) => ({ from: day, to: day }));
const values = (sheet) => sheet.rows.slice(1);

test('J-15 параметры: блок, канал, период и применённые фильтры подписями', () => {
  const sheet = parameterSheet(context({ segment: ['mmb'], trigger: ['pay', 'stmt'] }), 'Антидрайверы', [['Разрез', 'Триггеры']]);
  assert.deepEqual(sheet.rows, [
    ['Параметр', 'Значение'],
    ['Блок', 'Антидрайверы'],
    ['Канал', 'АБМ'],
    ['Период', formatDateRange('2026-05-01', '2026-05-03')],
    ['Сегменты', 'ММБ'],
    ['Триггеры', 'Платежи; Выписка'],
    ['Разрез', 'Триггеры'],
  ]);
  assert.deepEqual(parameterSheet(context(), 'Динамика VOC').rows.at(-1), ['Фильтры', 'Без фильтров']);
});

test('J-15 динамика: интервал, VOC, оценки, прошлый период, план и зона на каждый интервал', () => {
  const model = {
    current: days.map((day, index) => ({ ...day, voc: [4.5, 4.8, null][index], count: [10, 12, 0][index], damage: [-0.226, -0.054, null][index] })),
    previous: days.map((day, index) => ({ ...day, voc: [4.6, null, 4.9][index] })),
    plan: { min: 4.6, max: 4.7 },
  };
  const [parameters, sheet] = dynamicsSheets(context(), model, 'day');
  assert.deepEqual(parameters.rows.at(-1), ['Гранулярность', 'Дни']);
  assert.deepEqual(sheet.rows[0], ['Начало', 'Конец', 'VOC', 'Оценок', 'VOC прошлого периода', 'План от', 'План до', 'Зона', 'Урон']);
  assert.deepEqual(values(sheet).map((row) => row.slice(2)), [
    [4.5, 10, 4.6, 4.6, 4.7, 'Ниже плана', -0.23],
    [4.8, 12, null, 4.6, 4.7, 'Выше плана', -0.05],
    [null, 0, 4.9, 4.6, 4.7, null, null],
  ]);
  const [, unplanned] = dynamicsSheets(context(), { ...model, plan: null }, 'week');
  assert.deepEqual(values(unplanned)[0].slice(5, 8), [null, null, null]);
});

test('J-180 динамика: зона и VOC — как на экране, по округлённому значению (D-22)', () => {
  const model = {
    current: [{ ...days[0], voc: 4.4951, count: 5, damage: -0.1234 }, { ...days[1], voc: 4.80491, count: 5, damage: 0 }],
    previous: [{ ...days[0], voc: 4.71666 }],
    plan: { min: 4.5, max: 4.8 },
  };
  const [, sheet] = dynamicsSheets(context(), model, 'day');
  assert.deepEqual(values(sheet).map((row) => [row[2], row[4], row[7]]), [
    [4.5, 4.72, 'В плане'],
    [4.8, null, 'В плане'],
  ]);
});

test('J-15 антидрайверы: все строки разреза, а не только раскрытые, VOC, оценки и damage', () => {
  const rows = ['pay', 'stmt'].map((key, row) => ({
    key,
    cells: days.map((_, index) => (index === 2 ? { voc: null, mentions: 0, damage: 0 } : { voc: 4.123 + row, mentions: 3 + index, damage: -0.01234 })),
  }));
  const sheets = antidriverSheets(context({}, '2026-05-02'), { columns: days, rows }, {
    cut: 'Триггеры', cutKey: 'trigger', scale: 'day', extra: [['Выбранная дата', '02.05.26']],
  });
  assert.deepEqual(sheets.map(({ name }) => name), ['Параметры', 'VOC', 'Оценки', 'Урон', 'Влияние']);
  assert.deepEqual(sheets[0].rows.slice(-3), [['Разрез', 'Триггеры'], ['Гранулярность', 'Дни'], ['Выбранная дата', '02.05.26']]);
  assert.deepEqual(sheets[1].rows[0], ['Элемент', '01.05.26', '02.05.26', '03.05.26']);
  assert.deepEqual(values(sheets[1]), [['Платежи', 4.12, 4.12, null], ['Выписка', 5.12, 5.12, null]]);
  assert.deepEqual(values(sheets[2])[0], ['Платежи', 3, 4, 0]);
  assert.deepEqual(values(sheets[3])[0], ['Платежи', -0.012, -0.012, null]);
});

test('J-15 ДКО: жалобы, доля в процентах, damage и VOC среза по интервалам', () => {
  const heatmap = {
    byCategory: true,
    columns: days,
    rows: [{ key: 'slow', cells: [
      { complaints: 2, share: 0.4, damage: 0.1234, sliceVoc: 4.456 },
      { complaints: 0, share: 0, damage: 0, sliceVoc: 4.9 },
      { complaints: 0, share: null, damage: null, sliceVoc: null },
    ] }],
  };
  const sheets = antidriverSheets(context(), heatmap, { cut: 'ДКО', cutKey: 'category', scale: 'day' });
  assert.deepEqual(sheets.map(({ name }) => name), ['Параметры', 'Жалобы', 'Доля, %', 'Урон', 'VOC среза']);
  assert.equal(sheets[1].rows[0][0], 'Категория');
  assert.deepEqual(values(sheets[1]), [['Медленно', 2, 0, null]]);
  assert.deepEqual(values(sheets[2]), [['Медленно', 40, 0, null]]);
  assert.deepEqual(values(sheets[3]), [['Медленно', 0.123, 0, null]]);
  assert.deepEqual(values(sheets[4]), [['01.05.26', 4.46], ['02.05.26', 4.9], ['03.05.26', null]]);
});

test('J-15 имя файла: блок, канал и период без недопустимых символов', () => {
  assert.equal(exportFileName('Динамика VOC', context()), 'Динамика VOC АБМ 2026-05-01 — 2026-05-03');
  assert.doesNotMatch(exportFileName('A/B', { ...context(), label: () => 'x:y' }), /[/:]/);
});

/* Кнопка — у блоков с «⋯» в макете: «Динамика VOC» после «Развернуть», «Антидрайверы» — единственное действие; выгрузка — полной карты */
const downloadOffences = (dynamics, antidrivers) => [
  !/actions: \[expandAction\(block, context\), download\]/.test(dynamics) && 'динамика',
  !/actions: heatmap \? downloadAction\(/.test(antidrivers) && 'антидрайверы',
  !/antidriverSheets\(viewContext, heatmap, \{/.test(antidrivers) && 'выгрузка антидрайверов',
  /* J-128: без ДКО карта одна — разрез элементов */
  (antidrivers.match(/^\s*head\(heatmap\);$/gm) ?? []).length !== 1 && 'полная карта в выгрузке',
].filter(Boolean);

/* Градиент pill (J-15) существует только на элементе с классом tone-pill: без класса бейдж и ячейки теряют тон молча */
const pillOffences = (badge, antidrivers) => [
  !/`badge tone-pill /.test(badge) && 'бейдж',
  !/`heatmap-cell tone-pill heatmap-cell--\$\{tone\}`/.test(antidrivers) && 'ячейка с тоном',
  !/'heatmap-cell tone-pill'\)/.test(antidrivers) && 'ячейка без тона',
].filter(Boolean);

const DYNAMICS_SOURCE = read('site/js/blocks/dynamics.js');
const ANTIDRIVERS_SOURCE = read('site/js/blocks/antidrivers.js');
const BADGE_SOURCE = read('site/js/components/badge.js');

test('J-15 «Динамика VOC» и «Антидрайверы» выводят кнопку скачивания Excel, антидрайверы выгружают все строки', () => {
  assert.deepEqual(downloadOffences(DYNAMICS_SOURCE, ANTIDRIVERS_SOURCE), []);
  assert.match(read('site/js/ui/icons.js'), /download: \[/);
});

test('J-15 positive control: блок без кнопки или выгрузка раскрытых строк ловятся', () => {
  const dynamics = DYNAMICS_SOURCE.replace('actions: [expandAction(block, context), download]', 'actions: expandAction(block, context)');
  assert.deepEqual(downloadOffences(dynamics, ANTIDRIVERS_SOURCE), ['динамика']);
  const noButton = ANTIDRIVERS_SOURCE.replace('actions: heatmap ? downloadAction(', 'actions: null && downloadAction(');
  assert.deepEqual(downloadOffences(DYNAMICS_SOURCE, noButton), ['антидрайверы']);
  const paged = ANTIDRIVERS_SOURCE.replace(/^(\s*)head\(heatmap\);$/m, '$1head({ ...heatmap, rows: heatmap.rows.slice(0, page.limit) });');
  assert.notEqual(paged, ANTIDRIVERS_SOURCE);
  assert.deepEqual(downloadOffences(DYNAMICS_SOURCE, paged), ['полная карта в выгрузке']);
});

test('J-15 бейдж и ячейки heatmap несут класс tone-pill', () => {
  assert.deepEqual(pillOffences(BADGE_SOURCE, ANTIDRIVERS_SOURCE), []);
});

test('J-15 positive control: без класса tone-pill бейдж и ячейка ловятся', () => {
  assert.deepEqual(pillOffences(BADGE_SOURCE.replace('badge tone-pill ', 'badge '), ANTIDRIVERS_SOURCE.replaceAll('heatmap-cell tone-pill', 'heatmap-cell')), ['бейдж', 'ячейка с тоном', 'ячейка без тона']);
});

const PYTHON = new URL('../.venv/bin/python3', import.meta.url).pathname;

test('J-15 выгрузка открывается openpyxl с листами и значениями', { skip: !existsSync(PYTHON) && 'нет .venv с openpyxl' }, () => {
  const model = { current: days.map((day) => ({ ...day, voc: 4.5, count: 1 })), previous: [], plan: null };
  const dir = mkdtempSync(path.join(tmpdir(), 'voc-export-'));
  try {
    const file = path.join(dir, 'book.xlsx');
    writeFileSync(file, buildXlsx(dynamicsSheets(context(), model, 'day')));
    const script = 'import sys, openpyxl\nbook = openpyxl.load_workbook(sys.argv[1])\nprint(book.sheetnames)\nprint(book["Динамика VOC"]["C2"].value, book["Параметры"]["B3"].value)';
    const output = execFileSync(PYTHON, ['-I', '-c', script, file], { encoding: 'utf8' });
    assert.match(output, /\['Параметры', 'Динамика VOC'\]/);
    assert.match(output, /4\.5 АБМ/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
