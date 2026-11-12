/** R-41: выбранная дата `focus` сужает «Календарь событий», «Топ проблем» и таблицу детализации до своего дня. */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderInsights } = await import('../site/js/blocks/insights.js');
const { renderVerbatimCards } = await import('../site/js/blocks/verbatim-cards.js');
const { renderVerbatimTable } = await import('../site/js/blocks/verbatim-table.js');
const { DIMENSIONS } = await import('../site/js/core/dimensions.js');
const { createLabels } = await import('../site/js/core/labels.js');
const { customPeriod } = await import('../site/js/core/period.js');
const { createSelector } = await import('../site/js/state/selection.js');

const HISTORY = ['2026-04-20', '2026-04-21', '2026-04-22', '2026-04-23', '2026-04-24', '2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30'];
const PERIOD = customPeriod('2026-05-01', '2026-05-05');
const DROP_DAYS = ['2026-05-01', '2026-05-05'];

const ROWS = [
  ...HISTORY.flatMap((date, index) => [
    rating({ appeal_date: date, mark: index % 2 ? 4 : 5, voc_ccode: `H-${date}-1`, problem: 'Вход' }),
    rating({ appeal_date: date, mark: 5, voc_ccode: `H-${date}-2` }),
    /* D-62: снижению нужны оценки окна; те же средние дня, в период эти оценки не входят */
    ...Array.from({ length: 25 }, (_, copy) => [
      rating({ appeal_date: date, mark: index % 2 ? 4 : 5, voc_ccode: `H-${date}-a${copy}` }),
      rating({ appeal_date: date, mark: 5, voc_ccode: `H-${date}-b${copy}` }),
    ]).flat(),
  ]),
  ...DROP_DAYS.flatMap((date) => [
    rating({ appeal_date: date, mark: 1, voc_ccode: `D-${date}-1`, problem: date === DROP_DAYS[0] ? 'Платёж висит' : 'Выписка пустая' }),
    rating({ appeal_date: date, mark: 1, voc_ccode: `D-${date}-2`, problem: date === DROP_DAYS[0] ? 'Платёж висит' : 'Выписка пустая' }),
  ]),
  rating({ appeal_date: '2026-05-04', mark: 5, voc_ccode: 'D-calm', problem: 'Вход' }),
];
const VERBATIM = { items: Object.fromEntries(ROWS.map(({ voc_ccode: id }) => [id, { client_comment: `Комментарий ${id}` }])) };

function contextFor(focus) {
  const state = { channel: 'АБМ', filters: {}, focus };
  const select = createSelector({ rows: ROWS, state, period: PERIOD, dimensions: DIMENSIONS, reference: null });
  const current = select();
  const calls = [];
  return {
    rows: ROWS,
    slice: current.rows,
    previousSlice: current.previous,
    state,
    period: PERIOD,
    previousPeriod: current.previousPeriod,
    reference: null,
    label: createLabels(null),
    select,
    setState: (next) => calls.push(next),
    calls,
    verbatim: { status: 'ready', data: VERBATIM, error: null },
    requestVerbatim() {},
    minimumEventRatings: 0,
  };
}

function rendered(render, focus) {
  const block = createBlock({ id: 'test', title: 'Тест' });
  const context = contextFor(focus);
  render(block, context);
  const chip = block.element.querySelector('.focus-chip');
  return { block, context, chip, text: readableText(block.element) };
}

const eventDates = (block) => block.element.querySelectorAll('.insight-row').map((row) => row.attributes['data-focus-date']);

test('R-41 «Календарь событий» SHOULD show only the events of the selected day, with the date and a reset in the head', () => {
  const all = eventDates(rendered(renderInsights, null).block);
  assert.ok(DROP_DAYS.every((date) => all.includes(date)), 'positive control: без даты видны события обоих дней');

  const { block, context, chip } = rendered(renderInsights, DROP_DAYS[1]);
  const day = eventDates(block);
  assert.ok(day.length > 0);
  assert.deepEqual([...new Set(day)], [DROP_DAYS[1]]);
  assert.ok(block.element.querySelectorAll('.insight-row').every((row) => row.attributes['aria-pressed'] === 'false'), 'J-60: дни выбранной даты не обводятся');
  assert.match(chip.textContent, /05\.05\.26/);
  chip.dispatch('click');
  assert.equal(context.calls.at(-1).focus, null, 'кнопка в шапке сбрасывает дату');
});

test('R-41 a selected day without events SHOULD say so and offer a reset', () => {
  const { text, block, context } = rendered(renderInsights, '2026-05-03');
  assert.match(text, /Нет\sсобытий\sза\s03\.05\.26/);
  assert.match(text, /нет оценок/);
  assert.equal(block.element.querySelectorAll('.insight-row').length, 0);
  block.element.querySelector('.insight-search__reset').dispatch('click');
  assert.equal(context.calls.at(-1).focus, null);
  assert.doesNotMatch(rendered(renderInsights, '2026-04-28').text, /вне его/, 'день графика вне global period включён в контекст событий');
});

const quotes = (block) => block.element.querySelectorAll('.verbatim-feed__quote').map((node) => node.textContent.replace(/[«»]/g, ''));

test('J-49 «Топ проблем» ignores the day selected on the chart: complaints stay for the period, no date chip', () => {
  const period = rendered(renderVerbatimCards, null);
  const day = rendered(renderVerbatimCards, DROP_DAYS[1]);
  assert.ok(quotes(period.block).some((text) => text.startsWith('Комментарий D-')), 'positive control: лента выбранной проблемы не пуста');
  const keys = (block) => block.element.querySelectorAll('.problem-table__name').map((button) => button.dataset.problemKey);
  assert.ok(keys(period.block).length > 0, 'positive control: таблица проблем не пуста');
  assert.deepEqual(keys(day.block), keys(period.block), 'список проблем тот же');
  assert.deepEqual(quotes(day.block), quotes(period.block));
  assert.equal(day.chip, null);
  assert.equal(day.text, period.text, 'числа жалоб и частотность — за период');
  assert.doesNotMatch(day.text, /за 05\.05\.26/, 'шапка блока не называет день графика');
});
const tableDates = (block) => [...block.element.querySelector('.verbatim-table').children[1].children].map((row) => readableText(row.children[0]));
test('J-49 «Прямая речь: детализация» ignores the day selected on the chart', () => {
  const period = tableDates(rendered(renderVerbatimTable, null).block);
  assert.ok(period.length > 2, 'positive control: строк больше одного дня');
  const { block, chip } = rendered(renderVerbatimTable, DROP_DAYS[0]);
  assert.deepEqual(tableDates(block), period);
  assert.equal(chip, null);
});
