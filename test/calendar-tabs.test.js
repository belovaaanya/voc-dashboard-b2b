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
const rows = ['2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30', '2026-05-01', '2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-05-08']
  .map((appeal_date, i) => rating({ appeal_date, mark: i < 6 ? 5 : 4, operations: ['A'] }));
function setup(days = []) {
  const period = { from: '2026-05-01', to: '2026-05-08' };
  const state = { channel: 'АБМ', filters: {}, days, focus: null };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  const context = { rows, state, period, reference, select, slice: select().rows, label: (dimension, key) => key, minimumEventRatings: 0, setState() {} };
  const block = createBlock({ id: 'insights', title: 'Тест' });
  renderInsights(block, context);
  const choose = (label) => block.element.querySelectorAll('[role="tab"]').find((tab) => tab.textContent === label).dispatch('click');
  return { block, context, choose, text: () => readableText(block.element) };
}

test('J-20 calendar separates anomalies, external events and incidents; no delta or influence control', () => {
  const { block, choose, text } = setup();
  assert.deepEqual(block.element.querySelectorAll('[role="tab"]').map((tab) => tab.textContent), ['Аномалии', 'События', 'Инциденты']);
  assert.match(text(), /Снижение VOC/);
  assert.doesNotMatch(text(), /Раскатка|Авария|Влияние/);
  assert.equal(block.element.querySelectorAll('.insight-row__delta').length, 0);
  choose('События');
  const events = block.element.querySelectorAll('.insight-row');
  assert.equal(events.length, 2);
  assert.match(events[0].attributes['aria-label'], /08.05.26.*110.*пин.*12.4.*Android/);
  assert.match(events[1].attributes['aria-label'], /07.05.26.*12.*Платежи.*Сбой отправки/);
  choose('Инциденты');
  assert.equal(block.element.querySelectorAll('.insight-row').length, 1);
  assert.match(text(), /Инцидент 4 дн/);
  assert.doesNotMatch(text(), /Раскатка|Авария/);
});

test('J-20 tab selection persists after rerender; selected dates and search apply within the tab', () => {
  const { block, context, choose } = setup(['2026-05-07']);
  choose('События');
  assert.equal(block.element.querySelectorAll('.insight-row').length, 1);
  renderInsights(block, context);
  assert.equal(block.element.querySelectorAll('[role="tab"]').find((tab) => tab.attributes['aria-selected'] === 'true').textContent, 'События');
  const input = block.element.querySelector('.insight-search');
  input.value = 'нет совпадений';
  input.dispatch('input');
  assert.match(readableText(block.element), /Ничего не найдено/);
  input.value = '';
  input.dispatch('input');
  choose('Инциденты');
  assert.equal(block.element.querySelectorAll('.insight-row').length, 1, 'выбранный четверг внутри серии');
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

test('J-20 a period before the first rating keeps all tabs available without an inverted history range', () => {
  const { block, context } = setup();
  const period = { from: '2026-01-01', to: '2026-01-31' };
  const select = createSelector({ rows, state: context.state, period, dimensions: DIMENSIONS, reference });
  assert.doesNotThrow(() => renderInsights(block, { ...context, period, select, slice: [] }));
  assert.equal(block.element.querySelectorAll('[role="tab"]').length, 3);
  assert.match(readableText(block.element), /Нет оценок в периоде/);
});
