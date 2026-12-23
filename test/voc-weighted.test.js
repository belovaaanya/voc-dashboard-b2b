import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_SCENARIOS, weightedProducts, weightedVoc } from '../site/js/core/voc-weighted.js';
import { rating } from './helpers/ratings.js';

/* Справочник АБМ: у продукта «Выписка» два сценария ДКО, «Экспорт выписки» — из двух триггеров */
const CASHBACK = 'Клиент подтвердил категории кэшбека (АБМ)';
const reference = {
  operations: {
    АБМ: {
      Платёж: { product: 'Платежи', scenario: 'Платёж по реквизитам' },
      'Выписка PDF': { product: 'Выписка', scenario: 'Экспорт выписки' },
      'Выписка Excel': { product: 'Выписка', scenario: 'Экспорт выписки' },
      'Выписка экран': { product: 'Выписка', scenario: 'Просмотр выписки' },
      Вход: { product: 'Вход', scenario: 'Вход' },
      Карта: { product: 'Карты', scenario: 'Выпуск карты' },
      'Старый триггер': { product: 'Платежи', scenario: null },
      [CASHBACK]: { product: 'Кэшбек', scenario: 'Подтверждение кэшбека' },
    },
  },
};
const MAY = { from: '2026-05-01', to: '2026-05-31' };
const ROLE = 'Предприниматель';

const firing = (trigger, count, overrides = {}) => ({ channel: 'АБМ', date: '2026-05-10', role: ROLE, trigger, os: null, count, ...overrides });
const rated = (mark, operations, overrides = {}) => rating({ mark, operations, role: ROLE, appeal_date: '2026-05-10', ...overrides });
const calc = (ratings, firings, options = {}) => weightedVoc({ ratings, reference, firings, period: MAY, channel: 'АБМ', role: ROLE, ...options });

/*
  Посчитано на бумаге: (600 × 4,5 + 250 × 4 + 50 × 2 + 100 × 2) / 1000 = 4,0. По продукту вышло бы 3,9 — выписка одной
  группой: 300 × 10/3; простое среднее тех же оценок — 3,5
*/
const paperFirings = [firing('Платёж', 600), firing('Выписка PDF', 150), firing('Выписка Excel', 100), firing('Выписка экран', 50), firing('Вход', 100)];
const paperRatings = [rated(5, ['Платёж']), rated(4, ['Платёж']), rated(3, ['Выписка PDF']), rated(5, ['Выписка Excel']),
  rated(2, ['Выписка экран']), rated(2, ['Вход'])];

test('VOC 2.1 — средневзвешенное VOC сценариев ДКО по срабатываниям, а не продуктов и не среднее оценок', () => {
  const result = calc(paperRatings, paperFirings);

  assert.equal(result.voc, 4);
  assert.equal(result.ratingsVoc, 3.5, 'VOC 1.0 того же среза');
  assert.equal(result.reason, null);
  assert.deepEqual(result.scenarios, [
    { scenario: 'Платёж по реквизитам', product: 'Платежи', weight: 600, ratings: 2, voc: 4.5, weightShare: 0.6 },
    { scenario: 'Экспорт выписки', product: 'Выписка', weight: 250, ratings: 2, voc: 4, weightShare: 0.25 },
    { scenario: 'Вход', product: 'Вход', weight: 100, ratings: 1, voc: 2, weightShare: 0.1 },
    { scenario: 'Просмотр выписки', product: 'Выписка', weight: 50, ratings: 1, voc: 2, weightShare: 0.05 },
  ]);
});

test('без колонки сценария в справочнике VOC 2.1 не считается и не подменяется продуктом', () => {
  const productsOnly = { operations: { АБМ: { Платёж: { product: 'Платежи' }, Вход: { product: 'Вход' } } } };

  const result = weightedVoc({ ratings: paperRatings, reference: productsOnly, firings: paperFirings, period: MAY, channel: 'АБМ', role: ROLE });

  assert.equal(result.voc, null);
  assert.equal(result.reason, NO_SCENARIOS);
  assert.deepEqual(result.scenarios, []);
  assert.equal(result.coverage.unmappedFirings, 1000, 'все срабатывания — в покрытии');
});

test('вес сценария — сумма срабатываний всех его триггеров за дни периода', () => {
  const firings = [firing('Выписка PDF', 10, { date: '2026-05-01' }), firing('Выписка PDF', 20, { date: '2026-05-31' }), firing('Выписка Excel', 5)];

  const result = calc([rated(4, ['Выписка PDF'])], firings);

  assert.equal(result.scenarios[0].weight, 35);
});

test('срабатывания другой роли или канала в вес не входят', () => {
  const firings = [...paperFirings, firing('Вход', 5000, { role: 'Бухгалтер' }), firing('Вход', 5000, { channel: 'НИБ' })];

  assert.equal(calc(paperRatings, firings).voc, 4);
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

  assert.deepEqual(result.scenarios.map(({ scenario, weight, voc }) => [scenario, weight, voc]), [['Платёж по реквизитам', 30, 5], ['Вход', 10, 1]]);
  assert.equal(result.voc, (30 * 5 + 10 * 1) / 40);
});

test('разрез без срабатываний сужает оценки, а веса берёт общие для роли и канала', () => {
  const ratings = [...paperRatings, rated(1, ['Платёж'], { segment: 'СБ' }), rated(1, ['Выписка PDF'], { segment: 'СБ' })];

  const whole = calc(ratings, paperFirings);
  const mmb = calc(ratings, paperFirings, { slice: (row) => row.segment === 'ММБ' });

  assert.deepEqual(mmb.scenarios.map(({ weight }) => weight), [600, 250, 100, 50], 'веса разреза — общие');
  assert.equal(mmb.voc, 4, 'оценки только ММБ');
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

  assert.equal(result.voc, 4);
  assert.equal(result.weight, 1000);
  assert.deepEqual(result.coverage.weightWithoutRatings, [{ scenario: 'Выпуск карты', product: 'Карты', weight: 1000 }]);
  assert.equal(result.coverage.uncoveredWeightShare, 0.5);
});

test('сценарий с оценками без срабатываний не входит в VOC и попадает в покрытие', () => {
  const result = calc([...paperRatings, rated(1, ['Карта'])], paperFirings);

  assert.equal(result.voc, 4);
  assert.deepEqual(result.coverage.ratedWithoutWeight, [{ scenario: 'Выпуск карты', product: 'Карты', ratings: 1, voc: 1 }]);
});

test('триггер срабатываний без справочника или без сценария попадает в покрытие', () => {
  const firings = [...paperFirings, firing('Новый триггер', 40), firing('Новый триггер', 2, { date: '2026-05-11' }), firing('Старый триггер', 8)];

  const result = calc(paperRatings, firings);

  assert.equal(result.voc, 4);
  assert.deepEqual(result.coverage.unmappedTriggers, [{ trigger: 'Новый триггер', firings: 42 }, { trigger: 'Старый триггер', firings: 8 }]);
  assert.equal(result.coverage.unmappedFirings, 50);
});

test('оценка с двумя триггерами одного сценария считается в нём один раз', () => {
  const result = calc([rated(5, ['Выписка PDF', 'Выписка Excel']), rated(2, ['Выписка PDF'])], [firing('Выписка PDF', 10)]);

  assert.deepEqual(result.scenarios.map(({ ratings, voc }) => [ratings, voc]), [[2, 3.5]]);
});

test('оценка с триггерами разных сценариев входит в каждый целиком', () => {
  const result = calc([rated(5, ['Платёж', 'Вход']), rated(1, ['Вход'])], [firing('Платёж', 1), firing('Вход', 1)]);

  assert.deepEqual(result.scenarios.map(({ scenario, ratings, voc }) => [scenario, ratings, voc]), [['Вход', 2, 3], ['Платёж по реквизитам', 1, 5]]);
  assert.equal(result.voc, 4);
});

test('оценка с триггерами двух сценариев одного продукта входит в каждый сценарий', () => {
  const result = calc([rated(5, ['Выписка PDF', 'Выписка экран']), rated(1, ['Выписка экран'])], [firing('Выписка PDF', 3), firing('Выписка экран', 1)]);

  assert.deepEqual(result.scenarios.map(({ scenario, ratings, voc }) => [scenario, ratings, voc]), [['Экспорт выписки', 1, 5], ['Просмотр выписки', 2, 3]]);
  assert.equal(result.voc, (3 * 5 + 1 * 3) / 4);
});

test('сценарий, триггеры которого ведут к разным продуктам, остаётся без продукта и попадает в покрытие', () => {
  const mixed = { operations: { АБМ: { Платёж: { product: 'Платежи', scenario: 'Оплата' }, Вход: { product: 'Вход', scenario: 'Оплата' } } } };

  const result = weightedVoc({ ratings: [rated(4, ['Платёж'])], reference: mixed, firings: [firing('Вход', 2)], period: MAY, channel: 'АБМ', role: ROLE });

  assert.equal(result.scenarios[0].product, null);
  assert.deepEqual(result.coverage.scenariosWithSeveralProducts, [{ scenario: 'Оплата', products: ['Вход', 'Платежи'] }]);
});

test('кэшбек в VOC 2.1 — обычный сценарий: оценки и срабатывания подтверждения не исключаются', () => {
  const result = calc([...paperRatings, rated(1, [CASHBACK])], [...paperFirings, firing(CASHBACK, 1000)]);

  assert.deepEqual(result.scenarios[0], { scenario: 'Подтверждение кэшбека', product: 'Кэшбек', weight: 1000, ratings: 1, voc: 1, weightShare: 0.5 });
  assert.equal(result.voc, (4 * 1000 + 1 * 1000) / 2000);
});

test('вес сценария — все срабатывания его триггеров, в том числе триггера без оценок', () => {
  const result = calc([rated(5, ['Выписка PDF']), rated(1, ['Вход'])], [firing('Выписка PDF', 10), firing('Выписка Excel', 30), firing('Вход', 40)]);

  assert.deepEqual(result.scenarios.map(({ scenario, weight }) => [scenario, weight]), [['Вход', 40], ['Экспорт выписки', 40]]);
  assert.equal(result.voc, 3, 'без срабатываний «Выписка Excel» было бы (10 × 5 + 40 × 1) / 50 = 1,8');
});

test('роль оценок и срабатываний — только по разметке роли, без правила сегментов дайджеста', () => {
  const nib = { operations: { НИБ: { Платёж: { product: 'Платежи', scenario: 'Платёж' } } } };
  const ratings = [rated(5, ['Платёж'], { channel: 'НИБ', role: 'Фин.эксперт', segment: 'ММБ' }),
    rated(1, ['Платёж'], { channel: 'НИБ', role: null, segment: 'СБ' })];
  const firings = [firing('Платёж', 5, { channel: 'НИБ', role: 'Фин.эксперт' }), firing('Платёж', 1000, { channel: 'НИБ', role: null })];

  const result = weightedVoc({ ratings, reference: nib, firings, period: MAY, channel: 'НИБ', role: 'Фин.эксперт' });

  assert.equal(result.voc, 5, 'оценка без роли в СБ в Фин.эксперта не входит');
  assert.equal(result.ratingsVoc, 5);
  assert.equal(result.weight, 5, 'срабатывания без роли — тоже');
});

test('без срабатываний или без оценок VOC 2.1 не определён', () => {
  assert.equal(calc(paperRatings, []).voc, null);
  assert.equal(calc([], paperFirings).voc, null);
  assert.equal(calc([], []).coverage.uncoveredWeightShare, null);
});

test('сценарий из счётчика даёт вес триггеру без оценок, которого нет в справочнике', () => {
  const own = { ...firing('Триггер без оценок', 500), scenario: 'Подтверждение кэшбека' };
  const result = calc([...paperRatings, rated(1, [CASHBACK])], [...paperFirings, own]);
  assert.equal(result.scenarios.find(({ scenario }) => scenario === 'Подтверждение кэшбека').weight, 500);
  assert.equal(result.coverage.unmappedFirings, 0);
});

test('сценарий справочника важнее счётчика: вес и оценки триггера остаются в одной группе', () => {
  const renamed = paperFirings.map((row) => ({ ...row, scenario: 'Другое имя' }));
  assert.equal(calc(paperRatings, renamed).voc, calc(paperRatings, paperFirings).voc);
});

/* VOC 4,0; без «Выписки» (250 × 4 + 50 × 2 = 1100) — 2900 / 700, без «Платежей» — 1300 / 400, без «Входа» — 3800 / 900 */
test('влияние продукта — VOC 2.1 минус VOC 2.1 без всех его сценариев', () => {
  const products = weightedProducts(calc(paperRatings, paperFirings), paperRatings, { reference, channel: 'АБМ' });
  const without = Object.fromEntries(products.map(({ key, vocWithout }) => [key, vocWithout]));
  for (const [key, expected] of [['Платежи', 1300 / 400], ['Выписка', 2900 / 700], ['Вход', 3800 / 900]]) {
    assert.ok(Math.abs(without[key] - expected) < 1e-9, key);
    assert.ok(Math.abs(products.find((item) => item.key === key).influence - (4 - expected)) < 1e-9, key);
  }
});

test('влияние: оценка двух сценариев продукта считается один раз; единственный продукт влияния не имеет', () => {
  const ratings = [rated(4, ['Выписка PDF', 'Выписка экран'])];
  const [only] = weightedProducts(calc(ratings, [firing('Выписка PDF', 10), firing('Выписка экран', 5)]), ratings, { reference, channel: 'АБМ' });
  assert.deepEqual([only.key, only.mentions, only.influence], ['Выписка', 1, null]);
});
