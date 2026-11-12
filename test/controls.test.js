import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PERIOD_PRESETS,
  periodFromState,
  periodForPreset,
  validateCustomPeriod,
  toggleSelectedValue,
  presetLabel,
  presetName,
} from '../site/js/state/controls.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { defaultPeriod, previousPeriod } from '../site/js/core/period.js';
import { readState, toSearch } from '../site/js/state/url-state.js';

test('J-61 period shortcuts SHOULD be the current and previous quarter and month, named by the period itself', () => {
  assert.deepEqual(PERIOD_PRESETS.map(({ value }) => value), ['quarter', 'previous-quarter', 'month', 'previous-month']);
  const may = { to: '2026-05-31' };
  assert.deepEqual(PERIOD_PRESETS.map(({ value }) => presetLabel(value, may)), ['Q2’26', 'Q1’26', 'Май', 'Апрель']);
  const january = { to: '2027-01-15' };
  assert.deepEqual(PERIOD_PRESETS.map(({ value }) => presetLabel(value, january)), ['Q1’27', 'Q4’26', 'Январь', 'Декабрь’26'], 'прошлый год подписан годом');
  assert.equal(presetName('previous-month', january), 'Прошлый месяц: декабрь 2026');
  assert.equal(presetName('quarter', may), 'Текущий квартал: Q2 2026');
});

test('AC-1 preset SHOULD be anchored to the last export date (D-41)', () => {
  assert.deepEqual(periodForPreset('calendar-year', { to: '2026-05-31' }), {
    preset: 'calendar-year',
    from: '2026-01-01',
    to: '2026-05-31',
    complete: false,
  });
  assert.deepEqual(periodForPreset('days-365', { to: '2026-05-31' }), {
    preset: 'days-365',
    from: '2025-06-01',
    to: '2026-05-31',
    complete: true,
  });
});

test('AC-1 calendar preset SHOULD keep calendar comparison after URL round-trip', () => {
  const manifestPeriod = { current: '2026-05', to: '2026-05-31' };
  const selected = periodForPreset('month', manifestPeriod);
  const restoredState = readState(toSearch({ ...selected, channel: 'АБМ', filters: {} }));
  const restored = periodFromState(restoredState, defaultPeriod(manifestPeriod), manifestPeriod);

  assert.deepEqual(previousPeriod(restored), {
    preset: 'month',
    from: '2026-04-01',
    to: '2026-04-30',
    complete: true,
  });
});

test('AC-1 preset guard SHOULD reject a manifest without the export end date', () => {
  assert.throws(() => periodForPreset('month', {}), /period\.to/);
});

test('AC-2 custom period validation SHOULD keep incomplete and reversed ranges unapplied', () => {
  assert.deepEqual(validateCustomPeriod('', '2026-05-31'), {
    period: null,
    error: 'Выберите начало и конец периода',
  });
  assert.deepEqual(validateCustomPeriod('2026-06-01', '2026-05-31'), {
    period: null,
    error: 'Начало периода должно быть не позже конца',
  });
});

test('AC-2 custom period validation SHOULD return a valid period', () => {
  assert.deepEqual(validateCustomPeriod('2026-05-10', '2026-05-20'), {
    period: {
      preset: 'custom',
      from: '2026-05-10',
      to: '2026-05-20',
      complete: true,
    },
    error: null,
  });
});

test('AC-4 filter draft SHOULD toggle values without mutating the current selection', () => {
  const selected = ['ММБ'];

  assert.deepEqual(toggleSelectedValue(selected, 'СБ'), ['ММБ', 'СБ']);
  assert.deepEqual(toggleSelectedValue(selected, 'ММБ'), []);
  assert.deepEqual(selected, ['ММБ']);
});

test('AC-3 dimensions SHOULD call scenarios triggers, domains ФО and read roles from role_name (R-31)', () => {
  assert.deepEqual(DIMENSIONS.map(({ key }) => key), ['segment', 'trigger', 'cp', 'product', 'domain', 'role', 'os']);
  assert.equal(DIMENSIONS.find(({ key }) => key === 'trigger').title, 'Триггеры');
  assert.equal(DIMENSIONS.find(({ key }) => key === 'domain').allCaption, 'Все ФО');
  assert.equal(DIMENSIONS.find(({ key }) => key === 'role').allCaption, 'Все роли');
  assert.equal(DIMENSIONS.some(({ title }) => title === 'Сценарии'), false);
});

test('R-31 export without roles SHOULD hide the role filter, with roles show it', async () => {
  const { availableDimensions } = await import('../site/js/core/dimensions.js');
  const row = { segment: 'ММБ', operations: ['Вход'], domain: 'Доступ', role: null };
  assert.equal(availableDimensions([row], null).some(({ key }) => key === 'role'), false);
  assert.deepEqual(availableDimensions([{ ...row, role: 'Бухгалтер' }], null).find(({ key }) => key === 'role').options, ['Бухгалтер']);
});

test('R-31 a role filter from a link SHOULD be dropped when the export has no roles', async () => {
  const { availableDimensions, servableFilters } = await import('../site/js/core/dimensions.js');
  const row = { segment: 'ММБ', operations: ['Вход'], domain: 'Доступ', role: null };
  const filters = { segment: ['ММБ'], role: ['Бухгалтер'] };
  assert.deepEqual(servableFilters(filters, availableDimensions([row], null)), { segment: ['ММБ'] });
  assert.deepEqual(servableFilters(filters, availableDimensions([{ ...row, role: 'Бухгалтер' }], null)), filters);
});
