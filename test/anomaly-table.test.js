import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { COLUMNS, buildAnomalyTable, parseArgs, toCsv } from '../tools/anomaly_table.mjs';
import { compareAnomalies, detectAnomalies, distinctAnomalies } from '../site/js/core/anomalies.js';
import { customPeriod } from '../site/js/core/period.js';
import { assertNoNaN } from './helpers/invariants.js';
import { rating } from './helpers/ratings.js';

const history = ['2026-04-17', '2026-04-20', '2026-04-21', '2026-04-22', '2026-04-23', '2026-04-24', '2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30'];
const period = customPeriod('2026-05-01', '2026-05-04');
const NBSP = '\u00a0';

function channelRows(channel, dropDays) {
  const rows = history.flatMap((date, index) => [
    rating({ channel, appeal_date: date, mark: index % 2 ? 4 : 5, problem: index % 2 ? 'Выписка' : null }),
    rating({ channel, appeal_date: date, mark: 5 }),
  ]);
  for (const date of ['2026-04-28', '2026-04-29', '2026-04-30']) rows.push(rating({ channel, appeal_date: date, mark: 5, segment: 'КИБ' }));
  for (const date of ['2026-05-01', '2026-05-04']) {
    if (!dropDays.includes(date)) {
      rows.push(rating({ channel, appeal_date: date, mark: 5 }), rating({ channel, appeal_date: date, mark: 4 }));
      continue;
    }
    for (const mark of [4, 4, 5]) rows.push(rating({ channel, appeal_date: date, mark, problem: 'Выписка', problem_type: 'Ошибка' }));
    rows.push(rating({ channel, appeal_date: date, mark: 4, segment: 'КИБ' }));
  }
  return rows;
}

const rows = [...channelRows('АБМ', ['2026-05-01', '2026-05-04']), ...channelRows('НИБ', ['2026-05-04'])];
const reference = {
  plan: [{ channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4.5, max: 4.9 }],
  labels: { channel: { АБМ: 'Мобильный банк' }, problem: { Выписка: 'Выписка не формируется' } },
};
const table = buildAnomalyTable({ rows, reference, period, minimumRatings: 0 });
const find = (channel, metric, dimension, date) =>
  table.find((entry) => entry.channel === channel && entry.metric === metric && entry.dimension === dimension && entry.date === date);

test('AT-1 table SHOULD hold every shown anomaly of every channel, newest day first across channels (D-51)', () => {
  const raw = ['АБМ', 'НИБ'].flatMap((channel) =>
    detectAnomalies({ rows: rows.filter((row) => row.channel === channel), reference, period, channel, dataEnd: '2026-05-04' }),
  );
  const expected = ['АБМ', 'НИБ'].flatMap((channel) => distinctAnomalies(raw.filter((anomaly) => anomaly.channel === channel))).sort(compareAnomalies);

  assert.ok(raw.some(({ duplicateOf }) => duplicateOf), 'в выборке есть копии — иначе проверка ничего не отсеивает');
  assert.equal(table.length, expected.length);
  assert.deepEqual(
    table.map(({ date, channel, metric, dimension }) => [date, channel, metric, dimension]),
    expected.map(({ date, channel, metric, dimension }) => [date, channel, metric, dimension]),
  );
  assert.equal(table[0].date, '2026-05-04');
  assert.ok(find('НИБ', 'voc', 'channel', '2026-05-04'), 'выпадение НИБ в понедельник');
});

test('AT-2 rows SHOULD follow the column contract, round as the dashboard and carry no NaN', () => {
  for (const entry of table) {
    assert.deepEqual(Object.keys(entry), COLUMNS);
    assertNoNaN(entry, entry.summary);
  }

  const voc = find('АБМ', 'voc', 'channel', '2026-05-01');
  assert.deepEqual(
    [voc.value, voc.mean_10d, voc.std_10d, voc.band_low, voc.band_high, voc.delta, voc.deviation],
    [4.25, 4.78, 0.24, 4.45, 5, -0.53, -2.3],
  );
  assert.deepEqual([voc.plan_min, voc.plan_max, voc.plan_status, voc.ratings, voc.window_days], [4.5, 4.9, 'below', 4, 10]);
  assert.equal(table.find((entry) => entry.item === 'ММБ' && entry.metric === 'voc' && entry.date === '2026-05-01').value, 4.33);

  const frequency = find('АБМ', 'frequency', 'problem', '2026-05-01');
  assert.deepEqual(
    [frequency.value, frequency.mean_10d, frequency.std_10d, frequency.band_low, frequency.delta, frequency.deviation],
    [3, 0.5, 0.5, 0, 2.5, 4.7],
  );
  assert.equal(frequency.item, 'Выписка не формируется');
  assert.equal(frequency.plan_status, null);
});

test('AT-3 summary SHOULD read as a sentence with labels, units, sigma sign, streak and plan', () => {
  const voc = find('АБМ', 'voc', 'channel', '2026-05-01');
  assert.equal(
    voc.summary,
    'Мобильный банк, канал целиком, 01.05.26: VOC 4,25 ниже коридора 4,45–5,00 ' +
      `(среднее за 10 рабочих дней 4,78; −0,53, −2,3σ); ниже плана 4,50–4,90; 4${NBSP}оценки за день`,
  );

  const frequency = find('АБМ', 'frequency', 'problem', '2026-05-01');
  assert.equal(
    frequency.summary,
    `Мобильный банк, проблема «Выписка не формируется», 01.05.26: 3${NBSP}оценки выше коридора 0,0–1,2 ` +
      `(среднее за 10 рабочих дней 0,5; +2,5, +4,7σ); всего за день 4${NBSP}оценки в канале`,
  );

  const streak = find('АБМ', 'frequency', 'problem', '2026-05-04');
  assert.equal(streak.streak_days, 2, 'выходные между пятницей и понедельником серию не рвут');
  assert.match(streak.summary, /2-й рабочий день подряд/);

  const flat = table.find((entry) => entry.channel === 'АБМ' && entry.metric === 'voc' && entry.item === 'КИБ' && entry.date === '2026-05-01');
  assert.equal(flat.window_days, 3);
  assert.match(flat.summary, /сегмент «КИБ», 01\.05\.26: VOC 4,00 ниже коридора 5,00–5,00 \(среднее за 3 рабочих дня 5,00; −1,00, разброса в окне не было\)/);
});

test('R-42 table SHOULD carry OS and main negative category rows, each named in the summary', () => {
  const osRows = history.flatMap((date) => [
    rating({ appeal_date: date, mark: 5, device_os: 'and' }),
    rating({ appeal_date: date, mark: 5, device_os: 'ios', segment: 'СБ' }),
    rating({ appeal_date: date, mark: 4, device_os: 'ios' }),
  ]);
  for (let index = 0; index < 3; index += 1) osRows.push(rating({ appeal_date: '2026-05-01', mark: 1, device_os: 'ios', category: 'Платежи' }));
  osRows.push(rating({ appeal_date: '2026-05-01', mark: 5, device_os: 'and' }));
  const osTable = buildAnomalyTable({ rows: osRows, reference: {}, period, minimumRatings: 0 });
  const os = osTable.find((entry) => entry.metric === 'voc' && entry.dimension === 'os' && entry.date === '2026-05-01');
  assert.equal(os?.item, 'iOS');
  assert.match(os.summary, /^АБМ, ОС «iOS», 01\.05\.26: VOC/);
  const category = osTable.find((entry) => entry.dimension === 'category' && entry.date === '2026-05-01');
  assert.equal(category?.metric, 'frequency');
  assert.match(category.summary, /категория основного негатива «Платежи»/);
  assert.ok(osTable.every(({ summary }) => !summary.includes('undefined')));
});

test('AT-5 csv SHOULD keep the column order, quote separators and leave nulls empty', () => {
  const csv = toCsv([{ ...table[0], summary: 'а, "б"\rв', plan_min: null }]);
  const [header] = csv.replace(/^﻿/, '').split('\r\n');

  assert.ok(csv.startsWith('﻿'));
  assert.equal(header, COLUMNS.join(','));
  assert.ok(csv.includes('"а, ""б""\rв"'));
  assert.ok(toCsv([{ ...table[0], summary: 'а\rб' }]).includes('"а\rб"'), 'одиночный CR тоже разрывает строку');
  assert.match(csv, /,,/);
});

test('AT-6 arguments SHOULD default to site/data and dist, resolve --out from the working directory and reject conflicts', () => {
  const defaults = parseArgs([]);
  assert.equal(defaults.source, 'data');
  assert.equal(defaults.out, path.resolve(import.meta.dirname, '..', 'dist'));

  const cwd = process.cwd();
  try {
    process.chdir(tmpdir());
    assert.equal(parseArgs(['--out', 'x']).out, path.join(process.cwd(), 'x'));
  } finally {
    process.chdir(cwd);
  }
  assert.equal(parseArgs(['--xlsx', 'real.xlsx']).source, null);

  for (const argv of [['--xlsx', ''], ['--xlsx', 'a', '--source', 'data'], ['--source', 'prod'], ['--from', '2026-05-01'], ['--toString', 'x'], ['out', 'x']]) {
    assert.throws(() => parseArgs(argv), undefined, argv.join(' '));
  }
});
