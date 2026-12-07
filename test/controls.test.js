import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PERIOD_ROWS,
  clampToData,
  outOfDataHint,
  periodFromState,
  presetHasData,
  periodForPreset,
  validateCustomPeriod,
  toggleSelectedValue,
  presetLabel,
  presetName,
} from '../site/js/state/controls.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { defaultPeriod, previousPeriod } from '../site/js/core/period.js';
import { readState, toSearch } from '../site/js/state/url-state.js';

test('выбор периода — строки «Быстро», «Месяцы», «Кварталы» по три периода, новые слева; незаконченный — «по ДД.ММ»', () => {
  assert.deepEqual(PERIOD_ROWS.map(({ label }) => label), ['Быстро', 'Месяцы', 'Кварталы']);
  const november = { from: '2026-04-01', to: '2026-11-09' };
  assert.deepEqual(PERIOD_ROWS.map(({ presets }) => presets.map(({ value }) => presetLabel(value, november))), [
    ['7 дней', '30 дней', 'Прошлая неделя'],
    ['Ноябрь · по 09.11', 'Октябрь', 'Сентябрь'],
    ['Q4’26 · по 09.11', 'Q3’26', 'Q2’26'],
  ]);
  const may = { to: '2026-05-31' };
  assert.equal(presetLabel('month', may), 'Май', 'законченный месяц — без «по»');
  const january = { to: '2027-01-15' };
  assert.deepEqual(['previous-month', 'previous-month-2', 'previous-quarter'].map((value) => presetLabel(value, january)), ['Декабрь’26', 'Ноябрь’26', 'Q4’26'], 'прошлый год подписан годом');
  assert.equal(presetName('previous-month', january), 'Прошлый месяц: декабрь 2026');
  assert.equal(presetName('quarter', november), 'Текущий квартал: Q4 2026, по 09.11.2026');
  assert.equal(presetName('days-7', november), 'Последние 7 дней: 03.11–09.11.2026');
});

test('быстрые окна кончаются последней датой выгрузки, прошлая неделя — последняя полная пн–вс', () => {
  const monday = { to: '2026-11-09' };
  assert.deepEqual([periodForPreset('days-7', monday).from, periodForPreset('days-7', monday).to], ['2026-11-03', '2026-11-09']);
  assert.deepEqual([periodForPreset('days-30', monday).from, periodForPreset('days-30', monday).to], ['2026-10-11', '2026-11-09']);
  assert.deepEqual([periodForPreset('previous-week', monday).from, periodForPreset('previous-week', monday).to], ['2026-11-02', '2026-11-08']);
  const sunday = { to: '2026-11-08' };
  assert.deepEqual([periodForPreset('previous-week', sunday).from, periodForPreset('previous-week', sunday).to], ['2026-11-02', '2026-11-08'], 'выгрузка до воскресенья — её неделя полная');
  assert.deepEqual(previousPeriod(periodForPreset('days-7', monday)), { preset: 'days-7', from: '2026-10-27', to: '2026-11-02', complete: true }, 'сравнение — то же число дней перед окном');
  assert.deepEqual([periodForPreset('previous-quarter-2', monday).from, periodForPreset('previous-quarter-2', monday).to], ['2026-04-01', '2026-06-30']);
});

test('период без дат в выгрузке недоступен; новые preset ходят через URL', () => {
  const short = { from: '2026-08-15', to: '2026-11-09' };
  assert.deepEqual(PERIOD_ROWS[2].presets.map(({ value }) => presetHasData(value, short)), [true, true, false], 'Q2 целиком до начала выгрузки');
  assert.equal(presetHasData('previous-month-2', short), true, 'сентябрь в выгрузке есть');
  for (const preset of ['days-7', 'days-30', 'previous-week', 'previous-month-2', 'previous-quarter-2']) {
    assert.equal(readState(toSearch({ channel: 'АБМ', preset, from: '2026-11-03', to: '2026-11-09', filters: {} })).preset, preset, `${preset} в адресе`);
  }
  const state = { preset: 'days-7', from: '2026-11-03', to: '2026-11-09' };
  assert.equal(periodFromState(state, null, { to: '2026-11-09' }).preset, 'days-7', 'ссылка на период открывает тот же preset');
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
  assert.equal(DIMENSIONS.find(({ key }) => key === 'domain').allCaption, 'Все функ. области');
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

test('Фильтр «Сегменты» без «Без сегмента» и «NA»: старая ссылка с ними снимается, оценки остаются в срезах', async () => {
  const { availableDimensions, servableFilters, DIMENSIONS } = await import('../site/js/core/dimensions.js');
  const rows = ['ММБ', 'Без сегмента', 'NA', 'КИБ', 'ЛПР'].map((segment) => ({ segment, operations: ['Вход'], role: null }));
  const segment = availableDimensions(rows, null).find(({ key }) => key === 'segment');
  assert.deepEqual(segment.options, ['КИБ', 'ЛПР', 'ММБ'], 'заглушки сегмента в списке не стоят, прочие коды — стоят');
  assert.deepEqual(servableFilters({ segment: ['Без сегмента', 'ММБ'] }, availableDimensions(rows, null)), { segment: ['ММБ'] });
  const cut = DIMENSIONS.find(({ key }) => key === 'segment');
  assert.deepEqual(cut.values({ segment: 'Без сегмента' }), ['Без сегмента'], 'срезы и расчёты видят оценку без сегмента как раньше');
});

test('свой диапазон SHOULD отклоняться с подсказкой, если дата вне выгрузки, и пропускать границы выгрузки', () => {
  const data = { from: '2026-04-01', to: '2026-10-31' };
  const hint = 'Данные есть только за 01.04.26–31.10.26. Выберите даты в этом диапазоне';

  assert.equal(validateCustomPeriod('2026-05-10', '2026-05-20', data).error, null, 'внутри выгрузки');
  assert.equal(validateCustomPeriod('2026-04-01', '2026-10-31', data).error, null, 'границы выгрузки включены');
  assert.deepEqual(validateCustomPeriod('2026-11-01', '2026-11-05', data), { period: null, error: hint }, 'после выгрузки');
  assert.equal(validateCustomPeriod('2026-10-01', '2026-11-01', data).error, hint, 'конец на день позже последней даты');
  assert.equal(validateCustomPeriod('2026-03-31', '2026-04-10', data).error, hint, 'начало на день раньше первой даты');
  assert.notEqual(validateCustomPeriod('2026-05-10', '2026-05-20').period, null, 'без границ выгрузки проверка не применяется');
});

test('outOfDataHint SHOULD работать без нижней границы выгрузки', () => {
  assert.equal(outOfDataHint('2026-05-01', '2026-05-02', { to: '2026-10-31' }), null);
  assert.match(outOfDataHint('2026-11-01', '2026-11-02', { to: '2026-10-31' }), /только по 31\.10\.26/);
});

test('clampToData SHOULD прижимать дату шортката к границам выгрузки и не трогать внутренние', () => {
  const data = { from: '2026-04-01', to: '2026-05-31' };
  assert.equal(clampToData('2026-03-15', data), '2026-04-01');
  assert.equal(clampToData('2026-06-02', data), '2026-05-31');
  assert.equal(clampToData('2026-05-10', data), '2026-05-10');
});
