import { test } from 'node:test';
import assert from 'node:assert/strict';

import { channelDimensions, DIMENSIONS, osName, servableFilters } from '../site/js/core/dimensions.js';
import { planForSlice } from '../site/js/core/plan.js';
import { createSelector } from '../site/js/state/selection.js';
import { readState, toSearch } from '../site/js/state/url-state.js';
import { rating } from './helpers/ratings.js';

const OS = DIMENSIONS.find(({ key }) => key === 'os');
const MAY = { from: '2026-05-01', to: '2026-05-31' };
const PLANS = [{ channel: 'АБМ', segment: null, period_from: MAY.from, period_to: MAY.to, min: 4.8, max: 4.9 }];

const rows = () => [
  rating({ channel: 'АБМ', device_os: 'and', mark: 1 }),
  rating({ channel: 'АБМ', device_os: 'ios', mark: 5 }),
  rating({ channel: 'АБМ', device_os: 'Desktop OS', mark: 4 }),
  rating({ channel: 'АБМ', device_os: null, mark: 3 }),
  rating({ channel: 'НИБ', device_os: null, mark: 2 }),
];

test('R-40 ОС SHOULD project device_os as Android / iOS and keep unknown text as is', () => {
  assert.deepEqual([OS.title, OS.allCaption], ['Опер. система', 'Все опер. системы']);
  assert.deepEqual(['and', 'ios', ' Desktop OS ', '', null, undefined].map(osName), ['Android', 'iOS', 'Desktop OS', null, null, null]);
  assert.deepEqual(['And', 'AND', 'android', 'IOS', 'constructor'].map(osName), ['Android', 'Android', 'Android', 'iOS', 'constructor'], 'J-112: регистр кода не делит ОС на два значения фильтра');
  const options = channelDimensions(rows(), 'АБМ', null).find(({ key }) => key === 'os').options;
  assert.deepEqual(options, ['Android', 'Desktop OS', 'iOS']);
});

test('R-40 ОС filter SHOULD be hidden for a channel without OS values (НИБ) and dropped from a link', () => {
  assert.equal(channelDimensions(rows(), 'НИБ', null).some(({ key }) => key === 'os'), false);
  assert.equal(channelDimensions(rows(), 'АБМ', null).some(({ key }) => key === 'os'), true);
  const filters = { os: ['Android'], segment: ['ММБ'] };
  assert.deepEqual(servableFilters(filters, channelDimensions(rows(), 'НИБ', null)), { segment: ['ММБ'] });
});

test('J-118 ОС filter SHOULD stay hidden for НИБ even when its ratings carry device_os', () => {
  const withNibOs = [...rows(), rating({ channel: 'НИБ', device_os: 'Windows', mark: 4 }), rating({ channel: 'НИБ', device_os: 'ios', mark: 5 })];
  assert.equal(channelDimensions(withNibOs, 'АБМ', null).some(({ key }) => key === 'os'), true, 'positive control: АБМ keeps the filter');
  assert.equal(channelDimensions(withNibOs, 'НИБ', null).some(({ key }) => key === 'os'), false);
  assert.deepEqual(servableFilters({ os: ['iOS'] }, channelDimensions(withNibOs, 'НИБ', null)), {}, 'os из ссылки на НИБ снимается');
});

test('R-40 ОС filter SHOULD narrow the slice with OR inside the dimension and round-trip the URL', () => {
  const state = { channel: 'АБМ', filters: { os: ['Android', 'iOS'] } };
  const dimensions = channelDimensions(rows(), 'АБМ', null);
  const { rows: slice } = createSelector({ rows: rows(), state, period: MAY, dimensions, reference: null })();
  assert.deepEqual(slice.map(({ device_os: os }) => os), ['and', 'ios']);
  assert.deepEqual(readState(toSearch({ ...state, ...MAY })).filters, { os: ['Android', 'iOS'] });
});

test('R-40 ОС filter SHOULD retain the channel corridor (J-14)', () => {
  assert.ok(planForSlice(PLANS, { channel: 'АБМ', ...MAY, filters: {} }), 'positive control: the channel corridor exists');
  assert.equal(planForSlice(PLANS, { channel: 'АБМ', ...MAY, filters: { os: ['iOS'] } }), PLANS[0]);
});

test('R-40 a selected value missing from the new channel SHOULD be dropped, not hidden from the popover', () => {
  const nib = channelDimensions(rows(), 'НИБ', null);
  const segment = nib.find(({ key }) => key === 'segment').options[0];
  const filters = { segment: [segment, 'нет-в-канале'], trigger: ['нет-в-канале'] };
  assert.deepEqual(servableFilters(filters, nib), { segment: [segment] });
});
