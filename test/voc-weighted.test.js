import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weightedVoc } from '../site/js/core/voc-weighted.js';
import { rating } from './helpers/ratings.js';

/* Справочник АБМ: выписка — сценарий из двух триггеров */
const CASHBACK = 'Клиент подтвердил категории кэшбека (АБМ)';
const reference = {
  operations: {
    АБМ: {
      Платёж: { product: 'Платежи' },
      'Выписка PDF': { product: 'Выписка' },
      'Выписка Excel': { product: 'Выписка' },
      Вход: { product: 'Вход' },
      Карта: { product: 'Карты' },
      [CASHBACK]: { product: 'Кэшбек' },
    },
  },
};
const MAY = { from: '2026-05-01', to: '2026-05-31' };
const ROLE = 'Предприниматель';

const firing = (trigger, count, overrides = {}) => ({ channel: 'АБМ', date: '2026-05-10', role: ROLE, trigger, os: null, count, ...overrides });
const rated = (mark, operations, overrides = {}) => rating({ mark, operations, role: ROLE, appeal_date: '2026-05-10', ...overrides });
const calc = (ratings, firings, options = {}) => weightedVoc({ ratings, reference, firings, period: MAY, channel: 'АБМ', role: ROLE, ...options });

/* Посчитано на бумаге: (600 × 4,5 + 300 × 4 + 100 × 2) / 1000 = 4,1; простое среднее тех же оценок — 3,8 */
const paperFirings = [firing('Платёж', 600), firing('Выписка PDF', 100), firing('Выписка Excel', 200), firing('Вход', 100)];
const paperRatings = [rated(5, ['Платёж']), rated(4, ['Платёж']), rated(3, ['Выписка PDF']), rated(5, ['Выписка Excel']), rated(2, ['Вход'])];

test('VOC 2.1 — средневзвешенное VOC сценариев по срабатываниям, а не среднее оценок', () => {
  const result = calc(paperRatings, paperFirings);

  assert.equal(result.voc, 4.1);
  assert.equal(result.ratingsVoc, 3.8, 'VOC 1.0 того же среза');
  assert.deepEqual(result.scenarios, [
    { scenario: 'Платежи', weight: 600, ratings: 2, voc: 4.5, weightShare: 0.6 },
    { scenario: 'Выписка', weight: 300, ratings: 2, voc: 4, weightShare: 0.3 },
    { scenario: 'Вход', weight: 100, ratings: 1, voc: 2, weightShare: 0.1 },
  ]);
});

test('вес сценария — сумма срабатываний всех его триггеров за дни периода', () => {
  const firings = [firing('Выписка PDF', 10, { date: '2026-05-01' }), firing('Выписка PDF', 20, { date: '2026-05-31' }), firing('Выписка Excel', 5)];

  const result = calc([rated(4, ['Выписка PDF'])], firings);

  assert.equal(result.scenarios[0].weight, 35);
});

test('срабатывания другой роли или канала в вес не входят', () => {
  const firings = [...paperFirings, firing('Вход', 5000, { role: 'Бухгалтер' }), firing('Вход', 5000, { channel: 'НИБ' })];

  assert.equal(calc(paperRatings, firings).voc, 4.1);
});

test('неделя через границу месяцев берёт срабатывания и оценки только своих дней', () => {
  const week = { from: '2026-04-27', to: '2026-05-03' };
  const firings = [
    firing('Платёж', 1000, { date: '2026-04-26' }), firing('Платёж', 30, { date: '2026-04-30' }),
    firing('Вход', 10, { date: '2026-05-03' }), firing('Вход', 1000, { date: '2026-05-04' }),
  ];
  const ratings = [rated(5, ['Платёж'], { appeal_date: '2026-04-30' }), rated(1, ['Платёж'], { appeal_date: '2026-04-26' }),
    rated(1, ['Вход'], { appeal_date: '2026-05-01' }), rated(5, ['Вход'], { appeal_date: '2026-05-04' })];

  const result = calc(ratings, firings, { period: week });

  assert.deepEqual(result.scenarios.map(({ scenario, weight, voc }) => [scenario, weight, voc]), [['Платежи', 30, 5], ['Вход', 10, 1]]);
  assert.equal(result.voc, (30 * 5 + 10 * 1) / 40);
});

test('разрез без срабатываний сужает оценки, а веса берёт общие для роли и канала', () => {
  const ratings = [...paperRatings, rated(1, ['Платёж'], { segment: 'СБ' }), rated(1, ['Выписка PDF'], { segment: 'СБ' })];

  const whole = calc(ratings, paperFirings);
  const mmb = calc(ratings, paperFirings, { slice: (row) => row.segment === 'ММБ' });

  assert.deepEqual(mmb.scenarios.map(({ weight }) => weight), [600, 300, 100], 'веса разреза — общие');
  assert.equal(mmb.voc, 4.1, 'оценки только ММБ');
  assert.notEqual(whole.voc, mmb.voc);
});

test('веса по ОС — только по запросу и только из строк с этой ОС', () => {
  const firings = [firing('Платёж', 90, { os: 'ios' }), firing('Платёж', 10, { os: 'and' }),
    firing('Вход', 10, { os: 'ios' }), firing('Вход', 90, { os: 'and' }), firing('Карта', 7)];
  const ratings = [rated(5, ['Платёж'], { device_os: 'ios' }), rated(1, ['Вход'], { device_os: 'ios' })];
  const iosOnly = (row) => row.device_os === 'ios';

  const common = calc(ratings, firings, { slice: iosOnly });
  const byOs = calc(ratings, firings, { slice: iosOnly, weightsOs: 'ios' });

  assert.equal(common.voc, 3, 'по умолчанию веса общие: 100 и 100');
  assert.equal(byOs.voc, (90 * 5 + 10 * 1) / 100);
  assert.equal(byOs.coverage.firingsWithoutOs, 7, 'строка без ОС в веса по ОС не входит');
});

test('сценарий без оценок не входит в знаменатель, а его вес — в покрытие', () => {
  const firings = [...paperFirings, firing('Карта', 1000)];

  const result = calc(paperRatings, firings);

  assert.equal(result.voc, 4.1);
  assert.equal(result.weight, 1000);
  assert.deepEqual(result.coverage.weightWithoutRatings, [{ scenario: 'Карты', weight: 1000 }]);
  assert.equal(result.coverage.uncoveredWeightShare, 0.5);
});

test('сценарий с оценками без срабатываний не входит в VOC и попадает в покрытие', () => {
  const result = calc([...paperRatings, rated(1, ['Карта'])], paperFirings);

  assert.equal(result.voc, 4.1);
  assert.deepEqual(result.coverage.ratedWithoutWeight, [{ scenario: 'Карты', ratings: 1, voc: 1 }]);
});

test('триггер срабатываний без пары в справочнике канала попадает в покрытие', () => {
  const firings = [...paperFirings, firing('Новый триггер', 40), firing('Новый триггер', 2, { date: '2026-05-11' })];

  const result = calc(paperRatings, firings);

  assert.equal(result.voc, 4.1);
  assert.deepEqual(result.coverage.unmappedTriggers, [{ trigger: 'Новый триггер', firings: 42 }]);
  assert.equal(result.coverage.unmappedFirings, 42);
});

test('оценка с двумя триггерами одного сценария считается в нём один раз', () => {
  const result = calc([rated(5, ['Выписка PDF', 'Выписка Excel']), rated(2, ['Выписка PDF'])], [firing('Выписка PDF', 10)]);

  assert.deepEqual(result.scenarios.map(({ ratings, voc }) => [ratings, voc]), [[2, 3.5]]);
});

test('оценка с триггерами разных сценариев входит в каждый целиком', () => {
  const result = calc([rated(5, ['Платёж', 'Вход']), rated(1, ['Вход'])], [firing('Платёж', 1), firing('Вход', 1)]);

  assert.deepEqual(result.scenarios.map(({ scenario, ratings, voc }) => [scenario, ratings, voc]), [['Вход', 2, 3], ['Платежи', 1, 5]]);
  assert.equal(result.voc, 4);
});

test('без кэшбека исключаются целые оценки с подтверждением и срабатывания этого триггера', () => {
  const ratings = [...paperRatings, rated(1, [CASHBACK]), rated(1, ['Платёж', CASHBACK])];
  const firings = [...paperFirings, firing(CASHBACK, 500)];

  const withCashback = calc(ratings, firings);
  const without = calc(ratings, firings, { includeCashback: false });

  assert.ok(withCashback.scenarios.some(({ scenario }) => scenario === 'Кэшбек'));
  assert.equal(without.voc, 4.1);
  assert.equal(without.coverage.excludedCashbackFirings, 500);
});

test('роль оценок — по правилу дайджеста, роль срабатываний — по имени', () => {
  const ratings = [rated(5, ['Платёж'], { channel: 'НИБ', role: null, segment: 'СБ' }), rated(1, ['Платёж'], { channel: 'НИБ', role: null, segment: 'ММБ' })];
  const nibReference = { operations: { НИБ: { Платёж: { product: 'Платежи' } } } };

  const result = weightedVoc({ ratings, reference: nibReference, firings: [firing('Платёж', 5, { channel: 'НИБ', role: 'Фин.эксперт' })],
    period: MAY, channel: 'НИБ', role: 'Фин.эксперт' });

  assert.equal(result.voc, 5, 'оценка без роли в СБ — Фин.эксперт НИБ, в ММБ — нет');
});

test('срабатывания с сегментом входят в Фин.эксперта НИБ по правилу оценок: СБ и КИБ, роль Фин.эксперт или пустая', () => {
  const nib = { operations: { НИБ: { Платёж: { product: 'Платежи' }, Вход: { product: 'Вход' } } } };
  const ratings = [rated(5, ['Платёж'], { channel: 'НИБ', role: null, segment: 'КИБ' }), rated(1, ['Вход'], { channel: 'НИБ', role: 'Фин.эксперт', segment: 'СБ' })];
  const firings = [
    firing('Платёж', 30, { channel: 'НИБ', role: null, segment: 'КИБ' }), firing('Вход', 10, { channel: 'НИБ', role: 'Фин.эксперт', segment: 'СБ' }),
    firing('Вход', 1000, { channel: 'НИБ', role: 'Фин.эксперт', segment: 'ММБ' }), firing('Вход', 1000, { channel: 'НИБ', role: null, segment: 'ММБ' }),
  ];

  const result = weightedVoc({ ratings, reference: nib, firings, period: MAY, channel: 'НИБ', role: 'Фин.эксперт' });

  assert.deepEqual(result.scenarios.map(({ scenario, weight }) => [scenario, weight]), [['Платежи', 30], ['Вход', 10]]);
  assert.equal(result.voc, (30 * 5 + 10 * 1) / 40);
});

test('у Фин.эксперта АБМ в вес входят только срабатывания без роли в СБ и КИБ', () => {
  const ratings = [rated(4, ['Платёж'], { role: null, segment: 'СБ' })];
  const firings = [firing('Платёж', 8, { role: null, segment: 'СБ' }), firing('Платёж', 1000, { role: 'Фин.эксперт', segment: 'СБ' })];

  const result = calc(ratings, firings, { role: 'Фин.эксперт' });

  assert.equal(result.weight, 8);
});

test('без срабатываний или без оценок VOC 2.1 не определён', () => {
  assert.equal(calc(paperRatings, []).voc, null);
  assert.equal(calc([], paperFirings).voc, null);
  assert.equal(calc([], []).coverage.uncoveredWeightShare, null);
});
