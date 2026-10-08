import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildProblemCards,
  buildVerbatimRows,
  searchVerbatimRows,
} from '../site/js/verbatim.js';
import { rating } from './helpers/ratings.js';

const period = { from: '2026-05-01', to: '2026-05-02' };
const row = (id, date, problem, mark = 5, domain = 'Платежи') => rating({
  voc_ccode: id,
  appeal_date: date,
  problem,
  mark,
  domain,
});
const verbatim = (...pairs) => ({
  not_for_display: ['oslk_expertise_name'],
  items: Object.fromEntries(pairs.map(([id, comment]) => [id, {
    client_comment: comment,
    oslk_expertise_name: `Внутренняя экспертиза ${id}`,
  }])),
});

test('VB-2 frequent cards SHOULD rank problems by current share and keep a verbatim quote', () => {
  const previous = [row('P1', '2026-04-01', 'Платёж завис', 2), row('P2', '2026-04-02', 'Не приходит код', 3)];
  const current = [
    row('C1', '2026-05-01', 'Платёж завис', 1),
    row('C2', '2026-05-02', 'Платёж завис', 2),
    row('C3', '2026-05-02', 'Не приходит код', 4, 'Доступ'),
  ];
  const text = verbatim(
    ['C1', 'Платёж завис без объяснения причины.'],
    ['C2', 'Платёж всё ещё обрабатывается.'],
    ['C3', 'Код не приходит уже десять минут.'],
  );

  const cards = buildProblemCards(previous, current, period, text, 'frequent');

  assert.deepEqual(cards.map(({ key }) => key), ['Платёж завис', 'Не приходит код']);
  assert.ok(Math.abs(cards[0].currentShare - 200 / 3) < Number.EPSILON * 100);
  assert.equal(cards[0].quote, 'Платёж завис без объяснения причины.');
  assert.equal(cards[0].category, 'Платежи');
  assert.equal(cards[0].count, 2);
  assert.equal(cards[0].trendScale, 'week');
  assert.deepEqual(cards[0].trend.map(({ count }) => count), [2]);
  assert.equal('impact' in cards[0], false, 'влияние на VOC не считается (R-20)');
});

test('VB-3 emerging cards SHOULD rank by latest mention, then by current share (D-44)', () => {
  const previous = [
    row('P1', '2026-04-01', 'Старая проблема'),
    row('P2', '2026-04-01', 'Старая проблема'),
    row('P3', '2026-04-01', 'Снижение'),
    row('P4', '2026-04-01', 'Снижение'),
  ];
  const current = [
    row('C1', '2026-05-02', 'Новая тема'),
    row('C2', '2026-05-01', 'Старая проблема'),
    row('C3', '2026-05-01', 'Старая проблема'),
    row('C4', '2026-05-01', 'Снижение'),
  ];
  const text = verbatim(
    ['C1', 'Новая тема появилась в этом месяце.'],
    ['C2', 'Старая проблема снова мешает работе.'],
    ['C3', 'Старая проблема всё ещё заметна.'],
    ['C4', 'Эта проблема встречается реже.'],
  );

  const cards = buildProblemCards(previous, current, period, text, 'emerging');

  assert.deepEqual(cards.map(({ key }) => key), ['Новая тема', 'Старая проблема', 'Снижение']);
  assert.equal(cards[0].lastSeen, '2026-05-02');
  assert.equal(cards[0].previousShare, 0);
  assert.equal(cards[0].shareDelta, 25);
});

test('VB-5 verbatim rows SHOULD join by voc_ccode without exposing not-for-display fields', () => {
  const rows = [
    rating({ voc_ccode: 'A', operations: ['Оплата', 'Подписание'], problem: 'Ошибка' }),
    rating({ voc_ccode: 'B', channel: 'НИБ', segment: 'СБ', problem: null }),
    rating({ voc_ccode: 'C', problem: 'Нет текста' }),
  ];
  const text = verbatim(['A', 'Платёж не подписывается.'], ['B', 'Не могу войти.']);

  const joined = buildVerbatimRows(rows, text);

  assert.equal(joined.length, 2);
  assert.deepEqual(joined[0], {
    vocCcode: 'A',
    date: '2026-05-01',
    channel: 'АБМ',
    segment: 'ММБ',
    trigger: 'Оплата · Подписание',
    category: 'Ошибка',
    rating: 5,
    comment: 'Платёж не подписывается.',
  });
  assert.equal(JSON.stringify(joined).includes('Внутренняя экспертиза'), false);
  assert.equal(Object.hasOwn(joined[0], 'oslk_expertise_name'), false);
});

test('VB-4 search SHOULD inspect every visible table field case-insensitively', () => {
  const rows = buildVerbatimRows(
    [
      rating({ voc_ccode: 'A', operations: ['Отправка платежа'], problem: 'Ошибка' }),
      rating({ voc_ccode: 'B', channel: 'НИБ', segment: 'СБ', operations: ['Вход'], problem: 'Доступ' }),
    ],
    verbatim(['A', 'Платёж завис.'], ['B', 'Не могу войти.']),
  );

  assert.deepEqual(searchVerbatimRows(rows, 'платЁж').map(({ vocCcode }) => vocCcode), ['A']);
  assert.deepEqual(searchVerbatimRows(rows, 'ниб').map(({ vocCcode }) => vocCcode), ['B']);
  assert.deepEqual(searchVerbatimRows(rows, '').map(({ vocCcode }) => vocCcode), ['A', 'B']);

  const label = (dimension, code) => ({ 'segment:СБ': 'Средний бизнес', 'channel:НИБ': 'Интернет-банк' })[`${dimension}:${code}`] ?? code;
  assert.deepEqual(searchVerbatimRows(rows, 'средний', label).map(({ vocCcode }) => vocCcode), ['B']);
  assert.deepEqual(searchVerbatimRows(rows, 'интернет', label).map(({ vocCcode }) => vocCcode), ['B']);
  assert.deepEqual(searchVerbatimRows(rows, 'средний').map(({ vocCcode }) => vocCcode), [], 'без справочника подписей ищется только код');
});

test('VB-1 malformed verbatim payload SHOULD fail loudly instead of looking empty', () => {
  assert.throws(() => buildVerbatimRows([], []), /verbatim/);
  assert.throws(() => buildProblemCards([], [], period, { items: [] }, 'frequent'), /verbatim/);
});

test('R-21 problem trend SHOULD count complaints by month and switch to quarters on long periods', async () => {
  const { problemTrendScale } = await import('../site/js/verbatim.js');
  assert.equal(problemTrendScale({ from: '2026-05-01', to: '2026-05-31' }), 'week', 'один месяц — одна точка, поэтому недели');
  assert.equal(problemTrendScale({ from: '2026-04-01', to: '2026-05-31' }), 'month');
  assert.equal(problemTrendScale({ from: '2025-06-01', to: '2026-05-31' }), 'month');
  assert.equal(problemTrendScale({ from: '2021-06-01', to: '2026-05-31' }), 'quarter');
  assert.equal(problemTrendScale({ from: '2026-04-15', to: '2026-05-14' }), 'week', 'две половинки месяцев — не два месяца');
  assert.equal(problemTrendScale({ from: '2026-04-30', to: '2026-05-01' }), 'week');
  const rows = [
    row('A', '2026-04-03', 'Платёж завис', 1),
    row('B', '2026-05-02', 'Платёж завис', 2),
    row('C', '2026-05-04', 'Платёж завис', 2),
  ];
  const [card] = buildProblemCards([], rows, { from: '2026-04-01', to: '2026-05-31' }, verbatim(['A', 'Текст.'], ['B', 'Текст.'], ['C', 'Текст.']), 'frequent');
  assert.deepEqual(card.trend.map(({ from, count }) => [from, count]), [['2026-04-01', 1], ['2026-05-01', 2]]);
});

test('R-22 problem cards SHOULD show only the top five problems', () => {
  const problems = ['П1', 'П2', 'П3', 'П4', 'П5', 'П6', 'П7'];
  const rows = problems.map((problem, index) => row(`R${index}`, '2026-05-01', problem, 2));
  const text = verbatim(...problems.map((_, index) => [`R${index}`, 'Текст.']));
  assert.equal(buildProblemCards([], rows, period, text, 'frequent').length, 5);
  assert.equal(buildProblemCards([], rows, period, text, 'emerging').length, 5);
  assert.equal(buildProblemCards([], rows, period, text, 'frequent', 7).length, 7, 'positive control: проблем больше пяти');
});

test('R-21 partial edge buckets SHOULD be marked, and no previous period SHOULD leave the share change unknown', async () => {
  const { shareTrend } = await import('../site/js/blocks/verbatim-cards.js');
  const rows = [row('A', '2026-05-01', 'Платёж завис', 1), row('B', '2026-05-05', 'Платёж завис', 2)];
  const [card] = buildProblemCards([], rows, { from: '2026-05-01', to: '2026-05-31' }, verbatim(['A', 'Текст.'], ['B', 'Текст.']), 'frequent');
  assert.deepEqual(card.trend.map(({ from, partial }) => [from, partial]), [
    ['2026-05-01', true], ['2026-05-04', false], ['2026-05-11', false], ['2026-05-18', false], ['2026-05-25', false],
  ]);
  assert.equal(card.shareDelta, null, 'без прошлого периода доля не «выросла с нуля»');
  assert.equal(shareTrend(card.shareDelta).tone, 'neutral');
});
