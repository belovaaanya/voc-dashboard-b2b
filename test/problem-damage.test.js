/** J-129: доля негатива в «Топ проблем» — потери уникальных оценок против размеченного негатива; ДКО топа — расчётом антидрайверов (J-128); выбор антидрайвера. */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { rating } from './helpers/ratings.js';

const { buildProblemCards, damageOf, negativeBase, negativeShare, pairKey, POSITIVE_GROUP } = await import('../site/js/core/verbatim.js');
const { driverMatches, driverRows, normalizeDriver } = await import('../site/js/state/driver-pick.js');
const { readState, toSearch } = await import('../site/js/state/url-state.js').catch(() => ({}));
const { customPeriod } = await import('../site/js/core/period.js');

const PERIOD = customPeriod('2026-05-01', '2026-05-14');
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≈ ${expected}`);
const verbatimFor = (rows) => ({ items: Object.fromEntries(rows.map((row) => [row.voc_ccode, { client_comment: `текст ${row.voc_ccode}` }])) });

/* VOC среза 3,5: жалобы 1 (A), 3 (A и B), 4 (B); две пятёрки без метки */
const ROWS = [
  rating({ mark: 1, annotations: [{ domain: 'ФО 1', problem: 'A' }] }),
  rating({ mark: 3, annotations: [{ domain: 'ФО 1', problem: 'A' }, { domain: 'ФО 2', problem: 'B' }] }),
  rating({ mark: 4, annotations: [{ domain: 'ФО 2', problem: 'B' }] }),
  rating({ mark: 5, annotations: [{ domain: 'ФО 2', problem: 'Похвала', problem_type: 'позитив' }] }),
  rating({ mark: 5 }),
];

test('J-129 negative share SHOULD count each rating whole in every value, against labelled negative only', () => {
  const values = (row) => (row.annotations ?? []).map((annotation) => annotation.problem);
  const base = negativeBase(ROWS, values);
  /* Размеченный негатив: потери 4 + 2 + 1 = 7; оценка 3 с A и B целиком входит в обе */
  assert.equal(base.labeledLoss, 7);
  assert.deepEqual([base.negatives, base.labeled, base.coverage], [3, 3, 1]);
  near(base.gap, 5 - 3.6);
  const a = ROWS.filter((row) => values(row).includes('A'));
  const b = ROWS.filter((row) => values(row).includes('B'));
  near(negativeShare(a, base), 6 / 7);
  near(negativeShare(b, base), 3 / 7);
  assert.ok(negativeShare(a, base) + negativeShare(b, base) > 1, 'оценка с двумя проблемами — в каждой: сумма больше 100 %');
  near(negativeShare([...a, ...b], base), 1, 'группа — по уникальным оценкам, а не сумма значений');
  const unlabeled = [...ROWS, rating({ mark: 1 })];
  const wide = negativeBase(unlabeled, values);
  assert.equal(wide.labeledLoss, 7, 'неразмеченный негатив в знаменатель не входит — доля растягивается на него');
  near(wide.coverage, 3 / 4, 'покрытие — размеченные оценки 1–4 от всех');
  assert.equal(negativeShare(a, negativeBase([rating({ mark: 5 })], values)), null, 'без размеченного негатива доли нет');
});

test('J-129 problem cards SHOULD carry the negative share, keep praise out and give it per bucket', () => {
  const buckets = [{ from: '2026-05-01', to: '2026-05-07' }, { from: '2026-05-08', to: '2026-05-14' }];
  const cards = buildProblemCards([], ROWS, PERIOD, verbatimFor(ROWS), 'frequent', { cut: 'domainProblem', limit: Infinity, buckets });
  const byName = Object.fromEntries(cards.map((card) => [card.name, card]));
  near(byName.A.negativeShare, 6 / 7);
  near(byName.B.negativeShare, 3 / 7);
  assert.equal(byName['Похвала'].negativeShare, null, 'похвала — не жалоба');
  assert.equal(byName['Похвала'].group, POSITIVE_GROUP);
  assert.deepEqual(byName.A.buckets.map(({ count }) => count), [2, 0]);
  assert.equal(byName.A.buckets[1].negativeShare, null, 'шаг без жалоб — без доли');
  near(byName.A.buckets[0].negativeShare, byName.A.negativeShare);
  assert.equal(cards.negative.base.labeledLoss, 7, 'база доли — для групп и покрытия в блоке');
  assert.ok(!Object.keys(cards).includes('negative'), 'список карточек остаётся списком');
});

test('J-128 ДКО топа SHOULD follow the antidriver ДКО: substituted group, no refused or technical categories', () => {
  const rows = [
    rating({ mark: 2, category: 'Нет категории', dko_category: 'Группа X', category_group: 'Группа X' }),
    rating({ mark: 2, category: 'Клиент отказался говорить', dko_category: 'Клиент отказался говорить', category_group: 'Сервис' }),
    rating({ mark: 2, category: 'Сбой', dko_category: null, category_group: 'Технические категории - оценка исключается' }),
    rating({ mark: 3, category: 'Сбой', dko_category: 'Сбой', category_group: 'Технические' }),
  ];
  const cards = buildProblemCards([], rows, PERIOD, verbatimFor(rows), 'frequent', { cut: 'categoryPair', limit: Infinity });
  assert.deepEqual(cards.map((card) => card.key).sort(), [pairKey('Группа X', 'Группа X'), pairKey('Технические', 'Сбой')].sort());
  const raw = rows.map((row) => row.category);
  assert.ok(raw.includes('Клиент отказался говорить'), 'positive control: исходная категория есть, но в топ не идёт');
});

test('J-128 driver pick SHOULD match rows by trigger, product, platform version and the cell interval', () => {
  const reference = { operations: { АБМ: { 'Отправка платежа': { product: 'Платежи' } } } };
  const ios = rating({ device_os: 'ios', app_version: '12.3.1', appeal_date: '2026-05-03' });
  const android = rating({ device_os: 'And', app_version: '12.3.1', appeal_date: '2026-05-10' });
  assert.ok(driverMatches(ios, { cut: 'trigger', key: 'Отправка платежа' }, reference));
  assert.ok(driverMatches(ios, { cut: 'product', key: 'Платежи' }, reference));
  assert.ok(driverMatches(ios, { cut: 'app_version', key: 'iOS 12.3.1' }, reference));
  assert.ok(!driverMatches(android, { cut: 'app_version', key: 'iOS 12.3.1' }, reference), 'тот же номер другой платформы — другая строка');
  assert.ok(driverMatches(android, { cut: 'app_version', key: 'Android 12.3.1' }, reference));
  assert.ok(!driverMatches(android, { cut: 'app_version', key: 'Android 12.3', collapsed: true }, reference), 'J-135: схлопывания версий нет');
  const substituted = rating({ category: 'Исходная', dko_category: 'Группа' });
  assert.ok(driverMatches(substituted, { cut: 'category', key: 'Группа' }, reference), 'ДКО — по dko_category, как строки карты (J-34)');
  assert.ok(!driverMatches(substituted, { cut: 'category', key: 'Исходная' }, reference));
  const cell = { cut: 'trigger', key: 'Отправка платежа', from: '2026-05-01', to: '2026-05-07' };
  assert.deepEqual(driverRows([ios, android], cell, reference), [ios], 'ячейка — только свой интервал');
  assert.deepEqual(driverRows([ios, android], null, reference), [ios, android]);
});

test('J-128 driver pick SHOULD normalize and survive the URL', () => {
  assert.equal(normalizeDriver({ cut: 'cp', key: 'A' }), null, 'дирекция — не разрез антидрайверов');
  assert.deepEqual(readState(toSearch({ channel: 'АБМ', filters: {}, driver: { cut: 'category', key: 'A' } })).driver, { cut: 'category', key: 'A' });
  assert.equal(normalizeDriver({ cut: 'trigger', key: ' ' }), null);
  assert.deepEqual(normalizeDriver({ cut: 'trigger', key: 'A', from: '2026-05-07', to: '2026-05-01' }), { cut: 'trigger', key: 'A' }, 'вывернутый интервал снимается');
  globalThis.window ??= { location: { pathname: '/', search: '' } };
  const driver = { cut: 'app_version', key: 'iOS 12.3.0', from: '2026-05-01', to: '2026-05-07' };
  const search = toSearch({ channel: 'АБМ', filters: {}, driver });
  assert.deepEqual(readState(search).driver, driver);
  assert.equal(readState(toSearch({ channel: 'АБМ', filters: {} })).driver, undefined, 'positive control: без выбора параметров нет');
});

test('J-180 driver interval accepts only calendar dates: 30 February does not enter state', () => {
  assert.deepEqual(normalizeDriver({ cut: 'trigger', key: 'A', from: '2026-02-01', to: '2026-02-28' }),
    { cut: 'trigger', key: 'A', from: '2026-02-01', to: '2026-02-28' }, 'positive control: real dates are kept');
  assert.deepEqual(normalizeDriver({ cut: 'trigger', key: 'A', from: '2026-02-01', to: '2026-02-30' }), { cut: 'trigger', key: 'A' });
  assert.deepEqual(normalizeDriver({ cut: 'trigger', key: 'A', from: '2026-13-01', to: '2026-13-02' }), { cut: 'trigger', key: 'A' });
});

test('J-180 damageOf: share of labelled negative × gap to five (J-110); no share or no base — no damage', () => {
  const rows = [rating({ mark: 5 }), rating({ mark: 3 }), rating({ mark: 1 })];
  const base = negativeBase(rows, () => ['x']);
  assert.equal(base.gap, 2, 'positive control: VOC 3 is two marks below five');
  assert.equal(damageOf(0.25, base), 0.5);
  assert.equal(damageOf(null, base), null);
  assert.equal(damageOf(0.25, null), null);
});
