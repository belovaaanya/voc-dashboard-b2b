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
  assert.equal(cards[0].quoteSegment, 'ММБ', 'сегмент цитируемой оценки (R-49)');
  assert.equal(cards[0].count, 2);
  assert.equal(cards[0].previousCount, 1, 'J-51: частотность прошлого периода рядом с текущей');
  assert.equal(buildProblemCards([], current, period, text, 'frequent')[0].previousCount, null, 'без прошлого периода — не «было 0»');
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

const reference = { operations: { АБМ: { Оплата: { kp: 'КП Платежи' }, Подписание: { kp: 'КП Платежи' }, Вход: { kp: 'КП Доступ' } } } };
const detail = (id, fields) => [id, fields];
const detailText = (...pairs) => ({ items: Object.fromEntries(pairs) });

test('VB-5 detail rows SHOULD keep a rating with a comment or an expertise and join every D-17 field', () => {
  const rows = [
    rating({ voc_ccode: 'A', operations: ['Оплата', 'Подписание'], domain: 'Платежи' }),
    rating({ voc_ccode: 'B', channel: 'НИБ', segment: 'СБ', domain: null }),
    rating({ voc_ccode: 'C' }),
    rating({ voc_ccode: 'D' }),
  ];
  const text = detailText(
    detail('A', {
      client_comment: 'Платёж не подписывается.', oslk_expertise_name: null,
      category_group: 'Технические проблемы', category: 'Ошибка при выполнении операции', device_os: 'and', app_version: '5.12.0',
    }),
    detail('B', { client_comment: '  ', oslk_expertise_name: 'Экспертиза: вход' }),
    detail('C', { client_comment: null, oslk_expertise_name: ' ' }),
  );

  const joined = buildVerbatimRows(rows, text, reference);

  assert.deepEqual(joined.map(({ vocCcode }) => vocCcode), ['A', 'B'], 'C — только пробелы, D — нет записи');
  assert.deepEqual(joined[0], {
    vocCcode: 'A',
    channel: 'АБМ',
    date: '2026-05-01',
    segment: 'ММБ',
    triggers: ['Оплата', 'Подписание'],
    cps: ['КП Платежи'],
    products: [],
    domain: 'Платежи',
    problemTypes: [],
    problemType: null,
    problems: [],
    problem: null,
    role: null,
    categoryGroup: 'Технические проблемы',
    category: 'Ошибка при выполнении операции',
    os: 'Android',
    appVersion: '5.12.0',
    rating: 5,
    comment: 'Платёж не подписывается.',
    expertise: null,
  });
  assert.equal(joined[1].comment, null);
  assert.equal(joined[1].expertise, 'Экспертиза: вход');
  assert.deepEqual(joined[1].cps, [], 'у НИБ в справочнике нет триггера — КП пуст, а не чужой');
  assert.equal(joined[1].os, null);
});

test('J-21 детализация сохраняет все метки и продукты, убирая только дубли в пределах оценки', async () => {
  const { filterVerbatimRows, verbatimFilterOptions } = await import('../site/js/verbatim.js');
  const reference = { operations: {
    АБМ: { Вход: { kp: 'Д1', product: 'П1' }, Подпись: { kp: 'Д1', product: 'П1' }, Оплата: { kp: 'Д2', product: 'П2' } },
    НИБ: { Вход: { kp: 'Д3', product: 'П3' } },
  } };
  const annotations = [
    { domain: 'ФО1', problem_type: 'Тип1', problem: 'Проблема1' },
    { domain: 'ФО2', problem_type: 'Тип2', problem: 'Проблема2' },
    { domain: 'ФО1', problem_type: 'Тип2', problem: 'Проблема3' },
  ];
  const rows = buildVerbatimRows([
    rating({ voc_ccode: 'A', operations: ['Вход', 'Подпись', 'Оплата'], ...annotations[0], annotations }),
    rating({ voc_ccode: 'B', channel: 'НИБ', operations: ['Вход'], domain: null }),
  ], detailText(detail('A', { client_comment: 'Синтетический комментарий.' }), detail('B', { client_comment: 'Другой текст.' })), reference);
  assert.deepEqual(rows[0].cps, ['Д1', 'Д2']);
  assert.deepEqual(rows[0].products, ['П1', 'П2']);
  assert.deepEqual(rows[1].products, ['П3'], 'справочник всегда использует канал факта');
  assert.deepEqual(rows[0].domains, ['ФО1', 'ФО2']);
  assert.deepEqual(rows[0].problemTypes, ['Тип1', 'Тип2']);
  assert.deepEqual(rows[0].problems, ['Проблема1', 'Проблема2', 'Проблема3']);
  assert.equal(rows[0].problemType, 'Тип1 · Тип2');
  assert.equal(rows[0].problem, 'Проблема1 · Проблема2 · Проблема3');
  assert.deepEqual(verbatimFilterOptions(rows, 'products'), ['П1', 'П2', 'П3']);
  assert.deepEqual(verbatimFilterOptions(rows, 'problemType'), ['Тип1', 'Тип2']);
  assert.deepEqual(verbatimFilterOptions(rows, 'problem'), ['Проблема1', 'Проблема2', 'Проблема3']);
  assert.deepEqual(filterVerbatimRows(rows, { products: ['П2'], problemType: ['Тип2'], problem: ['Проблема3'], domain: ['ФО2'] }), [rows[0]]);
  assert.deepEqual(filterVerbatimRows(rows, { products: ['П3'], problemType: ['Тип2'] }), []);
  assert.deepEqual(searchVerbatimRows(rows, 'проблема3'), [rows[0]]);
});

test('J-21 нормализация экспертизы восстанавливает literal escapes и отдельные пункты 1–4', async () => {
  const { normalizeExpertise } = await import('../site/js/verbatim.js');
  assert.equal(typeof normalizeExpertise, 'function');
  assert.equal(normalizeExpertise(String.raw`Обзор\n1. Первый\r\n2. Второй\r3. Третий 4. Четвёртый`), 'Обзор\n1. Первый\n2. Второй\n3. Третий\n4. Четвёртый');
  assert.equal(normalizeExpertise('1. Первый\n2. Второй\r\n3. Третий\r4. Четвёртый'), '1. Первый\n2. Второй\n3. Третий\n4. Четвёртый');
  assert.equal(normalizeExpertise('Обзор 1. Первый 2. Второй 3. Третий 4. Четвёртый'), 'Обзор\n1. Первый\n2. Второй\n3. Третий\n4. Четвёртый');
  assert.equal(normalizeExpertise('Версия 11.2 и значение 3.14'), 'Версия 11.2 и значение 3.14');
  assert.equal(normalizeExpertise(null), null);
  const comment = String.raw`Комментарий\n1. Первый 2. Второй`;
  const [row] = buildVerbatimRows([rating({ voc_ccode: 'A' })], detailText(detail('A', { client_comment: comment, oslk_expertise_name: comment })));
  assert.equal(row.comment, comment);
  assert.equal(row.expertise, 'Комментарий\n1. Первый\n2. Второй');
});

test('VB-4 value filters SHOULD combine values of a column by OR, columns by AND, and match any of several triggers', async () => {
  const { filterVerbatimRows, verbatimFilterOptions } = await import('../site/js/verbatim.js');
  const rows = buildVerbatimRows(
    [
      rating({ voc_ccode: 'A', segment: 'ММБ', operations: ['Оплата', 'Вход'] }),
      rating({ voc_ccode: 'B', segment: 'СБ', operations: ['Вход'] }),
      rating({ voc_ccode: 'C', segment: 'СБ', operations: ['Оплата'], mark: 1 }),
    ],
    detailText(
      detail('A', { client_comment: 'Текст.', device_os: 'and' }),
      detail('B', { client_comment: 'Текст.', device_os: 'ios' }),
      detail('C', { oslk_expertise_name: 'Экспертиза.', device_os: 'and' }),
    ),
    reference,
  );
  const ids = (found) => found.map(({ vocCcode }) => vocCcode);

  assert.deepEqual(verbatimFilterOptions(rows, 'os'), ['Android', 'iOS']);
  assert.deepEqual(verbatimFilterOptions(rows, 'cps'), ['КП Доступ', 'КП Платежи']);
  assert.deepEqual(ids(filterVerbatimRows(rows, { os: ['Android'] })), ['A', 'C']);
  assert.deepEqual(ids(filterVerbatimRows(rows, { segment: ['СБ'] })), ['B', 'C']);
  assert.deepEqual(ids(filterVerbatimRows(rows, { segment: ['СБ'], os: ['Android'] })), ['C']);
  assert.deepEqual(ids(filterVerbatimRows(rows, { triggers: ['Вход'] })), ['A', 'B'], 'строка с двумя триггерами подходит под любой');
  assert.deepEqual(ids(filterVerbatimRows(rows, { rating: ['1'] })), ['C']);
  assert.deepEqual(ids(filterVerbatimRows(rows, { os: [] })), ['A', 'B', 'C'], 'пустой выбор не фильтрует');
  assert.deepEqual(ids(filterVerbatimRows(rows, { segment: ['ММБ', 'СБ'], rating: ['1', '5'] })), ['A', 'B', 'C'], 'внутри колонки — «или»');
});

test('VB-4 search SHOULD inspect every visible table field case-insensitively', () => {
  const rows = buildVerbatimRows(
    [
      rating({ voc_ccode: 'A', operations: ['Отправка платежа'] }),
      rating({ voc_ccode: 'B', segment: 'СБ', operations: ['Вход'] }),
    ],
    detailText(
      detail('A', { client_comment: 'Платёж завис.', category: 'Долгое выполнение' }),
      detail('B', { oslk_expertise_name: 'Экспертиза: отказ во входе' }),
    ),
  );

  assert.deepEqual(searchVerbatimRows(rows, 'платЁж').map(({ vocCcode }) => vocCcode), ['A']);
  assert.deepEqual(searchVerbatimRows(rows, 'долгое').map(({ vocCcode }) => vocCcode), ['A']);
  assert.deepEqual(searchVerbatimRows(rows, 'отказ').map(({ vocCcode }) => vocCcode), ['B'], 'экспертиза тоже ищется');
  assert.deepEqual(searchVerbatimRows(rows, '').map(({ vocCcode }) => vocCcode), ['A', 'B']);

  const label = (dimension, code) => ({ 'segment:СБ': 'Средний бизнес' })[`${dimension}:${code}`] ?? code;
  assert.deepEqual(searchVerbatimRows(rows, 'средний', label).map(({ vocCcode }) => vocCcode), ['B']);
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
  assert.equal(buildProblemCards([], rows, period, text, 'frequent', { limit: 7 }).length, 7, 'positive control: проблем больше пяти');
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
