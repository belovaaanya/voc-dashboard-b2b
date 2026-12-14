import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildProblemCards,
  buildVerbatimRows,
  searchVerbatimRows,
} from '../site/js/core/verbatim.js';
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
  assert.deepEqual(cards[0].feed.map(({ comment }) => comment), ['Платёж всё ещё обрабатывается.', 'Платёж завис без объяснения причины.'], 'J-113: свежие сверху');
  assert.equal(cards[0].feed[1].segment, 'ММБ', 'сегмент оценки комментария (R-49)');
  assert.equal(cards[0].count, 2);
  assert.equal(cards[0].previousCount, 1, 'J-51: частотность прошлого периода рядом с текущей');
  assert.equal(buildProblemCards([], current, period, text, 'frequent')[0].previousCount, null, 'без прошлого периода — не «было 0»');
  assert.equal('trend' in cards[0], false, 'J-64: ряда для мини-графика нет');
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
    ...['P1', 'P2', 'P3', 'P4'].map((id) => [id, 'Отзыв прошлого периода.']),
  );

  const cards = buildProblemCards(previous, current, period, text, 'emerging');

  assert.deepEqual(cards.map(({ key }) => key), ['Новая тема', 'Старая проблема', 'Снижение']);
  assert.equal(cards[0].lastSeen, '2026-05-02');
  /* J-132: значения не было в прошлом периоде — сравнения нет, а не «рост с нуля»; число прошлого периода — 0 */
  assert.equal(cards[0].previousCount, 0);
  assert.equal(cards[0].previousShare, null);
  assert.equal(cards[0].shareDelta, null);
  assert.equal(cards[1].shareDelta, 50 - 50, 'значение из прошлого периода сравнивается как раньше');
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
    problemPairs: [],
    role: null,
    categoryGroup: 'Технические проблемы',
    category: 'Ошибка при выполнении операции',
    os: 'Android',
    appVersion: '5.12.0',
    rating: 5,
    comment: 'Платёж не подписывается.',
    expertise: null,
    emotion: null,
    intensity: null,
    signals: [],
    emotionQuote: null,
    uPin: null,
    xPin: null,
  });
  assert.equal(joined[1].comment, null);
  assert.equal(joined[1].expertise, 'Экспертиза: вход');
  assert.deepEqual(joined[1].cps, [], 'у НИБ в справочнике нет триггера — КП пуст, а не чужой');
  assert.equal(joined[1].os, null);
});

test('J-21 детализация сохраняет все метки и продукты, убирая только дубли в пределах оценки', async () => {
  const { filterVerbatimRows, filterPair, verbatimFilterOptions } = await import('../site/js/core/verbatim.js');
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
  assert.deepEqual(verbatimFilterOptions(rows, 'problem'), [filterPair('ФО1', 'Проблема1'), filterPair('ФО1', 'Проблема3'), filterPair('ФО2', 'Проблема2')], 'проблема — парой с ФО');
  assert.deepEqual(filterVerbatimRows(rows, { products: ['П2'], problemType: ['Тип2'], problem: [filterPair('ФО1', 'Проблема3')], domain: ['ФО2'] }), [rows[0]]);
  assert.deepEqual(filterVerbatimRows(rows, { products: ['П3'], problemType: ['Тип2'] }), []);
  assert.deepEqual(searchVerbatimRows(rows, 'проблема3'), [rows[0]]);
});

test('групповые фильтры детализации — по паре «группа + значение»: повтор значения в двух группах не смешивает строки', async () => {
  const { filterVerbatimRows, filterPair, filterPairParts, verbatimFilterOptions } = await import('../site/js/core/verbatim.js');
  const { sortVerbatimRows } = await import('../site/js/blocks/verbatim-table.js');
  const pair = (domain, problem) => ({ domain, problem_type: 'Тип', problem });
  const rows = buildVerbatimRows([
    rating({ voc_ccode: 'A', mark: 1, ...pair('Платежи', 'Долго'), annotations: [pair('Платежи', 'Долго')] }),
    rating({ voc_ccode: 'B', mark: 2, ...pair('Карты', 'Долго'), annotations: [pair('Карты', 'Долго')] }),
    rating({ voc_ccode: 'C', mark: 1, ...pair('Карты', 'Ошибка'), annotations: [pair('Карты', 'Ошибка'), pair('Платежи', 'Долго')] }),
    rating({ voc_ccode: 'D', mark: 3, domain: null, problem: null }),
  ], detailText(
    detail('A', { client_comment: 'Синтетика А.', category: 'Прочее', category_group: 'Сервис' }),
    detail('B', { client_comment: 'Синтетика Б.', category: 'Прочее', category_group: 'Техника' }),
    detail('C', { client_comment: 'Синтетика В.', category: 'Зависает', category_group: 'Техника' }),
    detail('D', { client_comment: 'Синтетика Г.', category: 'Прочее', category_group: 'Сервис' }),
  ), {});
  const ids = (list) => list.map(({ vocCcode }) => vocCcode).sort();
  assert.deepEqual(filterPairParts(filterPair('Карты', 'Долго')), ['Карты', 'Долго']);
  assert.deepEqual(filterPairParts(filterPair(null, 'Долго')), [null, 'Долго'], 'без группы');
  assert.deepEqual(verbatimFilterOptions(rows, 'problem'), [filterPair('Карты', 'Долго'), filterPair('Карты', 'Ошибка'), filterPair('Платежи', 'Долго')]);
  assert.deepEqual(ids(filterVerbatimRows(rows, { problem: [filterPair('Платежи', 'Долго')] })), ['A', 'C'], '«Долго» под Платежами — только её строки');
  assert.deepEqual(ids(filterVerbatimRows(rows, { problem: [filterPair('Карты', 'Долго')] })), ['B'], '«Долго» под Картами — только её строки');
  assert.deepEqual(ids(filterVerbatimRows(rows, { problem: [filterPair('Карты', 'Долго'), filterPair('Карты', 'Ошибка')] })), ['B', 'C'], 'группа «Карты» целиком');
  assert.deepEqual(ids(filterVerbatimRows(rows, { category: [filterPair('Сервис', 'Прочее')] })), ['A', 'D'], '«Прочее» в группе «Сервис»');
  assert.deepEqual(ids(filterVerbatimRows(rows, { category: [filterPair('Техника', 'Прочее')] })), ['B'], '«Прочее» в группе «Техника»');
  /* Сочетание трёх фильтров и сортировка: «и» между колонками, сортировка не меняет состав */
  const selected = { problem: [filterPair('Карты', 'Долго'), filterPair('Карты', 'Ошибка')], category: [filterPair('Техника', 'Прочее'), filterPair('Техника', 'Зависает')], rating: ['1'] };
  assert.deepEqual(ids(filterVerbatimRows(rows, selected)), ['C']);
  const twoFilters = filterVerbatimRows(rows, { problem: selected.problem, category: selected.category });
  assert.deepEqual(ids(twoFilters), ['B', 'C']);
  assert.deepEqual(sortVerbatimRows(twoFilters, { key: 'rating', direction: 'asc' }, [{ key: 'rating', text: (row) => String(row.rating) }]).map(({ vocCcode }) => vocCcode), ['C', 'B']);
});

test('J-21 нормализация экспертизы восстанавливает literal escapes и отдельные пункты 1–4', async () => {
  const { normalizeExpertise } = await import('../site/js/core/verbatim.js');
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
  const { filterVerbatimRows, verbatimFilterOptions } = await import('../site/js/core/verbatim.js');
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

test('R-22 problem cards SHOULD show only the top five problems', () => {
  const problems = ['П1', 'П2', 'П3', 'П4', 'П5', 'П6', 'П7'];
  const rows = problems.map((problem, index) => row(`R${index}`, '2026-05-01', problem, 2));
  const text = verbatim(...problems.map((_, index) => [`R${index}`, 'Текст.']));
  assert.equal(buildProblemCards([], rows, period, text, 'frequent').length, 5);
  assert.equal(buildProblemCards([], rows, period, text, 'emerging').length, 5);
  assert.equal(buildProblemCards([], rows, period, text, 'frequent', { limit: 7 }).length, 7, 'positive control: проблем больше пяти');
});

test('R-21 no previous period SHOULD leave the share change unknown', async () => {
  const { shareTrend } = await import('../site/js/blocks/verbatim-cards.js');
  const rows = [row('A', '2026-05-01', 'Платёж завис', 1), row('B', '2026-05-05', 'Платёж завис', 2)];
  const [card] = buildProblemCards([], rows, { from: '2026-05-01', to: '2026-05-31' }, verbatim(['A', 'Текст.'], ['B', 'Текст.']), 'frequent');
  assert.equal(card.shareDelta, null, 'без прошлого периода доля не «выросла с нуля»');
  assert.equal(shareTrend(card.shareDelta).tone, 'neutral');
});

test('J-113 лента проблемы — все её комментарии от свежих к старым с продуктом и триггером; жалобы по сегментам, без сегмента последним', () => {
  const rows = [
    row('F1', '2026-05-02', 'Тема', 3), row('F2', '2026-05-05', 'Тема', 1), row('F3', '2026-05-05', 'Тема', 2),
    { ...row('F4', '2026-05-03', 'Тема', 2), segment: '' }, row('F5', '2026-05-04', 'Тема', 2),
  ];
  const text = verbatim(['F1', 'Первый'], ['F2', 'Второй'], ['F3', 'Третий'], ['F4', 'Четвёртый']);
  const reference = { operations: { АБМ: { [rows[0].operations[0]]: { product: 'Платежи', kp: 'КП' } } } };
  const [card] = buildProblemCards([], rows, period, text, 'frequent', { reference });
  assert.deepEqual(card.feed.map(({ id }) => id), ['F2', 'F3', 'F4', 'F1'], 'без текста не входит; в день — сначала низкая оценка');
  assert.deepEqual(card.feed[0].products, ['Платежи']);
  assert.deepEqual(card.feed[0].triggers, rows[1].operations);
  assert.deepEqual(card.segments.at(-1), { code: null, count: 1 });
  assert.equal(card.segments.reduce((sum, { count }) => sum + count, 0), rows.length, 'жалобы по сегментам — все оценки проблемы');
});


test('J-133 доля топа — от кейсов с обратной связью и выявленной проблемой: без недозвонов, «без категории» и «Невозможно выделить проблему»', () => {
  const current = [
    row('hit', '2026-05-01', 'Платёж завис'),
    row('expert', '2026-05-01', 'Не приходит код'),
    row('noanswer', '2026-05-01', 'Платёж завис'),
    row('refused', '2026-05-01', null),
    row('silent', '2026-05-01', 'Платёж завис'),
    row('vague', '2026-05-01', 'Невозможно выделить проблему', 1, 'без категории'),
    row('praise', '2026-05-01', 'Всё нравится', 5, 'Без категории'),
  ];
  const text = detailText(
    detail('hit', { client_comment: 'Платёж висит второй день.' }),
    detail('expert', { oslk_expertise_name: '1. Причина оценки: код не приходит.' }),
    detail('noanswer', { client_comment: ' ', oslk_expertise_name: 'Выяснить причину снижения не удалось, клиент не отвечает на звонки' }),
    detail('refused', { oslk_expertise_name: 'Выявить причину снижения не удалось, клиент отказался от ОС.' }),
    detail('vague', { client_comment: 'Плохо.' }),
    detail('praise', { client_comment: 'Всё отлично.' }),
  );
  const cards = buildProblemCards([], current, period, text, 'frequent', { limit: 10 });
  /* База — hit и expert: noanswer и refused — недозвон или отказ, silent — без текста, vague и praise — проблема не выявлена */
  assert.deepEqual(cards.map(({ key, count, currentShare }) => [key, count, currentShare]), [
    ['Платёж завис', 3, 50], ['Всё нравится', 1, 0],
  ], '«Невозможно выделить проблему» — не строка топа; жалоб — все оценки с меткой, доля — только кейсы базы; «Не приходит код» без комментария клиента — без карточки, но в базе');
  assert.equal(buildProblemCards([], [current[6]], period, text)[0].currentShare, null, 'база пуста — доли нет, а не 100 %');
});

test('J-140 «Когда чаще» SHOULD find a date spike and a part of the month, not only weekdays', () => {
  const june = { from: '2026-06-01', to: '2026-06-30' };
  const days = Array.from({ length: 30 }, (_, index) => `2026-06-${String(index + 1).padStart(2, '0')}`);
  /* Фон: по 10 оценок в день без проблемы */
  const background = days.flatMap((date) => Array.from({ length: 10 }, (_, index) => row(`B${date}${index}`, date, null)));
  /* Пик: 15 жалоб 10.06 и по одной в другие дни начала месяца */
  const spike = [
    ...Array.from({ length: 15 }, (_, index) => row(`S${index}`, '2026-06-10', 'Платёж завис', 1)),
    ...days.slice(0, 9).map((date) => row(`E${date}`, date, 'Платёж завис', 1)),
  ];
  /* Цикл: по 2 жалобы каждый день конца месяца */
  const cycle = days.slice(20).flatMap((date) => [0, 1].map((index) => row(`C${date}${index}`, date, 'Код не приходит', 2)));
  const rows = [...background, ...spike, ...cycle];
  const text = verbatim(...rows.filter(({ problem }) => problem).map(({ voc_ccode: id }) => [id, 'Отзыв']));
  const cards = buildProblemCards([], rows, june, text, 'frequent', { limit: 10 });
  const peak = (key) => cards.find((card) => card.key === key).peak;
  assert.match(peak('Платёж завис').label, /пик 10\.06/);
  assert.match(peak('Платёж завис').title, /в [\d,]+ раза выше обычной/);
  assert.match(peak('Код не приходит').label, /чаще в конце месяца/);
  assert.doesNotMatch(peak('Код не приходит').label, /пик/, 'ровный поток без всплеска даты');
  for (const key of ['Платёж завис', 'Код не приходит']) {
    assert.equal(peak(key).lines.join(' · '), peak(key).label, 'J-195: строки закономерностей — те же, что в подписи');
  }
});
