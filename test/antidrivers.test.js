import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCategoryHeatmap,
  buildHeatmap,
  CATEGORY_CUT,
  HIGHLIGHT_DAMAGE,
  HIGHLIGHT_FREQUENCY,
  HIGHLIGHT_NONE,
  HIGHLIGHT_PLAN,
  HIGHLIGHT_SHARE,
  highlightFor,
  highlightHeatmap,
  highlightModes,
  isBlankCell,
  planDeviation,
  frequentElements,
  rankCategories,
} from '../site/js/core/antidrivers.js';
import { UNLABELLED } from '../site/js/core/breakdown.js';
import { formatImpact } from '../site/js/core/format.js';
import { rating } from './helpers/ratings.js';
import { categoryValues } from '../site/js/core/analytical-causes.js';

const byOperations = (row) => row.operations;
const on = (appealDate, mark, operations) => rating({ appeal_date: appealDate, mark, operations });

test('J-11 frequency counts unique ratings per key even with multiple operations or duplicate facts', () => {
  const multi = on('2026-05-01', 5, ['A', 'A', 'B']);
  const current = [multi, { ...multi }, on('2026-05-01', 1, ['A']), on('2026-05-01', 1, ['Rare'])];
  const ranked = frequentElements(current, byOperations);
  assert.deepEqual(ranked.map(({ key, mentions }) => [key, mentions]), [['A', 2], ['B', 1], ['Rare', 1]]);
  assert.equal(ranked[0].voc, 3, 'frequency does not depend on the average mark');
});

test('J-11 projecting several triggers to one product counts the rating once', () => {
  const current = [on('2026-05-01', 3, ['T1', 'T2']), on('2026-05-01', 5, ['T3'])];
  const project = row => row.operations.map(key => key === 'T3' ? 'B' : 'A');
  assert.deepEqual(frequentElements(current, project).map(({ key, mentions }) => [key, mentions]), [['A', 1], ['B', 1]]);
  assert.deepEqual(frequentElements([], project), []);
});

test('J-11 frequency excludes ignored keys and labels while keeping the facts', () => {
  const current = [on('2026-05-01', 1, ['P', 'Не дозвонились', 'Valid'])];
  const label = (_dimension, key) => key === 'P' ? 'Не дозвонились' : key;
  assert.equal(frequentElements(current, byOperations).length, 2, 'positive control: P remains without its label');
  assert.deepEqual(frequentElements(current, byOperations, label).map(({ key }) => key), ['Valid']);
  assert.equal(current.length, 1);
});

test('ANTI-3 heatmap SHOULD use unique ratings per key and keep empty intervals', () => {
  const rows = [
    on('2026-05-01', 5, ['Выписка', 'Платежи']),
    on('2026-05-01', 1, ['Выписка']),
    on('2026-05-03', 3, ['Платежи']),
  ];

  const heatmap = buildHeatmap(
    rows,
    { from: '2026-05-01', to: '2026-05-03' },
    'day',
    byOperations,
    ['Выписка', 'Платежи'],
  );

  assert.deepEqual(heatmap.columns.map(({ from, to }) => ({ from, to })), [
    { from: '2026-05-01', to: '2026-05-01' },
    { from: '2026-05-02', to: '2026-05-02' },
    { from: '2026-05-03', to: '2026-05-03' },
  ]);
  assert.deepEqual(heatmap.rows[0].cells.map(({ voc, mentions }) => ({ voc, mentions })), [
    { voc: 3, mentions: 2 },
    { voc: null, mentions: 0 },
    { voc: null, mentions: 0 },
  ]);
  assert.deepEqual(heatmap.rows[1].cells.map(({ voc, mentions }) => ({ voc, mentions })), [
    { voc: 5, mentions: 1 },
    { voc: null, mentions: 0 },
    { voc: 3, mentions: 1 },
  ]);
});

const plan = (min, max) => ({ channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min, max });
const heatmapOf = (vocs, damages = vocs.map(() => 0)) => ({
  rows: [{ key: 'X', cells: vocs.map((voc, index) => ({ voc, mentions: voc === null ? 0 : 1, damage: damages[index] })) }],
});

const damages = (rows, keys) =>
  buildHeatmap(rows, { from: '2026-05-01', to: '2026-05-02' }, 'day', byOperations, keys).rows.map(({ cells }) =>
    cells.map(({ damage }) => damage),
  );

test('ANTI-4 damage SHOULD be actual VOC minus VOC with the element lifted to the top mark', () => {
  const rows = [on('2026-05-01', 5, ['Выписка']), on('2026-05-01', 1, ['Выписка']), on('2026-05-01', 3, ['Платежи'])];

  const [statement, payments, registries] = damages(rows, ['Выписка', 'Платежи', 'Реестры']);

  assert.ok(Math.abs(statement[0] - (3 - 13 / 3)) < 1e-12);
  assert.ok(Math.abs(payments[0] - (3 - 11 / 3)) < 1e-12);
  assert.equal(registries[0], 0);
  assert.equal(statement[1], null);
});

test('ANTI-4 damage SHOULD lift a multi-valued rating whole and count unlabelled ratings', () => {
  const rows = [on('2026-05-01', 1, ['Выписка', 'Платежи']), on('2026-05-01', 3, [])];

  const [payments, unlabelled] = damages(rows, ['Платежи', UNLABELLED]);

  assert.equal(payments[0], 2 - 4);
  assert.equal(unlabelled[0], 2 - 3);
});

test('ANTI-4 damage SHOULD count a rating once when two operations project to one key', () => {
  const rows = [on('2026-05-01', 1, ['Выписка', 'Выписка']), on('2026-05-01', 5, ['Платежи'])];

  assert.equal(damages(rows, ['Выписка'])[0][0], 3 - 5);
});

test('ANTI-4 plan deviation SHOULD measure from the nearest bound on shown values', () => {
  const corridor = plan(4.6, 4.8);

  assert.ok(Math.abs(planDeviation(4.5, corridor) + 0.1) < 1e-9);
  assert.equal(planDeviation(4.7, corridor), 0);
  assert.equal(planDeviation(4.8049, corridor), 0);
  assert.ok(Math.abs(planDeviation(4.553, corridor) + 0.05) < 1e-9);
  assert.ok(Math.abs(planDeviation(4.9, corridor) - 0.1) < 1e-9);
  assert.equal(planDeviation(4.7, null), null);
});

test('ANTI-4 plan highlight SHOULD scale red below, green above and stay neutral inside the corridor (R-16)', () => {
  const corridor = plan(4.6, 4.8);
  const [cells] = highlightHeatmap(heatmapOf([4.2, 4.4, 4.7, 4.9, null]), HIGHLIGHT_PLAN, Array(5).fill(corridor));

  assert.deepEqual(cells.map(({ tone }) => tone), ['bad', 'bad', 'neutral', 'good', null]);
  assert.equal(cells[0].strength, 1);
  assert.ok(Math.abs(cells[1].strength - 0.5) < 1e-9);
  assert.equal(cells[3].strength, 0.5, 'зелёная — доля пути от верхней границы 4,80 до 5,00');
});

test('ANTI-4 plan highlight SHOULD leave a column without corridor unlit', () => {
  const [cells] = highlightHeatmap(heatmapOf([4.2, 4.2]), HIGHLIGHT_PLAN, [plan(4.6, 4.8), null]);

  assert.deepEqual(cells.map(({ tone, value }) => ({ tone, isMeasured: value !== null })), [
    { tone: 'bad', isMeasured: true },
    { tone: null, isMeasured: false },
  ]);
});

test('ANTI-4 damage highlight SHOULD grow redder with damage and leave zero unlit', () => {
  const [cells] = highlightHeatmap(heatmapOf([4, 4.5, 5, null], [-0.4, -0.1, 0, null]), HIGHLIGHT_DAMAGE);

  assert.deepEqual(cells.map(({ tone }) => tone), ['bad', 'bad', null, null]);
  assert.equal(cells[0].strength, 1);
  assert.ok(cells[1].strength < cells[0].strength);
});

test('ANTI-4 no-highlight mode SHOULD light nothing', () => {
  const [cells] = highlightHeatmap(heatmapOf([3, 5], [-1, 0]), HIGHLIGHT_NONE, [plan(4.6, 4.8), plan(4.6, 4.8)]);

  assert.ok(cells.every(({ tone }) => tone === null));
});

test('ANTI-5 impact SHOULD keep an explicit sign outside color', () => {
  assert.equal(formatImpact(0.002), '+0,002');
  assert.equal(formatImpact(-0.002), '−0,002');
  assert.equal(formatImpact(0), '0,000');
});

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} ≠ ${expected}`);
const rated = (appealDate, mark, category) => rating({ appeal_date: appealDate, mark, category });

/* 01.05: A — 1 и 3, B — 4, без категории — 5, VOC среза 3,25; 02.05: A — 5; 03.05: только без категории */
const categoryRows = () => [
  rated('2026-05-01', 1, 'A'),
  rated('2026-05-01', 3, 'A'),
  rated('2026-05-01', 4, 'B'),
  rated('2026-05-01', 5, null),
  rated('2026-05-02', 5, 'A'),
  rated('2026-05-03', 2, '  '),
];
const categoryHeatmap = () =>
  buildCategoryHeatmap(categoryRows(), { from: '2026-05-01', to: '2026-05-03' }, 'day', ['A', 'B']);

test('J-33 DKO excludes refusal categories from ranking, denominators and forced heatmap rows', () => {
  const refused = 'Клиент отказался говорить';
  const reference = { labels: { category: { REF: '  КЛИЕНТ  ОТКАЗАЛСЯ ГОВОРИТЬ ' } } };
  const rows = [rated('2026-05-01', 1, 'A'), rated('2026-05-01', 5, 'B'),
    rated('2026-05-01', 1, refused), rated('2026-05-01', 2, 'REF'), rated('2026-05-01', 5, null)];
  assert.deepEqual(rankCategories(rows, 10, reference).map(row => row.key).sort(), ['A', 'B']);
  for (const scale of ['day', 'week', 'month']) {
    const heatmap = buildCategoryHeatmap(rows, { from: '2026-05-01', to: '2026-05-01' }, scale, ['A', 'B', refused, 'REF'], reference);
    assert.deepEqual(heatmap.rows.map(row => row.key), ['A', 'B']);
    const [a, b] = heatmap.rows.map(row => row.cells[0]);
    assert.deepEqual([a.complaints, b.complaints], [1, 1]);
    near(a.share, 0.5); near(b.share, 0.5);
    near(a.sliceVoc, 2.8); near(b.sliceVoc, 2.8);
    near(a.damage, 2.2); near(b.damage, 0);
  }
  assert.deepEqual(CATEGORY_CUT.values(rated('2026-05-01', 1, 'Клиент отказался говорить о продукте'), reference), ['Клиент отказался говорить о продукте']);
  assert.deepEqual(categoryValues(rows[2], reference), [refused], 'other blocks retain the original category projection');
});

test('J-33 an interval containing only refused categories has no DKO denominator', () => {
  const rows = [rated('2026-05-01', 2, 'клиент отказался говорить')];
  assert.deepEqual(rankCategories(rows), []);
  const heatmap = buildCategoryHeatmap(rows, { from: '2026-05-01', to: '2026-05-01' }, 'day', ['A', 'клиент отказался говорить']);
  assert.deepEqual(heatmap.rows.map(row => row.key), ['A']);
  assert.deepEqual(heatmap.rows[0].cells[0], { complaints: 0, share: null, damage: null, sliceVoc: 2 });
  assert.equal(isBlankCell(heatmap, heatmap.rows[0].cells[0]), true);
});

test('J-34 DKO uses its substituted category while other category projections stay unchanged', () => {
  const rows = [
    { ...rated('2026-05-01', 1, 'Исходная A'), dko_category: 'Группа' },
    { ...rated('2026-05-01', 3, 'Исходная B'), dko_category: 'Группа' },
    { ...rated('2026-05-01', 5, 'Исходная C'), dko_category: null },
    { ...rated('2026-05-01', 1, 'Исходная D'), dko_category: 'Клиент отказался говорить' },
    rated('2026-05-01', 5, 'Legacy'),
  ];
  assert.deepEqual(rankCategories(rows).map(row => row.key), ['Группа', 'Legacy']);
  const heatmap = buildCategoryHeatmap(rows, { from: '2026-05-01', to: '2026-05-01' }, 'day', ['Группа', 'Legacy']);
  const cell = heatmap.rows[0].cells[0];
  assert.equal(cell.complaints, 2);
  near(cell.share, 2 / 3);
  near(cell.sliceVoc, 3);
  near(cell.damage, 2);
  assert.deepEqual(categoryValues(rows[0]), ['Исходная A']);
  assert.deepEqual(CATEGORY_CUT.values(rows[2]), [], 'explicit empty substituted group does not fall back');
});

test('ANTI-15 ДКО cell SHOULD count unique complaints of the category, not its VOC (J-06)', () => {
  const [a, b] = categoryHeatmap().rows.map(({ cells }) => cells);

  assert.deepEqual(a.map(({ complaints }) => complaints), [2, 1, 0]);
  assert.deepEqual(b.map(({ complaints }) => complaints), [1, 0, 0]);
  assert.ok(a.every((cell) => !('voc' in cell)), 'VOC категории в ячейке нет');
  assert.deepEqual(a.map(({ sliceVoc }) => sliceVoc), [3.25, 5, 2], 'VOC среза — по всем оценкам интервала');

  const twice = rating({ voc_ccode: 'DUP', appeal_date: '2026-05-01', mark: 1, category: 'A' });
  const deduplicated = buildCategoryHeatmap([twice, { ...twice }], { from: '2026-05-01', to: '2026-05-01' }, 'day', ['A']);
  assert.equal(deduplicated.rows[0].cells[0].complaints, 1, 'оценка с одним voc_ccode — одна жалоба');
  assert.equal(deduplicated.rows[0].cells[0].share, 1);
});

test('ANTI-15 ДКО share SHOULD count only ratings with a category in the interval (R-48)', () => {
  const [a, b] = categoryHeatmap().rows.map(({ cells }) => cells);

  near(a[0].share, 2 / 3);
  near(b[0].share, 1 / 3);
  assert.equal(a[1].share, 1);
  assert.equal(b[1].share, 0);
  assert.equal(a[2].share, null, 'интервал без оценок с категорией — доли нет');
});

test('ANTI-15 ДКО damage SHOULD split the gap 5 − slice VOC by the loss of each category (J-110)', () => {
  const [a, b] = categoryHeatmap().rows.map(({ cells }) => cells);

  near(a[0].damage, (5 - 3.25) * 6 / 7);
  near(b[0].damage, (5 - 3.25) * 1 / 7);
  near(a[0].damage + b[0].damage, 5 - 3.25);
  assert.ok(a[0].damage > b[0].damage, 'positive control: разные потери дают разный урон');
  assert.equal(a[1].damage, 0, 'все жалобы интервала с оценкой 5: потерь нет, деления на ноль нет');
  assert.equal(b[1].damage, 0, 'нет жалоб — нет урона');
  assert.equal(a[2].damage, null);
});

test('J-110 ДКО damage SHOULD NOT count excluded complaints in the loss but keep them in slice VOC', () => {
  const rows = [
    rated('2026-05-01', 1, 'A'),
    rated('2026-05-01', 3, 'B'),
    rated('2026-05-01', 1, 'Не дозвонились'),
    { ...rated('2026-05-01', 1, 'Техническая'), dko_category: null },
    rated('2026-05-01', 5, null),
  ];
  const [a, b] = buildCategoryHeatmap(rows, { from: '2026-05-01', to: '2026-05-01' }, 'day', ['A', 'B']).rows.map(({ cells }) => cells[0]);
  const gap = 5 - 11 / 5;
  near(a.damage, gap * 4 / 6);
  near(b.damage, gap * 2 / 6);
  near(a.damage + b.damage, gap);
});

test('J-110 ДКО damage SHOULD be zero when complaints have no loss even if uncategorised ratings do', () => {
  const rows = [rated('2026-05-01', 5, 'A'), rated('2026-05-01', 1, null)];
  const [cell] = buildCategoryHeatmap(rows, { from: '2026-05-01', to: '2026-05-01' }, 'day', ['A']).rows[0].cells;
  assert.equal(cell.sliceVoc, 3, 'positive control: разрыв до 5 есть');
  assert.equal(cell.damage, 0);
  assert.equal(cell.share, 1);
});

test('J-11 ДКО rows SHOULD be ranked by complaint frequency over the whole period, top ten', () => {
  /* VOC среза 29 / 9: частая мягкая категория уступает редкой тяжёлой, а по (5 − VOC) была бы первой */
  const rows = [
    ...Array.from({ length: 6 }, () => rated('2026-05-01', 3, 'Частая')),
    rated('2026-05-01', 1, 'Тяжёлая'),
    rated('2026-05-02', 5, 'Мягкая'),
    rated('2026-05-02', 5, null),
  ];
  const ranked = rankCategories(rows);

  assert.deepEqual(ranked.map(({ key }) => key), ['Частая', 'Мягкая', 'Тяжёлая']);
  near(ranked[0].damage, 4 / 3);
  assert.equal(ranked[1].damage, 0);
  near(ranked[2].damage, 4 / 9);
  assert.deepEqual(ranked.map(({ complaints }) => complaints), [6, 1, 1]);

  const many = ['К1', 'К2', 'К3', 'К4', 'К5', 'К6'].map((key, index) => rated('2026-05-01', 1 + (index % 4), key));
  assert.equal(rankCategories(many).length, 6);
  assert.deepEqual(rankCategories([rated('2026-05-01', 1, null)]), []);
});

test('ANTI-15 ДКО share and damage highlights SHOULD grow redder with the value and leave zero unlit', () => {
  const heatmap = categoryHeatmap();
  const share = highlightHeatmap(heatmap, HIGHLIGHT_SHARE);
  const damage = highlightHeatmap(heatmap, HIGHLIGHT_DAMAGE);

  assert.deepEqual(share[0].map(({ tone }) => tone), ['bad', 'bad', null]);
  assert.equal(share[0][1].strength, 1, 'доля 100 % — самая красная');
  near(share[0][0].strength, 66.7 / 100);
  assert.ok(share[1][0].strength < share[0][0].strength);

  assert.deepEqual(damage.map((row) => row.map(({ tone }) => tone)), [['bad', null, null], ['bad', null, null]]);
  assert.equal(damage[0][0].strength, 1);
  assert.equal(damage[1][0].value, 0.25);
  assert.ok(damage[1][0].strength < damage[0][0].strength, 'меньший урон светится слабее');
  assert.deepEqual(highlightHeatmap(heatmap, HIGHLIGHT_NONE).flat().map(({ tone }) => tone), Array(6).fill(null));
});

test('ANTI-16 highlight modes SHOULD depend on the cut and fall back to the cut default (R-48, J-38)', () => {
  assert.deepEqual(highlightModes('trigger'), [HIGHLIGHT_PLAN, HIGHLIGHT_DAMAGE, 'influence'], 'J-135: третий режим — «Влияние»');
  assert.deepEqual(highlightModes(CATEGORY_CUT.key), [HIGHLIGHT_FREQUENCY, HIGHLIGHT_SHARE, HIGHLIGHT_DAMAGE]);
  assert.equal(highlightFor(CATEGORY_CUT.key, HIGHLIGHT_PLAN), HIGHLIGHT_SHARE, 'J-502: у категорий негатива умолчание — доля');
  assert.equal(highlightFor('product', HIGHLIGHT_SHARE), HIGHLIGHT_PLAN);
  assert.equal(highlightFor('trigger', HIGHLIGHT_NONE), HIGHLIGHT_PLAN, 'старое «Без подсветки» из памяти блока сбрасывается на «План»');
  assert.equal(highlightFor(CATEGORY_CUT.key, HIGHLIGHT_DAMAGE), HIGHLIGHT_DAMAGE);
  assert.equal(highlightFor('cp', HIGHLIGHT_PLAN), HIGHLIGHT_PLAN);
});

test('J-135 influence SHOULD be the interval VOC minus the VOC without the element, colour by sign, near zero grey', async () => {
  const { HIGHLIGHT_INFLUENCE, INFLUENCE_NEUTRAL, influenceOf } = await import('../site/js/core/antidrivers.js');
  const day = { from: '2026-05-01', to: '2026-05-01' };
  const rows = [
    on('2026-05-01', 1, ['A']),
    on('2026-05-01', 2, ['A', 'B']),
    on('2026-05-01', 5, ['B']),
    on('2026-05-01', 5, ['C']),
    on('2026-05-01', 5, []),
  ];
  const heatmap = buildHeatmap(rows, day, 'day', byOperations, ['A', 'B', 'C']);
  const [a, b, c] = heatmap.rows.map(({ cells }) => cells[0]);
  /* VOC дня 18 / 5 = 3,6. Без A (1 и 2) — 5; без B (2 и 5) — 11 / 3; без C — 13 / 4 */
  assert.ok(Math.abs(a.influence - (3.6 - 5)) < 1e-12, 'без A VOC выше — влияние отрицательное');
  assert.ok(Math.abs(a.vocWithout - 5) < 1e-12);
  assert.ok(Math.abs(b.influence - (3.6 - 11 / 3)) < 1e-12, 'оценка с двумя элементами уходит целиком');
  assert.ok(Math.abs(c.influence - (3.6 - 13 / 4)) < 1e-12, 'без C VOC ниже — влияние положительное');
  assert.deepEqual(influenceOf({ mentions: 3, voc: 4 }, 3, 4), { influence: null, vocWithout: null }, 'все оценки с элементом — сравнивать не с чем');
  assert.deepEqual(influenceOf(undefined, 5, 3.6), { influence: null, vocWithout: null });

  const [[toneA], [toneB], [toneC]] = highlightHeatmap(heatmap, HIGHLIGHT_INFLUENCE);
  assert.equal(toneA.tone, 'bad');
  assert.equal(toneB.tone, 'bad');
  assert.equal(toneC.tone, 'good');
  assert.ok(toneA.strength >= toneB.strength, 'сильнее влияние — сильнее цвет');
  const near = { columns: heatmap.columns, rows: [{ key: 'D', cells: [{ voc: 3.6, mentions: 1, damage: 0, influence: INFLUENCE_NEUTRAL / 2, vocWithout: 3.6 }] }] };
  const [[toneD]] = highlightHeatmap(near, HIGHLIGHT_INFLUENCE);
  assert.deepEqual([toneD.tone, toneD.value], ['neutral', 0], 'около нуля — серым');
});
