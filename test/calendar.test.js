/** R-43 – R-45: тип события по правилу и цвету, серии дней одной строкой, раскатки и аварии канала. */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { eventText, noAnomaliesText, noDayEventsText, renderInsights } = await import('../site/js/blocks/insights.js');
const { calendarEventsOf, insightsOf } = await import('../site/js/state/event-analysis.js');
const {
  GREEN, ORANGE, PURPLE, RED, YELLOW,
  channelEvents, collapseSeries, compactCount, eventType, sortEvents,
} = await import('../site/js/core/calendar.js');
const { DIMENSIONS } = await import('../site/js/core/dimensions.js');
const { formatDayRange } = await import('../site/js/core/format.js');
const { describeAnomaly, isVolumeRise } = await import('../site/js/core/insights.js');
const { createLabels } = await import('../site/js/core/labels.js');
const { customPeriod } = await import('../site/js/core/period.js');
const { createSelector } = await import('../site/js/state/selection.js');

const anomaly = (overrides = {}) => describeAnomaly({
  date: '2026-05-05', channel: 'АБМ', metric: 'voc', dimension: 'channel', key: 'АБМ', value: 3, mean: 4.5, delta: -1.5,
  deviation: -3, direction: 'below', streak: 1, windowValues: 10, ratings: 4, plan: null, planStatus: null, ...overrides,
});

test('R-43 event type SHOULD follow the customer rule with its colour', () => {
  const type = (overrides) => eventType(anomaly(overrides));
  assert.deepEqual(type({ planStatus: 'below' }), { label: 'Снижение VOC ниже плана', color: RED });
  assert.deepEqual(type({ planStatus: 'below', belowPlanDays: 2 }), { label: 'Снижение ниже плана 2\u00a0рабочих дня', color: RED });
  assert.equal(type({ planStatus: 'below', belowPlanDays: 5 }).label, 'Снижение ниже плана 5\u00a0рабочих дней');
  assert.equal(type({ planStatus: 'below', belowPlanDays: 21 }).label, 'Снижение ниже плана 21\u00a0рабочий день');
  assert.deepEqual(type({ planStatus: 'in' }), { label: 'Снижение VOC', color: ORANGE }, 'ниже коридора, но в плане');
  assert.deepEqual(type({ direction: 'above', deviation: 3 }), { label: 'Рост VOC', color: GREEN });
  for (const dimension of ['problem', 'problem_type', 'category']) {
    assert.deepEqual(type({ metric: 'frequency', dimension, direction: 'above', deviation: 3 }), { label: 'Рост жалоб', color: ORANGE }, dimension);
    assert.deepEqual(type({ metric: 'frequency', dimension, direction: 'below', value: 1 }), { label: 'Снижение жалоб', color: GREEN }, dimension);
    assert.deepEqual(type({ metric: 'frequency', dimension, direction: 'below', value: 0 }), { label: 'Снижение жалоб', color: GREEN }, `${dimension}: жалобы пропали`);
  }
  for (const dimension of ['channel', 'segment', 'trigger', 'product', 'os']) {
    assert.deepEqual(type({ metric: 'frequency', dimension, direction: 'below', value: 1 }), { label: 'Снижение кол-ва оценок', color: YELLOW }, dimension);
    assert.deepEqual(type({ metric: 'frequency', dimension, direction: 'below', value: 0 }), { label: 'Снижение кол-ва оценок', color: YELLOW }, `${dimension}: оценки пропали`);
    assert.equal(type({ metric: 'frequency', dimension, direction: 'above', deviation: 3 }), null, `${dimension}: рост числа оценок — не событие (R-51)`);
  }
  assert.deepEqual(eventType({ kind: 'rollout', users: 10000 }), { label: 'Раскатка', color: 'neutral' });
  assert.deepEqual(eventType({ kind: 'incident', effect: 0.12 }), { label: 'Авария', color: 'accident' });
});

test('R-43 rollout users SHOULD read compactly in the tag', () => {
  assert.deepEqual([950, 1000, 2500, 10000, 15000, 1234, 999999, 1500000].map(compactCount),
    ['950', '1k', '2.5k', '10k', '15k', '1.2k', '1M', '1.5M']);
});

const PERIOD = customPeriod('2026-05-01', '2026-05-29');

test('R-44 consecutive working days of one slice, metric and direction SHOULD collapse into one row with the last day values', () => {
  const days = [['2026-05-15', 1, -2], ['2026-05-18', 2, -3], ['2026-05-19', 3, -4]];
  const series = collapseSeries([
    ...days.map(([date, streak, deviation]) => anomaly({ date, streak, deviation, value: 4 - streak })),
    anomaly({ date: '2026-05-19', direction: 'above', deviation: 3 }),
    anomaly({ date: '2026-05-19', dimension: 'segment', key: 'ММБ' }),
  ], PERIOD);

  assert.equal(series.length, 3, 'другое направление и другой разрез — свои строки');
  const [row] = series.filter(({ dimension, direction }) => dimension === 'channel' && direction === 'below');
  assert.deepEqual([row.from, row.date, row.days, row.value, row.deviation], ['2026-05-15', '2026-05-19', ['2026-05-15', '2026-05-18', '2026-05-19'], 1, -4]);
  assert.equal(row.startsBeforePeriod, false);

  const gap = collapseSeries([anomaly({ date: '2026-05-15', streak: 1 }), anomaly({ date: '2026-05-19', streak: 3 })], PERIOD);
  assert.equal(gap.length, 1, 'скрытый день-копия посередине серию не рвёт: начало узнаётся по streak');
  const broken = collapseSeries([anomaly({ date: '2026-05-15', streak: 1 }), anomaly({ date: '2026-05-19', streak: 1 })], PERIOD);
  assert.equal(broken.length, 2, 'positive control: разрыв серии — две строки');

  const early = collapseSeries([anomaly({ date: '2026-05-04', streak: 3 })], PERIOD);
  assert.deepEqual([early[0].from, early[0].days.length, early[0].startsBeforePeriod], ['2026-04-30', 3, true]);
  assert.deepEqual(collapseSeries([anomaly({ date: '2026-04-30', streak: 2 })], PERIOD), [], 'серия целиком до периода не показывается');
});

test('R-44 series text SHOULD show the range, the day count and the plan run without repeating it', async () => {
  const plain = { label: (dimension, key) => key, state: { filters: {} } };
  const members = (critical) => ['2026-05-18', '2026-05-19', '2026-05-20', '2026-05-21'].map((date, index) =>
    anomaly({ date, streak: index + 1, planStatus: critical(index) ? 'below' : 'in' }));

  const [mixed] = collapseSeries(members((index) => index >= 2), PERIOD);
  const mixedText = eventText(mixed, plain);
  assert.equal(mixedText.date, '18.05–21.05.26');
  assert.equal(mixedText.title, 'Снижение ниже плана 2\u00a0рабочих дня', 'тег считает дни ниже плана, а не вне коридора');
  assert.match(mixedText.detail, /4\u00a0рабочих дня подряд/);

  const [critical] = collapseSeries(members(() => true), PERIOD);
  const criticalText = eventText(critical, plain);
  assert.equal(criticalText.title, 'Снижение ниже плана 4\u00a0рабочих дня');
  assert.doesNotMatch(criticalText.detail, /подряд/, 'число дней уже в теге');

  const [orange] = collapseSeries(members(() => false), PERIOD);
  assert.deepEqual([eventText(orange, plain).title, /4\u00a0рабочих дня подряд/.test(eventText(orange, plain).detail)], ['Снижение VOC', true]);
  const [gap] = collapseSeries([anomaly({ date: '2026-05-18', streak: 1, planStatus: 'below' }), anomaly({ date: '2026-05-20', streak: 3, planStatus: 'below' })], PERIOD);
  assert.equal(eventText(gap, plain).title, 'Снижение ниже плана 3 рабочих дня', 'скрытая копия между днями ниже плана счёт не рвёт');
  const { searchInsights } = await import('../site/js/blocks/insights.js');
  assert.deepEqual(searchInsights([gap], '19.05.26', plain), [gap], 'серия находится по любому своему дню');
  const [early] = collapseSeries([anomaly({ date: '2026-05-04', streak: 3 })], PERIOD);
  assert.match(eventText(early, plain).detail, /3\u00a0рабочих дня подряд · началась до периода/);
  assert.equal(formatDayRange('2025-12-30', '2026-01-02'), '30.12.25–02.01.26');
});

test('R-45 rollouts and incidents of the channel or of all channels SHOULD become events within the period', () => {
  const reference = {
    rollouts: [
      { channel: 'АБМ', date: '2026-05-14', users: 10000, feature: 'Новый экран платежей' },
      { channel: null, date: '2026-05-20', users: 950, feature: null },
      { channel: 'НИБ', date: '2026-05-14', users: 5000, feature: null },
      { channel: 'АБМ', date: '2026-06-01', users: 5000, feature: null },
    ],
    incidents: [{ channel: 'АБМ', date: '2026-05-21', effect: 0.12, description: 'Сбой входа' }, { channel: null, date: '2026-05-02', effect: 0.055, description: null }],
  };
  const events = channelEvents(reference, { channel: 'АБМ', period: PERIOD });
  assert.deepEqual(events.map(({ kind, date }) => [kind, date]).sort(), [
    ['incident', '2026-05-02'], ['incident', '2026-05-21'], ['rollout', '2026-05-14'], ['rollout', '2026-05-20'],
  ]);
  const plain = { label: (dimension, key) => key, state: { filters: {} } };
  const text = (kind, date) => eventText(events.find((event) => event.kind === kind && event.date === date), plain);
  assert.deepEqual([text('rollout', '2026-05-14').title, text('rollout', '2026-05-14').detail], ['Раскатка', 'Новый экран платежей · 10 000 пинов']);
  assert.equal(text('rollout', '2026-05-20').detail, 'Фича без названия · 950 пинов · все каналы');
  assert.deepEqual([text('incident', '2026-05-21').title, text('incident', '2026-05-21').detail], ['Авария', 'Затронуто: 12 % пользователей · Канал аварии: АБМ · Сбой входа']);
  assert.equal(text('incident', '2026-05-02').detail, 'Затронуто: 5,5 % пользователей · Канал аварии: все каналы');
  assert.deepEqual(channelEvents({}, { channel: 'АБМ', period: PERIOD }), [], 'без листов событий нет');
});

test('R-45 influence SHOULD put incidents first, then below-plan, negative, positive, rollouts and neutral; chronology newest first', () => {
  const events = [
    anomaly({ metric: 'frequency', direction: 'above', deviation: 9, date: '2026-05-20' }),
    { kind: 'rollout', date: '2026-05-21', days: ['2026-05-21'], users: 950, tone: 'neutral' },
    anomaly({ direction: 'above', deviation: 5, date: '2026-05-19' }),
    anomaly({ deviation: -2, date: '2026-05-18' }),
    anomaly({ planStatus: 'below', deviation: -1.5, date: '2026-05-15' }),
    { kind: 'incident', date: '2026-05-14', days: ['2026-05-14'], effect: 0.1, tone: 'negative', severity: 'critical' },
    { kind: 'incident', date: '2026-05-13', days: ['2026-05-13'], effect: 0.3, tone: 'negative', severity: 'critical' },
  ];
  assert.deepEqual(sortEvents(events, 'influence').map(({ date }) => date),
    ['2026-05-13', '2026-05-14', '2026-05-15', '2026-05-18', '2026-05-19', '2026-05-21', '2026-05-20']);
  assert.deepEqual(sortEvents(events, 'chronology').map(({ date }) => date),
    ['2026-05-21', '2026-05-20', '2026-05-19', '2026-05-18', '2026-05-15', '2026-05-14', '2026-05-13']);
  assert.throws(() => sortEvents([], 'random'), /Режим сортировки/);
});

/* Ровная история апреля и три дня единиц со вторника 05.05: одна серия VOC канала. Дни из одних пятёрок повторены: средние те же, а окну `D-62` хватает оценок */
const HISTORY = ['2026-04-21', '2026-04-22', '2026-04-23', '2026-04-24', '2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30', '2026-05-01', '2026-05-04'];
const DROP = ['2026-05-05', '2026-05-06', '2026-05-07'];
const ROWS = [
  ...HISTORY.flatMap((date, index) => Array.from({ length: index % 2 ? 1 : 25 }, () => [rating({ appeal_date: date, mark: index % 2 ? 4 : 5 }), rating({ appeal_date: date, mark: 5 })]).flat()),
  ...DROP.flatMap((date) => Array.from({ length: 4 }, () => rating({ appeal_date: date, mark: 1 }))),
  rating({ appeal_date: '2026-05-08', mark: 5 }), rating({ appeal_date: '2026-05-08', mark: 4 }),
];
const REFERENCE = {
  plan: [{ channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4.5, max: 5 }],
  rollouts: [{ channel: 'АБМ', date: '2026-05-06', users: 2500, feature: 'Платежи 2.0' }],
  incidents: [{ channel: null, date: '2026-05-06', effect: 0.12, description: null }, { channel: 'НИБ', date: '2026-05-06', effect: 0.5, description: null }],
  insights: [],
};

function contextFor({ focus = null, from = '2026-05-01', filters = {}, reference = REFERENCE, rows = ROWS } = {}) {
  const period = customPeriod(from, '2026-05-08');
  const state = { channel: 'АБМ', filters, focus };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  const calls = [];
  return {
    rows, slice: select().rows, state, period, reference, label: createLabels(reference), select,
    setState: (next) => calls.push(next), calls, minimumEventRatings: 0,
  };
}

function render(options) {
  const block = createBlock({ id: 'insights', title: 'Тест' });
  const context = contextFor(options);
  renderInsights(block, context);
  const rows = block.element.querySelectorAll('.insight-row');
  return { block, context, rows, labels: rows.map((row) => row.attributes['aria-label']) };
}

test('R-44 block SHOULD show a series as one row with its range; the per-day list for the conclusion SHOULD stay per day', () => {
  const vocDays = insightsOf(contextFor()).filter(({ metric, dimension }) => metric === 'voc' && dimension === 'channel');
  assert.deepEqual(vocDays.map(({ date }) => date), [...DROP].reverse(), 'positive control: по дню на строку для вывода и таблицы агента');

  const { labels, rows } = render();
  /* J-50: в общей ленте у тех же дат есть и инцидент — серия снижений берётся по типу */
  const series = labels.filter((text) => text.startsWith('05.05–07.05.26') && /Снижение VOC/.test(text));
  assert.equal(series.length, 1, labels.join('\n'));
  assert.match(series[0], /Снижение VOC ниже плана.*3\u00a0рабочих дня подряд/);
  const row = rows.find((item) => item.attributes['aria-label'] === series[0]);
  assert.equal(row.attributes['data-focus-date'], '2026-05-07', 'клик выбирает последний день серии');
});

test('J-21 a focused series click selects the full detail event; a repeated event click clears it', () => {
  const { rows, labels, context, block } = render({ focus: '2026-05-06' });
  const index = labels.findIndex((text) => text.startsWith('05.05–07.05.26'));
  assert.ok(index >= 0, labels.join('\n'));
  assert.equal(rows[index].attributes['aria-pressed'], 'false', 'J-60: выбранный день не делает строки нажатыми');
  rows[index].dispatch('click');
  assert.equal(context.calls.at(-1).focus, '2026-05-07');
  assert.deepEqual(context.calls.at(-1).detailEvent.days, DROP);
  context.state.detailEvent = context.calls.at(-1).detailEvent;
  renderInsights(block, context);
  const pressed = block.element.querySelectorAll('.insight-row').filter((row) => row.attributes['aria-pressed'] === 'true');
  assert.deepEqual(pressed.map((row) => row.attributes['aria-label'].slice(0, 14)), ['05.05–07.05.26'], 'J-60: нажата только строка события из детализации');
  block.element.querySelectorAll('.insight-row').find((row) => row.attributes['aria-label'].startsWith('05.05–07.05.26')).dispatch('click');
  assert.equal(context.calls.at(-1).focus, null);
  assert.equal(context.calls.at(-1).detailEvent, null);

  const free = render();
  const seriesRow = free.rows.find((item) => item.attributes['aria-label'].startsWith('05.05–07.05.26'));
  seriesRow.dispatch('click');
  assert.equal(free.context.calls.at(-1).focus, '2026-05-07');
});

test('R-44 a series begun before the period SHOULD count its earlier days and say so', () => {
  const { labels } = render({ from: '2026-05-06' });
  const series = labels.find((text) => text.startsWith('05.05–07.05.26'));
  assert.ok(series, labels.join('\n'));
  assert.match(series, /Снижение VOC ниже плана.*3\u00a0рабочих дня подряд/);
  assert.match(series, /началась до периода/);

  const april = { ...REFERENCE, plan: [{ ...REFERENCE.plan[0], period_from: '2026-05-06' }] };
  const mixed = render({ from: '2026-05-06', reference: april, rows: [...ROWS] }).labels.find((text) => text.startsWith('05.05–07.05.26'));
  assert.match(mixed, /Снижение VOC ниже плана/, 'положение относительно плана последнего дня');
  assert.match(mixed, /3\u00a0рабочих дня подряд/);
});

test('R-45 rollouts and incidents of the channel SHOULD be calendar rows unaffected by slice filters; no AI mark in the calendar', () => {
  const { block, context } = render({ filters: { segment: ['ММБ'] } });
  /* J-50: раскатки и аварии — в общей ленте без переключения */
  const labels = block.element.querySelectorAll('.insight-row').map((row) => row.attributes['aria-label']);
  assert.ok(labels.some((text) => /^06\.05\.26\. Раскатка\. Платежи 2\.0/.test(text)), labels.join('\n'));
  assert.ok(labels.some((text) => /^06\.05\.26\. Авария\. Затронуто: 12 % пользователей, Канал аварии: все каналы/.test(text)));
  assert.ok(labels.some((text) => /Затронуто: 50.*Канал аварии: НИБ \(другой канал\)/.test(text)), 'авария другого канала попадает с явной пометкой (J-22)');
  assert.doesNotMatch(readableText(block.element), /Сделано с AI/);
  assert.equal(calendarEventsOf(context).filter(({ kind }) => kind === 'rollout' || kind === 'incident').length, 3);
});

/* Ровный VOC и втрое больше оценок 05.05: из коридора выходит только объём разрезов */
const VOLUME_ROWS = [
  ...HISTORY.flatMap((date) => Array.from({ length: 4 }, () => rating({ appeal_date: date, mark: 5 }))),
  ...Array.from({ length: 12 }, () => rating({ appeal_date: '2026-05-05', mark: 5 })),
];
const QUIET = { plan: [], insights: [] };

test('J-20 a rise in the number of ratings stays in the agent table and out of calendar anomalies', () => {
  const context = contextFor({ from: '2026-05-05', rows: VOLUME_ROWS, reference: QUIET });
  const insights = insightsOf(context);
  assert.ok(insights.length > 0 && insights.every(isVolumeRise), 'positive control: рост объёма найден и попал в дневной список вывода и таблицы агента');
  assert.deepEqual(calendarEventsOf(context), []);
  assert.equal(render({ from: '2026-05-05', rows: VOLUME_ROWS, reference: QUIET }).rows.length, 0);
  const [title, detail] = noAnomaliesText(context);
  assert.equal(title, 'Критических снижений нет');
  assert.match(detail, /VOC не упал значимо/);
  const [, dayDetail] = noDayEventsText({ ...context, state: { ...context.state, focus: '2026-05-05' } });
  assert.match(dayDetail, /^В этот день VOC не упал значимо.*раскаток и аварий нет/);

  const evenRows = [...VOLUME_ROWS.filter(({ appeal_date }) => appeal_date !== '2026-05-05'),
    ...Array.from({ length: 4 }, () => rating({ appeal_date: '2026-05-05', mark: 5 }))];
  const calm = contextFor({ from: '2026-05-05', rows: evenRows, reference: QUIET });
  assert.deepEqual(insightsOf(calm), []);
  assert.match(noAnomaliesText(calm)[1], /^Ни в одном разрезе VOC не упал значимо/);
});

test('J-20 complaint frequency changes remain in the daily analysis and are excluded from calendar anomalies', () => {
  const rows = [...VOLUME_ROWS, rating({ appeal_date: '2026-05-05', mark: 5, problem: 'Выписка', problem_type: 'Ошибка' })];
  const context = contextFor({ from: '2026-05-05', rows, reference: QUIET });
  const events = calendarEventsOf(context);
  assert.ok(insightsOf(context).some(isVolumeRise), 'positive control: рост объёма есть в дневном списке');
  assert.ok(insightsOf(context).some(({ dimension }) => dimension === 'problem'), 'частотность жалоб осталась в таблице агента');
  assert.deepEqual(events, []);
  const { labels } = render({ from: '2026-05-05', rows, reference: QUIET });
  assert.equal(labels.length, 0);
});
