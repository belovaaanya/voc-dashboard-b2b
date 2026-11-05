import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { createSelector } from '../site/js/selection.js';
import { DIMENSIONS } from '../site/js/dimensions.js';
installFakeDocument();
const { createBlock } = await import('../site/js/block.js');
const { renderInsights, eventText } = await import('../site/js/blocks/insights.js');
const { noAnomaliesText } = await import('../site/js/blocks/insights.js');

const reference = {
  plan: [{ channel: 'АБМ', segment: null, period_from: '2026-01-01', period_to: '2026-12-31', min: 4.7, max: 4.9 }],
  rollouts: [{ channel: 'АБМ', date: '2026-05-08', users: 110, feature: 'Новая форма', app_version: '12.4', os: 'Android' }],
  incidents: [{ channel: 'АБМ', date: '2026-05-07', effect: 0.12, product: 'Платежи', description: 'Сбой отправки' }],
};
/* D-62: снижение считается по оценкам окна — первым шести дням хватает сорока одной пятёрки */
const rows = ['2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30', '2026-05-01', '2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-05-08']
  .flatMap((appeal_date, i) => Array.from({ length: i < 6 ? 41 : 1 }, () => rating({ appeal_date, mark: i < 6 ? 5 : 4, operations: ['A'] })));
function setup(days = []) {
  const period = { from: '2026-05-01', to: '2026-05-08' };
  const state = { channel: 'АБМ', filters: {}, days, focus: null };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  const context = { rows, state, period, reference, select, slice: select().rows, label: (dimension, key) => key, minimumEventRatings: 0, setState() {} };
  const block = createBlock({ id: 'insights', title: 'Тест' });
  renderInsights(block, context);
  const chip = (label) => block.element.querySelectorAll('.insight-kind').find((node) => readableText(node.querySelector('.insight-kind__label')) === label);
  const choose = (label) => chip(label).dispatch('click');
  const kinds = () => block.element.querySelectorAll('.insight-row').map((row) => row.attributes['aria-label'].split('. ')[1]);
  return { block, context, chip, choose, kinds, text: () => readableText(block.element) };
}

test('J-50 one feed shows every kind at once, newest first; no tabs, delta or influence control', () => {
  const { block, chip, kinds, text } = setup();
  assert.equal(block.element.querySelectorAll('[role="tab"]').length, 0, 'вкладок нет');
  assert.deepEqual(block.element.querySelectorAll('.insight-kind__label').map(readableText), ['Критическое снижение', 'Авария', 'Раскатка', 'Инцидент']);
  assert.equal(block.element.querySelector('.insight-kinds').attributes['aria-label'], 'Типы событий');
  assert.equal(chip('Авария').attributes['aria-pressed'], 'false', 'без выбора видно всё');
  assert.equal(readableText(chip('Раскатка').querySelector('.insight-kind__count')), '1');
  assert.ok(kinds().some((kind) => /Снижение VOC/.test(kind)));
  assert.ok(kinds().includes('Раскатка') && kinds().includes('Авария'));
  assert.ok(kinds().some((kind) => /^Инцидент\s4\sдн/.test(kind)), kinds().join(' / '));
  const dates = block.element.querySelectorAll('.insight-row').map((row) => row.attributes['data-focus-date']);
  assert.deepEqual(dates, [...dates].sort().reverse(), 'лента — от свежей даты');
  assert.doesNotMatch(text(), /Влияние/);
  assert.equal(block.element.querySelectorAll('.insight-row__delta').length, 0);
});

test('J-50 chips narrow the feed to chosen kinds, survive a rerender, and combine with days and search', () => {
  const { block, context, chip, choose, kinds } = setup();
  choose('Авария');
  assert.deepEqual(kinds(), ['Авария']);
  choose('Раскатка');
  assert.deepEqual(kinds().sort(), ['Авария', 'Раскатка']);
  renderInsights(block, context);
  assert.equal(chip('Раскатка').attributes['aria-pressed'], 'true', 'выбор живёт при перерисовке');
  const input = block.element.querySelector('.insight-search');
  input.value = 'нет совпадений';
  input.dispatch('input');
  assert.match(readableText(block.element), /Ничего\sне\sнайдено/);
  input.value = '';
  input.dispatch('input');
  choose('Авария');
  choose('Раскатка');
  assert.ok(kinds().length > 2, 'снятие всех чипов возвращает всю ленту');

  const day = setup(['2026-05-07']);
  assert.ok(day.kinds().includes('Авария'));
  assert.ok(day.kinds().some((kind) => /^Инцидент/.test(kind)), 'выбранный четверг внутри серии');
  assert.equal(day.chip('Раскатка').disabled, true, 'тип без событий в выбранные дни выбрать нельзя');
});

test('J-50 a chosen kind without events in the selected days explains itself and offers to show everything', () => {
  const { block, context, choose, kinds } = setup();
  choose('Раскатка');
  renderInsights(block, { ...context, state: { ...context.state, days: ['2026-05-07'] } });
  assert.match(readableText(block.element), /Нет\sсобытий\sвыбранных\sтипов/);
  block.element.querySelector('.insight-search__reset').dispatch('click');
  assert.ok(kinds().includes('Авария'));
});

test('J-20 old event records omit absent version, OS and product cleanly', () => {
  const text = eventText({ kind: 'rollout', date: '2026-05-08', users: 110, channel: 'АБМ' }, {});
  assert.match(text.detail, /110 пинов/);
  assert.doesNotMatch(text.detail, /undefined|null|версия|ОС/);
});

test('J-20 sparse old history cannot qualify as a valid ten-day window', () => {
  const { context } = setup();
  const sparse = ['2025-01-01', '2025-02-01', '2026-05-08'].map((appeal_date) => rating({ appeal_date }));
  const candidate = { ...context, rows: sparse, select: createSelector({ rows: sparse, state: context.state, period: context.period, dimensions: DIMENSIONS, reference }) };
  assert.equal(noAnomaliesText(candidate)[0], 'Мало истории');
});

test('J-20 a period before the first rating keeps the kind chips available without an inverted history range', () => {
  const { block, context } = setup();
  const period = { from: '2026-01-01', to: '2026-01-31' };
  const select = createSelector({ rows, state: context.state, period, dimensions: DIMENSIONS, reference });
  assert.doesNotThrow(() => renderInsights(block, { ...context, period, select, slice: [] }));
  assert.equal(block.element.querySelectorAll('.insight-kind').length, 4);
  assert.match(readableText(block.element), /Нет\sоценок\sв\sпериоде/);
});

test('J-50 chips name their count for screen readers and the feed size is announced by one live region', () => {
  const { block, chip, choose } = setup();
  assert.equal(chip('Авария').attributes['aria-label'], 'Авария, 1 событие');
  const live = () => block.element.querySelectorAll('.visually-hidden').find((node) => node.attributes.role === 'status');
  const status = live();
  assert.match(status.textContent, /^В ленте \d+ событи/);
  choose('Авария');
  assert.equal(live(), status, 'тот же узел — смена текста слышна');
  assert.equal(status.textContent, 'В ленте 1 событие');
});
