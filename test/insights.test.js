import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ABOVE, BELOW, detectAnomalies } from '../site/js/core/anomalies.js';
import { focusedContext } from '../site/js/state/focus.js';
import { insightText, noAnomaliesText } from '../site/js/blocks/insights.js';
import { insightsOf } from '../site/js/state/event-analysis.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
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
  attachAgentAnswers,
  describeAnomaly,
  isVolumeRise,
  sortInsights,
} from '../site/js/core/insights.js';
import { createLabels } from '../site/js/core/labels.js';
import { customPeriod } from '../site/js/core/period.js';
import { createSelector } from '../site/js/state/selection.js';
import { rating } from './helpers/ratings.js';

const NBSP = ' ';

function anomaly(overrides = {}) {
  return {
    date: '2026-04-24',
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

test('INS-3 influence SHOULD put critical first, then negative, positive, neutral by sigma; chronology SHOULD be newest first', () => {
  const at = (date, deviation, extra = {}) => describeAnomaly(anomaly({ date, deviation, ...extra }));
  const insights = [
    at('2026-04-27', -1.6),
    at('2026-04-24', -4),
    at('2026-04-27', null),
    at('2026-04-24', -1.5, { planStatus: 'below' }),
    at('2026-04-24', 3, { direction: ABOVE }),
  ];
  const frozen = [...insights];

  assert.deepEqual(sortInsights(insights, 'influence').map(({ date, deviation }) => [date, deviation]), [
    ['2026-04-24', -1.5],
    ['2026-04-24', -4],
    ['2026-04-27', -1.6],
    ['2026-04-27', null],
    ['2026-04-24', 3],
  ], 'критическое, затем негатив по силе, ровное окно в конце тона, затем позитив');
  const volume = describeAnomaly(anomaly({ metric: 'frequency', direction: ABOVE, deviation: 30 }));
  const voc = describeAnomaly(anomaly({ direction: ABOVE, deviation: 1.5 }));
  assert.deepEqual(sortInsights([volume, voc], 'influence'), [voc, volume], 'рост числа оценок нейтрален и уступает росту VOC');
  assert.deepEqual(sortInsights(insights, 'chronology').map(({ date, deviation }) => [date, deviation]), [
    ['2026-04-27', -1.6],
    ['2026-04-27', null],
    ['2026-04-24', -4],
    ['2026-04-24', 3],
    ['2026-04-24', -1.5],
  ]);
  assert.deepEqual(insights, frozen, 'исходный массив не меняется');
  assert.throws(() => sortInsights([], 'random'), /Режим сортировки/);
});

const label = createLabels({ labels: { problem: { Выписка: 'Выписка не формируется' } } });
const plain = { label, state: { filters: {} } };

test('INS-4 row text SHOULD say date, rule type, slice and value in the customer wording (R-43)', () => {
  const critical = insightText(describeAnomaly(anomaly({ planStatus: 'below', streak: 3, dayVoc: 4.25, previousDay: '2026-04-23', vocDelta: -0.3 })), plain);
  assert.deepEqual(critical, {
    date: '24.04.26',
    title: 'Снижение VOC ниже плана',
    color: 'negative',
    comment: null,
    detail: `Канал целиком · 3${NBSP}рабочих дня подряд · 4${NBSP}оценки`,
    value: 'VOC 4,25',
    delta: '−0,30',
    deltaTone: 'negative',
    window: 'VOC −0,53 к среднему за 10 рабочих дней',
    sentence: `24.04.26. Снижение VOC ниже плана. Канал целиком, 3${NBSP}рабочих дня подряд, 4${NBSP}оценки. VOC 4,25, −0,30 к 23.04.26; VOC −0,53 к среднему за 10 рабочих дней`,
  });
  const first = insightText(describeAnomaly(anomaly()), plain);
  assert.deepEqual([first.value, first.delta], ['VOC 4,25', null], 'без предыдущего дня дельты нет, а не ноль');
  assert.match(first.sentence, /предыдущего рабочего дня с оценками нет/);
  const spike = insightText(describeAnomaly(anomaly({ metric: 'frequency', dimension: 'problem', key: 'Выписка', direction: ABOVE, deviation: 3, value: 5, vocDelta: 0.44, previousDay: '2026-04-23' })), plain);
  assert.deepEqual([spike.delta, spike.deltaTone], ['+0,44', 'neutral'], 'рост жалоб не красится зелёной дельтой VOC');

  const minor = insightText(describeAnomaly(anomaly({ dimension: 'segment', key: 'ММБ', planStatus: 'in' })), plain);
  assert.deepEqual([minor.title, minor.color], ['Снижение VOC', 'orange']);
  assert.equal(minor.detail, `Сегмент: ММБ · в плане · 4${NBSP}оценки`);

  const problem = insightText(
    describeAnomaly(anomaly({ metric: 'frequency', dimension: 'problem', key: 'Выписка', value: 3, delta: 2.5, deviation: 4.7, direction: ABOVE, ratings: 40 })),
    plain,
  );
  assert.deepEqual([problem.title, problem.detail, problem.value, problem.delta, problem.window], [
    'Рост жалоб',
    `Проблема: Выписка не формируется · 3${NBSP}оценки`,
    'VOC —',
    null,
    'число +2,5 к среднему за 10 рабочих дней',
  ]);

  const filtered = insightText(describeAnomaly(anomaly()), { label, state: { filters: { segment: ['ММБ'], trigger: [] } } });
  assert.match(filtered.detail, /^Весь срез/, 'под фильтрами канальный трек — это весь срез');
  const emptyFilter = insightText(describeAnomaly(anomaly()), { label, state: { filters: { segment: [] } } });
  assert.match(emptyFilter.detail, /^Канал целиком/, 'пустой фильтр ничего не сужает');
});

test('INS-4 every shown subject, direction and severity SHOULD have a title; a volume rise is not shown (R-51)', () => {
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
  const reachable = cases.filter(({ metric, direction, value }) => !(value === 0 && (metric === 'voc' || direction === ABOVE)))
    .filter((insight) => !isVolumeRise(insight));
  assert.ok(cases.some(isVolumeRise), 'positive control: рост объёма в переборе есть');

  for (const insight of reachable.map(describeAnomaly)) {
    const { title } = insightText(insight, plain);
    assert.equal(typeof title, 'string', `${insight.subject}/${insight.direction}/${insight.severity}`);
  }
  assert.equal(insightText(describeAnomaly(anomaly({ metric: 'frequency', value: 0 })), plain).title, 'Снижение кол-ва оценок');
  assert.equal(
    insightText(describeAnomaly(anomaly({ metric: 'frequency', dimension: 'problem', direction: BELOW, deviation: -3, value: 2 })), plain).title,
    'Снижение жалоб',
    'спад жалоб — не пропажа оценок',
  );
  for (const dimension of ['channel', 'segment', 'trigger', 'product', 'os']) {
    assert.ok(isVolumeRise(anomaly({ metric: 'frequency', dimension, direction: ABOVE })), dimension);
    assert.ok(!isVolumeRise(anomaly({ metric: 'frequency', dimension, direction: BELOW })), dimension);
  }
  for (const dimension of ['problem', 'problem_type', 'category']) assert.ok(!isVolumeRise(anomaly({ metric: 'frequency', dimension, direction: ABOVE })), dimension);
  assert.ok(!isVolumeRise(anomaly({ direction: ABOVE })), 'рост VOC — событие');
});

const history = ['2026-04-10', '2026-04-13', '2026-04-14', '2026-04-15', '2026-04-16', '2026-04-17', '2026-04-20', '2026-04-21', '2026-04-22', '2026-04-23'];
const period = customPeriod('2026-04-24', '2026-04-27');
const reference = {
  plan: [
    { channel: 'АБМ', segment: null, period_from: '2026-04-24', period_to: '2026-05-24', min: 4.5, max: 4.9 },
    { channel: 'АБМ', segment: 'ММБ', period_from: '2026-04-24', period_to: '2026-05-24', min: 4.6, max: 5 },
  ],
};

const exportRows = [
  ...history.flatMap((date, index) => [
    rating({ appeal_date: date, mark: index % 2 ? 4 : 5 }),
    rating({ appeal_date: date, mark: 5, segment: 'СБ', operations: ['Выписка'] }),
  ]),
  rating({ appeal_date: '2026-04-24', mark: 1 }),
  rating({ appeal_date: '2026-04-24', mark: 1 }),
  rating({ appeal_date: '2026-04-24', mark: 5, segment: 'СБ', operations: ['Выписка'] }),
  rating({ appeal_date: '2026-04-24', mark: 5, channel: 'НИБ' }),
  rating({ appeal_date: '2026-04-27', mark: 5, channel: 'НИБ' }),
];

function contextFor(filters = {}, rows = exportRows, slicePeriod = period) {
  const state = { channel: 'АБМ', filters, focus: null };
  return {
    rows,
    state,
    period: slicePeriod,
    reference,
    label: createLabels(reference),
    select: createSelector({ rows, state, period: slicePeriod, dimensions: DIMENSIONS, reference }),
    minimumEventRatings: 0,
  };
}

const find = (insights, metric, dimension, date = '2026-04-24') =>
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

test('INS-6 export end SHOULD come from the whole export, so a silent channel shows vanished ratings once', () => {
  const insights = insightsOf(contextFor());
  const vanished = find(insights, 'frequency', 'channel', '2026-04-27');
  assert.equal(vanished.value, 0);
  assert.equal(vanished.severity, VANISHED);
  assert.equal(vanished.tone, NEGATIVE);
  assert.deepEqual(
    insights.filter(({ date }) => date === '2026-04-27').map(({ dimension }) => dimension),
    ['channel'],
    'сегменты и триггеры дня без оценок повторили бы ту же пропажу',
  );
});

test('INS-7 filters SHOULD narrow the slice and pick the plan the metric card would use (D-42)', () => {
  const segment = find(insightsOf(contextFor({ segment: ['ММБ'] })), 'voc', 'channel');
  assert.equal(segment.value, 1, 'под фильтром канальный трек — только ММБ');
  assert.equal(segment.plan.min, 4.5, 'J-14: план канала');

  const narrowed = insightsOf(contextFor({ segment: ['ММБ'] }));
  assert.ok(narrowed.every(({ dimension }) => dimension !== 'segment'), 'единственный сегмент фильтра повторил бы весь срез');
  const derived = insightsOf(contextFor({ trigger: ['Отправка платежа'] }));
  assert.ok(derived.every(({ dimension }) => dimension !== 'segment'), 'триггер есть только у ММБ — сегмент тоже копия среза');
  const pair = insightsOf(contextFor({ segment: ['ММБ', 'СБ'] }));
  assert.ok(find(pair, 'voc', 'segment'), 'два сегмента — разные части среза, обе остаются');

  const trigger = find(insightsOf(contextFor({ trigger: ['Отправка платежа'] })), 'voc', 'channel');
  assert.equal(trigger.plan.min, 4.5, 'J-14: канальный план остаётся под фильтром');
  assert.equal(trigger.severity, CRITICAL);
  const triggers = insightsOf(contextFor({ trigger: ['Отправка платежа'] })).filter(({ dimension }) => dimension === 'trigger');
  assert.ok(triggers.every(({ key }) => key !== 'Отправка платежа'));
});

test('INS-8 repeated renders of one slice SHOULD reuse the computed list, a new slice SHOULD recompute', () => {
  const first = insightsOf(contextFor());
  assert.equal(insightsOf(contextFor()), first);
  const monday = insightsOf(contextFor({}, exportRows, customPeriod('2026-04-27', '2026-04-27')));
  assert.ok(monday.length > 0 && monday.every(({ date }) => date === '2026-04-27'), 'другой период — другой список');
  assert.notEqual(insightsOf(contextFor({ segment: ['СБ'] })), first);
  assert.notEqual(insightsOf(contextFor({}, [...exportRows])), first, 'другая выгрузка — другой кэш');
});

test('INS-9 empty list SHOULD distinguish no ratings, too little history, or a calm period', () => {
  const titleFor = (slicePeriod, rows = exportRows) => noAnomaliesText(contextFor({}, rows, slicePeriod))[0];
  assert.equal(titleFor(customPeriod('2026-04-25', '2026-04-26')), 'Нет оценок в периоде');
  assert.equal(titleFor(customPeriod('2026-04-10', '2026-04-13')), 'Мало истории', 'окно первых дней выгрузки ещё пусто');

  const calm = history.flatMap((date) => [rating({ appeal_date: date, mark: 5 }), rating({ appeal_date: date, mark: 4, segment: 'СБ' })]);
  const calmPeriod = customPeriod('2026-04-22', '2026-04-23');
  assert.deepEqual(insightsOf(contextFor({}, calm, calmPeriod)), []);
  assert.equal(titleFor(calmPeriod, calm), 'Мало истории', 'D-62: два дня есть, а 30 оценок в окне нет');
  const enough = calm.flatMap((row) => [row, ...Array.from({ length: 3 }, () => rating({ appeal_date: row.appeal_date, mark: row.mark, segment: row.segment }))]);
  assert.equal(titleFor(calmPeriod, enough), 'Критических снижений нет', 'positive control: при 30 оценках окно уже оценено');
});

test('INS-10 focused antidrivers SHOULD compare the day with the working days of its band, not the same day last month (D-50)', () => {
  const context = contextFor();
  const focused = focusedContext({ ...context, state: { ...context.state, focus: '2026-04-27' } });

  assert.deepEqual([focused.period.from, focused.period.to], ['2026-04-27', '2026-04-27']);
  assert.deepEqual([focused.previousPeriod.from, focused.previousPeriod.to], ['2026-04-13', '2026-04-24']);
  assert.ok(focused.previousSlice.length > 0);
  assert.ok(focused.previousSlice.every(({ appeal_date: date, channel }) => channel === 'АБМ' && date >= '2026-04-13' && date <= '2026-04-24'));

  const saturday = [...exportRows, rating({ appeal_date: '2026-04-18', mark: 1 })];
  const withWeekend = focusedContext({ ...contextFor({}, saturday), state: { channel: 'АБМ', filters: {}, focus: '2026-04-27' } });
  assert.equal(withWeekend.previousSlice.length, focused.previousSlice.length, 'выходные в окно не входят');
  assert.equal(focusedContext(context), context, 'без выбранной даты контекст не меняется');

  const atStart = focusedContext({ ...context, state: { ...context.state, focus: history[0] } });
  assert.deepEqual([atStart.previousSlice, atStart.previousPeriod], [[], null], 'до начала выгрузки сравнивать не с чем');
  const early = focusedContext({ ...context, state: { ...context.state, focus: history[2] } });
  assert.equal(early.previousPeriod.from, history[0], 'окно не уходит раньше первой оценки выгрузки');
});

test('INS-11 a product of one trigger and a category of one problem SHOULD not repeat the narrower row', () => {
  const single = {
    ...reference,
    operations: { АБМ: { 'Отправка платежа': { kp: 'Платежи', product: 'Платёжное поручение' }, Выписка: { kp: 'Выписки', product: 'Выписки' } } },
  };
  const rows = [
    ...exportRows,
    ...history.map((date) => rating({ appeal_date: date, mark: 5, segment: 'СБ', operations: ['Выписка'], problem_type: 'Ошибка', problem: 'Выписка не формируется' })),
  ];
  const context = { ...contextFor({}, rows), reference: single };
  const raw = detectAnomalies({ rows: rows.filter(({ channel }) => channel === 'АБМ'), reference: single, period, channel: 'АБМ', dataEnd: '2026-04-27' });
  const insights = insightsOf(context);

  assert.ok(raw.some(({ dimension, duplicateOf }) => dimension === 'product' && duplicateOf), 'в ядре строки продукта есть, помечены копией');
  assert.ok(insights.every(({ duplicateOf }) => !duplicateOf), 'блок копии не показывает');
  assert.ok(insights.every(({ dimension }) => dimension !== 'product'), 'каждый продукт состоит из одного триггера');
  assert.ok(insights.some(({ dimension }) => dimension === 'problem'));
  assert.ok(insights.every(({ dimension }) => dimension !== 'problem_type'), 'категория из одной проблемы');

  const mixed = [...rows, ...[1, 2, 3].map(() => rating({ appeal_date: '2026-04-24', mark: 2, problem_type: 'Ошибка', problem: 'Другая' }))];
  const categories = insightsOf({ ...contextFor({}, mixed), reference: single }).filter(({ dimension }) => dimension === 'problem_type');
  assert.ok(categories.some(({ date }) => date === '2026-04-24'), 'категория из двух проблем — своя строка');
});

test('INS-12 vanished slices SHOULD stay visible when the whole-slice row stays inside its wide band', () => {
  const rows = [
    ...history.flatMap((date) => [1, 2, 3, 4, 5].map(() => rating({ appeal_date: date, mark: 5 }))),
    ...[50, 60].flatMap((count, index) => Array.from({ length: count }, () => rating({ appeal_date: history[8 + index], mark: 5, segment: 'СБ', operations: ['Выписка'] }))),
    rating({ appeal_date: '2026-04-27', mark: 5, channel: 'НИБ' }),
  ];
  const insights = insightsOf(contextFor({}, rows));
  const onFriday = insights.filter(({ date }) => date === '2026-04-24');

  assert.equal(find(insights, 'frequency', 'channel'), undefined, 'весь срез остался в широком коридоре');
  assert.ok(onFriday.some(({ dimension, key, severity }) => dimension === 'segment' && key === 'ММБ' && severity === VANISHED), 'пропажа ММБ видна');
});

const answer = (overrides = {}) => ({
  date: '2026-04-24', channel: 'АБМ', metric: 'voc', dimension: 'channel', item: 'Мобильный банк', value: 4.25,
  comment: 'Просели платежи', importance: 'high', ...overrides,
});
const bankLabel = createLabels({ labels: { channel: { АБМ: 'Мобильный банк' } } });

test('INS-13 agent answer SHOULD attach by table key, label and value, and nothing else (D-51)', () => {
  const insights = [describeAnomaly(anomaly({ value: 4.2512 }))];
  const [attached] = attachAgentAnswers(insights, [answer()], bankLabel);
  assert.deepEqual([attached.comment, attached.importance], ['Просели платежи', 'high'], 'значение сравнивается с округлением таблицы');

  for (const [overrides, why] of [
    [{ value: 4.26 }, 'ответ на другие числа'],
    [{ item: 'АБМ' }, 'item — подпись, а не код'],
    [{ date: '2026-04-27' }, 'другой день'],
    [{ metric: 'frequency' }, 'другая метрика'],
    [{ comment: null }, 'без комментария ответу нечем заменить правило'],
  ]) {
    const [untouched] = attachAgentAnswers(insights, [answer(overrides)], bankLabel);
    assert.deepEqual([untouched.comment, untouched.importance], [undefined, undefined], why);
  }
  assert.equal(attachAgentAnswers(insights, undefined, bankLabel), insights, 'без листа insights — комментарий правила');

  const frequency = [describeAnomaly(anomaly({ metric: 'frequency', dimension: 'problem', key: 'Выписка', value: 3, direction: ABOVE }))];
  const answered = attachAgentAnswers(frequency, [answer({ metric: 'frequency', dimension: 'problem', item: 'Выписка', value: 3 })], bankLabel);
  assert.equal(answered[0].comment, 'Просели платежи');
});

test('INS-14 conclusion order SHOULD follow agent importance first, unrated above low; the row text SHOULD not carry the comment (D-51, R-43)', () => {
  const rated = (importance, extra = {}) => ({ ...describeAnomaly(anomaly(extra)), importance, comment: importance && 'вывод' });
  const order = sortInsights([
    rated('low', { planStatus: 'below' }),
    rated(undefined, { planStatus: 'below' }),
    rated('medium', { deviation: -1.5 }),
    rated('high', { deviation: -1.5, direction: ABOVE }),
  ], 'influence');
  assert.deepEqual(order.map(({ importance }) => importance ?? 'none'), ['high', 'medium', 'none', 'low']);

  const text = insightText(rated('high'), plain);
  assert.deepEqual([text.title, text.comment], ['Снижение VOC', 'вывод'], 'тип — по правилу; комментарий остаётся только «Главному выводу»');
  assert.doesNotMatch(text.sentence, /вывод|AI/, 'имя строки календаря без комментария агента');
});

test('INS-15 block SHOULD use agent answers only without filters: they were given on unfiltered numbers', () => {
  const channel = find(insightsOf(contextFor()), 'voc', 'channel');
  const withAnswers = { ...reference, insights: [answer({ item: 'АБМ', value: channel.value })] };
  const plainContext = { ...contextFor(), reference: withAnswers, label: createLabels(withAnswers) };
  const fresh = (filters) => insightsOf({ ...plainContext, rows: [...exportRows], state: { channel: 'АБМ', filters, focus: null }, select: createSelector({ rows: exportRows, state: { channel: 'АБМ', filters }, period, dimensions: DIMENSIONS, reference: withAnswers }) });

  assert.equal(find(fresh({}), 'voc', 'channel').comment, 'Просели платежи');
  const both = find(fresh({ segment: ['ММБ', 'СБ'] }), 'voc', 'channel');
  assert.equal(both.value, channel.value, 'фильтр на оба сегмента не меняет чисел');
  assert.equal(both.comment, undefined, 'но ответ давался без фильтра');
});

test('R-25 events SHOULD drop slices with fewer ratings in the period than the threshold', async () => {
  const { MIN_EVENT_RATINGS, measureEvents } = await import('../site/js/core/anomalies.js');
  assert.equal(MIN_EVENT_RATINGS, 100);
  const rows = Array.from({ length: 5 }, (_, index) => rating({ voc_ccode: `S${index}`, appeal_date: '2026-04-27', segment: 'СБ', mark: 4 }));
  const event = { ...anomaly({ dimension: 'segment', key: 'СБ', date: '2026-04-27' }) };
  const slicePeriod = customPeriod('2026-04-24', '2026-05-24');
  assert.deepEqual(measureEvents({ anomalies: [event], rows, period: slicePeriod, minimumRatings: 6 }), []);
  assert.equal(measureEvents({ anomalies: [event], rows, period: slicePeriod, minimumRatings: 5 }).length, 1, 'positive control: ровно на пороге событие остаётся');
  assert.deepEqual(measureEvents({ anomalies: [event], rows, period: customPeriod('2026-05-25', '2026-06-23'), minimumRatings: 1 }), [], 'считаются оценки периода, а не всей истории');
});

test('R-27 event SHOULD carry the day VOC of its slice and the delta to the previous working day with ratings', async () => {
  const { measureEvents } = await import('../site/js/core/anomalies.js');
  const at = (id, date, mark, segment = 'ММБ') => rating({ voc_ccode: id, appeal_date: date, segment, mark });
  const rows = [
    at('A', '2026-04-24', 5), at('B', '2026-04-24', 5),
    at('W', '2026-04-25', 1),
    at('C', '2026-04-27', 3), at('D', '2026-04-27', 4),
    at('E', '2026-04-27', 1, 'СБ'),
  ];
  const [event] = measureEvents({ anomalies: [anomaly({ dimension: 'segment', key: 'ММБ', date: '2026-04-27' })], rows, period: customPeriod('2026-04-24', '2026-05-24'), minimumRatings: 0 });
  assert.equal(event.dayVoc, 3.5, 'только оценки своего разреза');
  assert.equal(event.previousDay, '2026-04-24', 'суббота с оценками — не рабочий день');
  assert.equal(event.vocDelta, -1.5);
  const [first] = measureEvents({ anomalies: [anomaly({ dimension: 'segment', key: 'ММБ', date: '2026-04-24' })], rows, period: customPeriod('2026-04-24', '2026-05-24'), minimumRatings: 0 });
  assert.deepEqual([first.previousDay, first.vocDelta], [null, null]);
});

test('J-93 повтор VOC_CCODE не расходится со значением события: dayVoc, дельта и оценки периода — по одной оценке на код', async () => {
  const { calendarAnomalies } = await import('../site/js/core/calendar-analysis.js');
  const fives = (appeal_date, length, id) => Array.from({ length }, (_, index) => rating({ voc_ccode: `${id}-${index}`, appeal_date, mark: 5, operations: ['A'] }));
  const repeated = (appeal_date, id, mark) => Array.from({ length: 30 }, (_, index) => rating({ voc_ccode: `${id}-${index}`, appeal_date, mark, operations: ['A'] }));
  const rows = [
    ...fives('2026-04-27', 75, 'W1'), ...fives('2026-04-28', 75, 'W2'),
    ...repeated('2026-04-29', 'R', 2), ...repeated('2026-04-29', 'R', 5),
  ];
  const events = calendarAnomalies({ rows, reference: null, period: customPeriod('2026-04-24', '2026-05-24'), channel: 'АБМ', minimumRatings: 0 });
  /* Правка к 1.4.20: статистическое снижение — у триггеров, продуктов и ОС; у канала и сегмента — правило плана */
  const event = events.find(({ dimension }) => dimension === 'trigger');
  assert.ok(event, 'positive control: снижение найдено');
  assert.equal(events.some(({ dimension }) => dimension === 'channel' || dimension === 'segment'), false, 'канал и сегмент статистикой не проверяются');
  assert.deepEqual([event.value, event.ratings, event.dayVoc], [2, 30, 2], 'показанный VOC дня — тот же, по которому принято решение');
  assert.equal(event.periodRatings, 180, '150 + 30, а не 210 строк');
  assert.equal(event.vocDelta, 2 - 5);
});

test('J-93 порог оценок периода и прошлый день считаются без повторов кода', async () => {
  const { measureEvents } = await import('../site/js/core/anomalies.js');
  const at = (id, date, mark) => rating({ voc_ccode: id, appeal_date: date, segment: 'ММБ', mark });
  const rows = [at('A', '2026-04-24', 5), at('A', '2026-04-24', 1), at('B', '2026-04-27', 3), at('B', '2026-04-27', 5)];
  const event = anomaly({ dimension: 'segment', key: 'ММБ', date: '2026-04-27' });
  const period = customPeriod('2026-04-24', '2026-05-24');
  assert.deepEqual(measureEvents({ anomalies: [event], rows, period, minimumRatings: 3 }), [], 'четыре строки, два кода — порог 3 не пройден');
  const [measured] = measureEvents({ anomalies: [event], rows, period, minimumRatings: 2 });
  assert.equal(measured.periodRatings, 2, 'positive control: на пороге событие остаётся');
  assert.deepEqual([measured.dayVoc, measured.vocDelta], [3, -2], 'первая запись кода побеждает и в дне события, и в прошлом дне');
});

test('R-26 search SHOULD find events by slice code, label and words regardless of case and ё', async () => {
  const { searchInsights } = await import('../site/js/blocks/insights.js');
  const labels = createLabels({ labels: { segment: { ММБ: 'Малый и микробизнес' } } });
  const context = { label: labels, state: { filters: {} } };
  const events = [
    describeAnomaly(anomaly({ dimension: 'segment', key: 'ММБ' })),
    describeAnomaly(anomaly({ dimension: 'trigger', key: 'Отправка платежа' })),
    { ...describeAnomaly(anomaly()), comment: 'Просели платежи' },
  ];
  const keys = (query) => searchInsights(events, query, context).map(({ dimension }) => dimension);
  assert.deepEqual(keys('ммб'), ['segment']);
  assert.deepEqual(keys('микробизнес'), ['segment']);
  assert.deepEqual(keys('ПЛАТЕЖА'), ['trigger']);
  assert.deepEqual(keys('платежи'), [], 'комментарий агента в календаре не показывается и не ищется (R-43)');
  assert.deepEqual(keys('отправка ёще'), [], 'каждое слово запроса обязано найтись');
  assert.equal(searchInsights(events, '  ', context).length, 3, 'пустой запрос ничего не прячет');
});
