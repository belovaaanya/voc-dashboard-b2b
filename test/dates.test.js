/** J-180: единственный модуль разбора и сдвига ISO-дат. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MS_PER_DAY, addDays, dayCount, daysBetween, earliestDate, isIsoDate, isoDate, latestDate, parseIso, shiftDay, weekdayOf,
} from '../site/js/core/dates.js';

test('DATES-1 isIsoDate accepts calendar dates only; parseIso throws on the rest', () => {
  for (const value of ['2026-05-01', '2024-02-29', '2026-12-31']) {
    assert.equal(isIsoDate(value), true, value);
    assert.equal(isoDate(parseIso(value)), value);
  }
  for (const value of ['2026-02-30', '2025-02-29', '2026-13-01', '2026-5-1', '2026-05-01T00:00:00Z', '', null, undefined, 20260501]) {
    assert.equal(isIsoDate(value), false, String(value));
    assert.throws(() => parseIso(value), /Не дата/);
  }
});

test('DATES-2 shifts and spans are calendar days in UTC, across months and leap years', () => {
  assert.equal(MS_PER_DAY, 86_400_000);
  assert.equal(shiftDay('2024-02-28', 1), '2024-02-29');
  assert.equal(shiftDay('2024-03-01', -1), '2024-02-29');
  assert.equal(shiftDay('2026-01-01', -1), '2025-12-31');
  assert.equal(isoDate(addDays(parseIso('2026-05-31'), 1)), '2026-06-01');
  assert.equal(daysBetween('2026-05-01', '2026-05-31'), 30);
  assert.equal(daysBetween('2026-05-31', '2026-05-01'), -30);
  assert.equal(dayCount({ from: '2026-05-04', to: '2026-05-04' }), 1);
  assert.equal(dayCount({ from: '2024-01-01', to: '2024-12-31' }), 366);
  assert.deepEqual(['2026-05-03', '2026-05-04', '2026-05-09'].map(weekdayOf), [0, 1, 6]);
});

test('DATES-3 earliest and latest rating dates skip rows without a date; empty input is an empty string', () => {
  const rows = [{ appeal_date: '2026-05-04' }, { appeal_date: undefined }, { appeal_date: '2026-04-17' }, { appeal_date: '2026-05-01' }];
  assert.equal(earliestDate(rows), '2026-04-17');
  assert.equal(latestDate(rows), '2026-05-04');
  assert.equal(earliestDate([{ appeal_date: undefined }, { appeal_date: '2026-05-02' }]), '2026-05-02');
  assert.equal(earliestDate([]), '');
  assert.equal(latestDate([]), '');
});
