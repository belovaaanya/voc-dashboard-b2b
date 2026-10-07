import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ABOVE, BELOW } from '../site/js/anomalies.js';
import { insightText, insightsOf } from '../site/js/blocks/insights.js';
import { DIMENSIONS } from '../site/js/dimensions.js';
import {
  COMPLAINT_SUBJECT,
  CRITICAL,
  MINOR,
  NEGATIVE,
  NEUTRAL,
  POSITIVE,
  SHARP,
  UNMEASURED,
  VANISHED,
  VOC_SUBJECT,
  VOLUME_SUBJECT,
  describeAnomaly,
  previousDateForFocus,
  sortInsights,
} from '../site/js/insights.js';
import { createLabels } from '../site/js/labels.js';
import { customPeriod } from '../site/js/period.js';
import { createSelector } from '../site/js/selection.js';
import { rating } from './helpers/ratings.js';

const NBSP = ' ';

function anomaly(overrides = {}) {
  return {
    date: '2026-05-01',
    channel: 'АБМ',
    metric: 'voc',
    dimension: 'channel',
    key: 'АБМ',
    value: 4.25,
    mean: 4.78,
    delta: -0.53,
    deviation: -1.5,
    direction: BELOW,
    streak: 1,
    windowValues: 10,
    ratings: 4,
    plan: null,
    planStatus: null,
    ...overrides,
  };
}

test('INS-1 severity SHOULD be critical below plan, vanished at zero, else by sigma with 2σ inclusive', () => {
  const severity = (overrides) => describeAnomaly(anomaly(overrides)).severity;

  assert.equal(severity({ planStatus: 'below', deviation: -1.5 }), CRITICAL, 'ниже плана — критично при любой силе');
  assert.equal(severity({ planStatus: 'in', deviation: -1.5 }), MINOR);
  assert.equal(severity({ deviation: -2 }), SHARP, 'граница 2σ включительно');
  assert.equal(severity({ deviation: -1.99 }), MINOR);
  assert.equal(severity({ deviation: null }), UNMEASURED, 'ровное окно — силу не назвать');
  assert.equal(severity({ direction: ABOVE, deviation: 1.5, planStatus: 'below' }), MINOR, 'рост VOC не критичен даже ниже плана');
  assert.equal(severity({ metric: 'frequency', value: 0, deviation: -3 }), VANISHED);
  assert.equal(severity({ metric: 'frequency', value: 2, deviation: -3 }), SHARP);
});

test('INS-2 tone SHOULD read VOC by sign, slice volume as loss-only and complaints inverted', () => {
  const outcome = (metric, dimension, direction) => {
    const { subject, tone } = describeAnomaly(anomaly({ metric, dimension, direction }));
    return [subject, tone];
  };

  assert.deepEqual(outcome('voc', 'trigger', BELOW), [VOC_SUBJECT, NEGATIVE]);
  assert.deepEqual(outcome('voc', 'trigger', ABOVE), [VOC_SUBJECT, POSITIVE]);
  for (const dimension of ['channel', 'segment', 'trigger', 'product']) {
    assert.deepEqual(outcome('frequency', dimension, BELOW), [VOLUME_SUBJECT, NEGATIVE], `${dimension}: оценки пропадают`);
    assert.deepEqual(outcome('frequency', dimension, ABOVE), [VOLUME_SUBJECT, NEUTRAL], dimension);
  }
  for (const dimension of ['problem_type', 'problem']) {
    assert.deepEqual(outcome('frequency', dimension, ABOVE), [COMPLAINT_SUBJECT, NEGATIVE], dimension);
    assert.deepEqual(outcome('frequency', dimension, BELOW), [COMPLAINT_SUBJECT, POSITIVE], dimension);
  }
});

test('INS-3 influence SHOULD put critical first, then sigma, flat windows last; chronology SHOULD be newest first', () => {
  const at = (date, deviation, extra = {}) => describeAnomaly(anomaly({ date, deviation, ...extra }));
  const insights = [
    at('2026-05-04', -1.6),
    at('2026-05-01', -4),
    at('2026-05-04', null),
    at('2026-05-01', -1.5, { planStatus: 'below' }),
    at('2026-05-01', 3, { direction: ABOVE }),
  ];
  const frozen = [...insights];

  assert.deepEqual(sortInsights(insights, 'influence').map(({ date, deviation }) => [date, deviation]), [
    ['2026-05-01', -1.5],
    ['2026-05-01', -4],
    ['2026-05-01', 3],
    ['2026-05-04', -1.6],
    ['2026-05-04', null],
  ]);
  assert.deepEqual(sortInsights(insights, 'chronology').map(({ date, deviation }) => [date, deviation]), [
    ['2026-05-04', -1.6],
    ['2026-05-04', null],
    ['2026-05-01', -4],
    ['2026-05-01', 3],
    ['2026-05-01', -1.5],
  ]);
  assert.deepEqual(insights, frozen, 'исходный массив не меняется');
  assert.throws(() => sortInsights([], 'random'), /Режим сортировки/);
});

const label = createLabels({ labels: { problem: { Выписка: 'Выписка не формируется' } } });

test('INS-4 row text SHOULD say date, comment, slice and value in the customer wording', () => {
  const critical = insightText(describeAnomaly(anomaly({ planStatus: 'below', streak: 3 })), label, false);
  assert.deepEqual(critical, {
    title: 'Критическое снижение ниже плана',
    detail: `Канал целиком · 3 рабочих дня подряд · 4${NBSP}оценки`,
    value: 'VOC 4,25',
    delta: '-0,53',
    sentence: `01.05.26. Критическое снижение ниже плана. Канал целиком, 3 рабочих дня подряд, 4${NBSP}оценки. VOC 4,25, -0,53 к среднему за 10 рабочих дней`,
  });

  const minor = insightText(describeAnomaly(anomaly({ dimension: 'segment', key: 'ММБ', planStatus: 'in' })), label, false);
  assert.equal(minor.title, 'Незначительное снижение');
  assert.equal(minor.detail, `Сегмент: ММБ · в плане · 4${NBSP}оценки`);

  const problem = insightText(
    describeAnomaly(anomaly({ metric: 'frequency', dimension: 'problem', key: 'Выписка', value: 3, delta: 2.5, deviation: 4.7, direction: ABOVE, ratings: 40 })),
    label,
    false,
  );
  assert.deepEqual([problem.title, problem.detail, problem.value, problem.delta], [
    'Резкий рост негатива',
    'Проблема: Выписка не формируется',
    `3${NBSP}оценки`,
    '+2,5',
  ]);

  const filtered = insightText(describeAnomaly(anomaly()), label, true);
  assert.match(filtered.detail, /^Весь срез/, 'под фильтрами канальный трек — это весь срез');
});

test('INS-4 every reachable subject, direction and severity SHOULD have a title', () => {
  const cases = [];
  for (const [metric, dimension] of [['voc', 'channel'], ['frequency', 'segment'], ['frequency', 'problem']]) {
    for (const direction of [BELOW, ABOVE]) {
      for (const deviation of [null, -1.5, -3, 1.5, 3]) {
        for (const planStatus of [null, 'below', 'in', 'above']) {
          for (const value of [0, 2]) cases.push(anomaly({ metric, dimension, direction, deviation, planStatus, value }));
        }
      }
    }
  }
  const reachable = cases.filter(({ metric, direction, value }) => !(value === 0 && (metric === 'voc' || direction === ABOVE)));

  for (const insight of reachable.map(describeAnomaly)) {
    const { title } = insightText(insight, label, false);
    assert.equal(typeof title, 'string', `${insight.subject}/${insight.direction}/${insight.severity}`);
  }
  assert.equal(insightText(describeAnomaly(anomaly({ metric: 'frequency', value: 0 })), label, false).title, 'Оценки пропали');
});

test('INS-5 focused comparison SHOULD use the same ordinal day as the insight', () => {
  const may = { from: '2026-05-01', to: '2026-05-31' };
  const april = { from: '2026-04-01', to: '2026-04-30' };
  assert.equal(previousDateForFocus('2026-05-21', may, april), '2026-04-21');
  assert.equal(previousDateForFocus('2026-05-31', may, april), null);
  assert.equal(previousDateForFocus('2026-06-01', { from: '2026-05-01', to: '2026-05-02' }, { from: '2026-04-01', to: '2026-04-02' }), null);
});

const history = ['2026-04-17', '2026-04-20', '2026-04-21', '2026-04-22', '2026-04-23', '2026-04-24', '2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30'];
const period = customPeriod('2026-05-01', '2026-05-04');
const reference = {
  plan: [
    { channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4.5, max: 4.9 },
    { channel: 'АБМ', segment: 'ММБ', period_from: '2026-05-01', period_to: '2026-05-31', min: 4.6, max: 5 },
  ],
};

const exportRows = [
  ...history.flatMap((date, index) => [
    rating({ appeal_date: date, mark: index % 2 ? 4 : 5 }),
    rating({ appeal_date: date, mark: 5, segment: 'СБ', operations: ['Выписка'] }),
  ]),
  rating({ appeal_date: '2026-05-01', mark: 1 }),
  rating({ appeal_date: '2026-05-01', mark: 1 }),
  rating({ appeal_date: '2026-05-01', mark: 5, segment: 'СБ', operations: ['Выписка'] }),
  rating({ appeal_date: '2026-05-01', mark: 5, channel: 'НИБ' }),
  rating({ appeal_date: '2026-05-04', mark: 5, channel: 'НИБ' }),
];

function contextFor(filters = {}, rows = exportRows) {
  const state = { channel: 'АБМ', filters, focus: null };
  return {
    rows,
    state,
    period,
    reference,
    label: createLabels(reference),
    select: createSelector({ rows, state, period, dimensions: DIMENSIONS, reference }),
  };
}

const find = (insights, metric, dimension, date = '2026-05-01') =>
  insights.find((insight) => insight.metric === metric && insight.dimension === dimension && insight.date === date);

test('INS-6 block SHOULD take the window from working days before the period and keep to the channel', () => {
  const insights = insightsOf(contextFor());
  const channel = find(insights, 'voc', 'channel');

  assert.equal(channel.windowValues, 10, 'окно лежит в апреле, до начала периода');
  assert.equal(channel.value, 7 / 3, 'оценки другого канала не попали');
  assert.equal(channel.severity, CRITICAL);
  assert.equal(channel.plan.min, 4.5);
  assert.ok(insights.every((insight) => insight.channel === 'АБМ' && insight.date >= period.from));
});

test('INS-6 export end SHOULD come from the whole export, so a silent channel shows vanished ratings', () => {
  const vanished = find(insightsOf(contextFor()), 'frequency', 'channel', '2026-05-04');
  assert.equal(vanished.value, 0);
  assert.equal(vanished.severity, VANISHED);
  assert.equal(vanished.tone, NEGATIVE);
});

test('INS-7 filters SHOULD narrow the slice and pick the plan the metric card would use (D-42)', () => {
  const segment = find(insightsOf(contextFor({ segment: ['ММБ'] })), 'voc', 'channel');
  assert.equal(segment.value, 1, 'под фильтром канальный трек — только ММБ');
  assert.equal(segment.plan.min, 4.6, 'план сегмента, а не канала');

  const narrowed = insightsOf(contextFor({ segment: ['ММБ'] }));
  assert.ok(narrowed.every(({ dimension }) => dimension !== 'segment'), 'единственный сегмент фильтра повторил бы весь срез');
  const pair = insightsOf(contextFor({ segment: ['ММБ', 'СБ'] }));
  assert.ok(find(pair, 'voc', 'segment'), 'два сегмента — разные части среза, обе остаются');

  const trigger = find(insightsOf(contextFor({ trigger: ['Отправка платежа'] })), 'voc', 'channel');
  assert.equal(trigger.plan, null, 'канальный план к срезу по триггеру не относится');
  assert.notEqual(trigger.severity, CRITICAL);
  const triggers = insightsOf(contextFor({ trigger: ['Отправка платежа'] })).filter(({ dimension }) => dimension === 'trigger');
  assert.ok(triggers.every(({ key }) => key !== 'Отправка платежа'));
});

test('INS-8 repeated renders of one slice SHOULD reuse the computed list, a new slice SHOULD recompute', () => {
  const first = insightsOf(contextFor());
  assert.equal(insightsOf(contextFor()), first);
  assert.notEqual(insightsOf(contextFor({ segment: ['СБ'] })), first);
  assert.notEqual(insightsOf(contextFor({}, [...exportRows])), first, 'другая выгрузка — другой кэш');
});
