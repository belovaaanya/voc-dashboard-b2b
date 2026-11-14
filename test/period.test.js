import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  equalDaysPeriod,
  PRESETS,
  resolvePreset,
  previousPeriod,
  customPeriod,
} from '../site/js/core/period.js';
import { dayCount } from '../site/js/core/dates.js';

const range = ({ from, to }) => ({ from, to });

test('AC-1 resolvePreset month WHEN mid-May SHOULD return calendar May from the 1st, clamped at today', () => {
  const period = resolvePreset('month', '2026-05-10');

  assert.deepEqual(period, {
    preset: 'month',
    from: '2026-05-01',
    to: '2026-05-10',
    complete: false,
  });
});

test('AC-1 resolvePreset month WHEN last day of May SHOULD be a complete calendar month', () => {
  const period = resolvePreset('month', '2026-05-31');

  assert.deepEqual(period, {
    preset: 'month',
    from: '2026-05-01',
    to: '2026-05-31',
    complete: true,
  });
});

test('AC-2 previousPeriod WHEN complete calendar month SHOULD return the whole previous month', () => {
  const previous = previousPeriod(resolvePreset('month', '2026-05-31'));

  assert.deepEqual(range(previous), { from: '2026-04-01', to: '2026-04-30' });
});

test('AC-3 previousPeriod WHEN partial month SHOULD take the whole previous month (J-85)', () => {
  const previous = previousPeriod(resolvePreset('month', '2026-05-10'));

  assert.deepEqual(range(previous), { from: '2026-04-01', to: '2026-04-30' });
});

test('AC-4 previousPeriod WHEN partial period SHOULD be complete for every preset (J-85)', () => {
  for (const preset of PRESETS) {
    const current = resolvePreset(preset, '2026-05-10');
    const previous = previousPeriod(current);

    assert.equal(previous.complete, true, `${preset}: прошлый период полный`);
    /* Окна 7 и 30 дней и прошлая неделя сравниваются с тем же числом дней перед собой, календарные блоки — с блоком */
    const window = ['days-7', 'days-30', 'previous-week'].includes(preset);
    if (window) assert.equal(dayCount(previous), dayCount(current), `${preset}: то же число дней`);
    else assert.ok(dayCount(previous) >= (current.complete ? 28 : dayCount(current)) || !current.complete, `${preset}: полный блок`);
  }
});

test('AC-4 previousPeriod WHEN complete calendar period SHOULD return the whole previous calendar period', () => {
  const halfYear = previousPeriod(resolvePreset('half-year', '2026-06-30'));
  const year = previousPeriod(resolvePreset('calendar-year', '2026-12-31'));

  assert.deepEqual(range(halfYear), { from: '2025-07-01', to: '2025-12-31' });
  assert.deepEqual(range(year), { from: '2025-01-01', to: '2025-12-31' });
});

test('AC-4a previousPeriod WHEN previous calendar period is shorter SHOULD clamp to its end', () => {
  const current = resolvePreset('month', '2026-03-29');
  const previous = previousPeriod(current);

  assert.deepEqual(range(previous), { from: '2026-02-01', to: '2026-02-28' });
  assert.equal(dayCount(current), 29);
  assert.equal(dayCount(previous), 28);
});

test('AC-4 resolvePreset days-365 SHOULD be rolling and always complete', () => {
  const current = resolvePreset('days-365', '2026-05-10');

  assert.equal(current.to, '2026-05-10');
  assert.equal(dayCount(current), 365);
  assert.equal(current.complete, true);

  const previous = previousPeriod(current);
  assert.equal(dayCount(previous), 365);
  assert.equal(previous.to, addOneDayBefore(current.from));
});

test('AC-4 resolvePreset half-year and years-5 SHOULD start at a calendar boundary', () => {
  assert.equal(resolvePreset('half-year', '2026-05-10').from, '2026-01-01');
  assert.equal(resolvePreset('half-year', '2026-08-10').from, '2026-07-01');
  assert.equal(resolvePreset('calendar-year', '2026-05-10').from, '2026-01-01');
  assert.equal(resolvePreset('years-5', '2026-05-10').from, '2022-01-01');
});

test('AC-4 previousPeriod WHEN partial half-year SHOULD start at the previous half-year boundary', () => {
  const previous = previousPeriod(resolvePreset('half-year', '2026-05-10'));

  assert.equal(previous.from, '2025-07-01');
});

test('AC-4 previousPeriod WHEN custom range SHOULD return the days immediately before it', () => {
  const previous = previousPeriod(customPeriod('2026-05-04', '2026-05-10'));

  assert.deepEqual(range(previous), { from: '2026-04-27', to: '2026-05-03' });
});

test('dayCount SHOULD count both ends of the range', () => {
  assert.equal(dayCount({ from: '2026-05-10', to: '2026-05-10' }), 1);
  assert.equal(dayCount({ from: '2026-05-01', to: '2026-05-31' }), 31);
});

test('resolvePreset WHEN preset is unknown SHOULD throw instead of guessing', () => {
  assert.throws(() => resolvePreset('week', '2026-05-10'), /week/);
});

test('J-61 quarter and previous month/quarter SHOULD resolve to calendar blocks and compare with the block before', () => {
  assert.deepEqual(range(resolvePreset('quarter', '2026-05-10')), { from: '2026-04-01', to: '2026-05-10' });
  assert.deepEqual(range(previousPeriod(resolvePreset('quarter', '2026-05-10'))), { from: '2026-01-01', to: '2026-03-31' });
  assert.deepEqual(range(resolvePreset('previous-quarter', '2026-05-10')), { from: '2026-01-01', to: '2026-03-31' });
  assert.deepEqual(range(previousPeriod(resolvePreset('previous-quarter', '2026-05-10'))), { from: '2025-10-01', to: '2025-12-31' });
  assert.deepEqual(range(resolvePreset('previous-month', '2026-01-15')), { from: '2025-12-01', to: '2025-12-31' });
  assert.deepEqual(range(previousPeriod(resolvePreset('previous-month', '2026-01-15'))), { from: '2025-11-01', to: '2025-11-30' });
  assert.equal(resolvePreset('previous-month', '2026-05-10').complete, true);
});

test('PRESETS SHOULD keep old presets for links and add the J-61 shortcuts', () => {
  assert.deepEqual(PRESETS, [
    'month',
    'previous-month',
    'quarter',
    'previous-quarter',
    'half-year',
    'calendar-year',
    'days-365',
    'years-5',
    'days-7',
    'days-30',
    'previous-week',
    'previous-month-2',
    'previous-quarter-2',
  ]);
});

function addOneDayBefore(iso) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

test('previousPeriod WHEN preset is years-5 SHOULD return the five calendar years before the block', () => {
  const complete = previousPeriod(resolvePreset('years-5', '2026-12-31'));
  const partial = previousPeriod(resolvePreset('years-5', '2026-05-10'));

  assert.deepEqual(range(complete), { from: '2017-01-01', to: '2021-12-31' });
  assert.equal(partial.from, '2017-01-01');
});

test('previousPeriod SHOULD return a period that can be asked for its own previous one', () => {
  const may = resolvePreset('month', '2026-05-31');
  const april = previousPeriod(may);

  assert.deepEqual(april, {
    preset: 'month',
    from: '2026-04-01',
    to: '2026-04-30',
    complete: true,
  });
  assert.deepEqual(range(previousPeriod(april)), { from: '2026-03-01', to: '2026-03-31' });
});

test('previousPeriod WHEN the current period is partial SHOULD chain through whole months (J-85)', () => {
  const may = resolvePreset('month', '2026-05-10');
  const april = previousPeriod(may);

  assert.equal(april.complete, true);
  assert.deepEqual(range(previousPeriod(april)), { from: '2026-03-01', to: '2026-03-31' });
});

test('resolvePreset WHEN the day does not exist in that month SHOULD throw instead of rolling over', () => {
  assert.throws(() => resolvePreset('month', '2026-02-30'), /2026-02-30/);
  assert.throws(() => resolvePreset('month', '2026-06-31'), /2026-06-31/);
  assert.throws(() => resolvePreset('month', '2026-13-01'), /2026-13-01/);
});

test('customPeriod WHEN the range is reversed SHOULD throw instead of producing negative days', () => {
  assert.throws(() => customPeriod('2026-05-10', '2026-05-01'), /2026-05-10/);
});

test('равное число дней: неполный период — те же дни прошлого от его начала, не дальше его конца', () => {
  const month = (from, to, complete) => ({ preset: 'month', from, to, complete });
  assert.deepEqual(equalDaysPeriod(month('2026-11-01', '2026-11-09', false), month('2026-10-01', '2026-10-31', true)),
    month('2026-10-01', '2026-10-09', true), '01.11–09.11 → 01.10–09.10');
  assert.deepEqual(equalDaysPeriod(month('2026-03-01', '2026-03-30', false), month('2026-02-01', '2026-02-28', true)).to, '2026-02-28', '30 дней марта — весь февраль');
  assert.deepEqual(equalDaysPeriod(month('2026-03-01', '2026-03-31', true), month('2026-02-01', '2026-02-28', true)).to, '2026-02-28', 'полный месяц — с прошлым целиком');
  assert.equal(equalDaysPeriod(month('2026-05-01', '2026-05-31', true), month('2026-04-01', '2026-04-30', true)).to, '2026-04-30');
  const quarter = { preset: 'quarter', from: '2026-10-01', to: '2026-11-09', complete: false };
  assert.deepEqual(equalDaysPeriod(quarter, { preset: 'quarter', from: '2026-07-01', to: '2026-09-30', complete: true }).to, '2026-08-09', 'квартал: 40 дней → 01.07–09.08');
  const custom = { preset: 'custom', from: '2026-05-10', to: '2026-05-19', complete: true };
  const before = { preset: 'custom', from: '2026-04-30', to: '2026-05-09', complete: true };
  assert.deepEqual(equalDaysPeriod(custom, before), before, 'произвольный диапазон — прошлый той же длины целиком');
  assert.equal(equalDaysPeriod(month('2026-11-01', '2026-11-09', false), month('2026-10-01', '2026-10-31', true), '2026-10-02'), null, 'окно раньше начала выгрузки — сравнения нет');
  assert.ok(equalDaysPeriod(month('2026-11-01', '2026-11-09', false), month('2026-10-01', '2026-10-31', true), '2026-10-01'), 'positive control: начало выгрузки в первый день окна');
  assert.equal(equalDaysPeriod(month('2026-11-01', '2026-11-09', false), null), null);
});
