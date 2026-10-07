import { test } from 'node:test';
import assert from 'node:assert/strict';

import { COLUMNS, buildAnomalyTable, toCsv } from '../tools/anomaly_table.mjs';
import { compareAnomalies, detectAnomalies } from '../site/js/anomalies.js';
import { customPeriod } from '../site/js/period.js';
import { assertNoNaN } from './helpers/invariants.js';
import { rating } from './helpers/ratings.js';

const period = customPeriod('2026-05-01', '2026-05-02');
const days = Array.from({ length: 10 }, (_, index) => `2026-04-${String(21 + index).padStart(2, '0')}`);

function channelRows(channel, dropOn) {
  const rows = days.flatMap((date, index) => [
    rating({ channel, appeal_date: date, mark: index % 2 ? 4 : 5, problem: index % 2 ? 'Выписка' : null }),
    rating({ channel, appeal_date: date, mark: index % 2 ? 5 : 4, segment: 'СБ' }),
  ]);
  for (const date of ['2026-05-01', '2026-05-02']) {
    const mark = date === dropOn ? 1 : 5;
    rows.push(rating({ channel, appeal_date: date, mark, problem: 'Выписка' }));
    rows.push(rating({ channel, appeal_date: date, mark, problem: 'Выписка' }));
  }
  return rows;
}

const rows = [...channelRows('АБМ', '2026-05-01'), ...channelRows('НИБ', '2026-05-02')];
const reference = {
  plan: [{ channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4.5, max: 4.9 }],
  labels: { channel: { АБМ: 'Мобильный банк' }, problem: { Выписка: 'Выписка не формируется' } },
};
const table = buildAnomalyTable({ rows, reference, period });

test('AT-1 table SHOULD hold every anomaly of every channel, newest day first across channels', () => {
  const expected = ['АБМ', 'НИБ']
    .flatMap((channel) =>
      detectAnomalies({ rows: rows.filter((row) => row.channel === channel), reference, period, channel }).map(
        (anomaly) => ({ ...anomaly, channel }),
      ),
    )
    .sort(compareAnomalies);

  assert.ok(table.length > 0);
  assert.deepEqual(
    table.map(({ date, channel, dimension, direction }) => [date, channel, dimension, direction]),
    expected.map(({ date, channel, dimension, direction }) => [date, channel, dimension, direction]),
  );
  assert.ok(table.findIndex(({ channel }) => channel === 'НИБ') < table.findIndex(({ channel }) => channel === 'АБМ'));
});

test('AT-2 rows SHOULD follow the column contract, round as the dashboard and carry no NaN', () => {
  for (const entry of table) {
    assert.deepEqual(Object.keys(entry), COLUMNS);
    assertNoNaN(entry, entry.summary);
  }

  const voc = table.find(({ channel, dimension, date }) => channel === 'АБМ' && dimension === 'channel' && date === '2026-05-01');
  assert.equal(voc.value, 1);
  assert.equal(voc.mean_10d, 4.5);
  assert.equal(voc.std_10d, 0);
  assert.equal(voc.plan_status, 'below');
  assert.equal(voc.plan_min, 4.5);

  const frequency = table.find(({ channel, dimension, date }) => channel === 'АБМ' && dimension === 'problem' && date === '2026-05-01');
  assert.equal(frequency.value, 2);
  assert.equal(frequency.mean_10d, 0.5);
  assert.equal(frequency.std_10d, 0.5);
  assert.equal(frequency.deviation, 2.8);
  assert.equal(frequency.item, 'Выписка не формируется');
});

test('AT-3 summary SHOULD read as a sentence with labels, streak, plan and a flat window', () => {
  const flat = table.find(({ channel, dimension, date }) => channel === 'АБМ' && dimension === 'channel' && date === '2026-05-01');
  assert.match(flat.summary, /^Мобильный банк, канал целиком, 01\.05\.26: VOC 1,00 ниже коридора/);
  assert.match(flat.summary, /разброса в окне не было/);
  assert.match(flat.summary, /ниже плана 4,50–4,90/);

  const streak = table.find(({ channel, dimension, date }) => channel === 'АБМ' && dimension === 'problem' && date === '2026-05-02');
  assert.equal(streak.streak_days, 3, 'серия начинается 30.04, до периода');
  assert.match(streak.summary, /3-й день подряд/);
  assert.match(streak.summary, /проблема «Выписка не формируется»/);

  const first = table.find(({ streak_days: streakDays }) => streakDays === 1);
  assert.doesNotMatch(first.summary, /подряд/);
});

test('AT-4 csv SHOULD keep the column order, quote separators and leave nulls empty', () => {
  const csv = toCsv([{ ...table[0], summary: 'а, "б"\nв', plan_min: null }]);
  const [header] = csv.replace(/^﻿/, '').split('\r\n');

  assert.ok(csv.startsWith('﻿'));
  assert.equal(header, COLUMNS.join(','));
  assert.ok(csv.includes('"а, ""б""\nв"'));
  assert.match(csv, /,,/);
});
