import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as calendar from '../site/js/core/calendar.js';
import { detectAnomalies } from '../site/js/core/anomalies.js';
import { rating } from './helpers/ratings.js';

const plan = (min = 4.7, from = '2026-01-01', to = '2026-12-31') =>
  ({ channel: 'АБМ', segment: null, period_from: from, period_to: to, min, max: 4.9 });
const reference = { plan: [plan()] };
const period = { from: '2026-05-01', to: '2026-05-31' };
const rowsFor = (days, mark = 4, operations = ['A']) => days.map((appeal_date) => rating({ appeal_date, mark, operations }));
/* Объём снят: эти тесты — о других правилах; объём инцидента проверяет свой тест */
const args = (rows, extra = {}) => ({ rows, reference, period, channel: 'АБМ', minimumRatings: 0, minDayRatings: 0, minRatings: 0, ...extra });

test('J-20 weekends use the preceding ten calendar dates; weekdays retain working-day windows', async () => {
  const { calendarAnomalies } = await import('../site/js/core/calendar-analysis.js');
  // Старые низкие будни вне календарного окна должны влиять только на рабочее окно.
  // 01.05 — праздник, 11.05 — перенос праздника 09.05 с субботы (ст. 112 ТК): оба — дни отдыха.
  const many = (days, mark) => Array.from({ length: 20 }, () => rowsFor(days, mark)).flat();
  const rows = [
    ...many(['2026-04-24', '2026-04-27', '2026-04-28'], 1),
    ...many(['2026-04-30', '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-05-08'], 5),
    ...many(['2026-05-09', '2026-05-12'], 4),
  ];
  const events = calendarAnomalies(args(rows));
  const weekend = events.find((event) => event.date === '2026-05-09');
  assert.ok(weekend, 'субботнее снижение найдено');
  assert.equal(weekend.windowValues, 9, 'отсутствующая дата окна не заменяется более старым значением');
  assert.equal(weekend.mean, 5);
  assert.equal(weekend.windowKind, 'calendar');
  assert.deepEqual(weekend.days, ['2026-05-09']);
  assert.ok(!events.some((event) => event.date === '2026-05-12'), 'низкие будни расширяют рабочее окно вторника: праздники 01.05 и 11.05 его не сдвигают');
  assert.ok(detectAnomalies(args(rows)).every(({ date }) => date !== '2026-05-09'), 'старый контракт таблицы по-прежнему исключает выходные');
  assert.ok(events.every(({ metric, direction }) => metric === 'voc' && direction === 'below'));
});

test('праздник в будни — день отдыха: в окно рабочих дней не входит, сам сравнивается с календарными днями', async () => {
  const { calendarAnomalies } = await import('../site/js/core/calendar-analysis.js');
  const many = (days, mark, count = 20) => Array.from({ length: count }, () => rowsFor(days, mark)).flat();
  const weekdays = ['2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-05-08', '2026-05-12', '2026-05-13'];
  /* 11.05 — перенесённый праздник: несколько оценок, все низкие */
  const holiday = many(['2026-05-11'], 2, 3);
  const rows = [...many(weekdays, 5), ...holiday, ...many(['2026-05-14'], 3)];
  const events = calendarAnomalies(args(rows));
  const day = events.find(({ date }) => date === '2026-05-14');
  assert.ok(day, 'positive control: снижение четверга найдено');
  assert.equal(day.windowKind, 'working');
  assert.equal(day.mean, 5, 'низкий праздник не входит в рабочее окно четверга');
  assert.equal(day.windowValues, 7);
  const rest = events.find(({ date }) => date === '2026-05-11');
  assert.ok(rest, 'праздник проверяется сам');
  assert.equal(rest.windowKind, 'calendar', 'окно праздника — календарные дни, как у выходного');

  /* Серия рабочих дней через праздник не рвётся: пт 08.05 и вт 12.05 — соседние рабочие дни */
  const before = many(['2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30', '2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07'], 5);
  const series = calendarAnomalies(args([...before, ...many(['2026-05-08', '2026-05-12'], 2)]))
    .filter(({ windowKind }) => windowKind === 'working');
  assert.equal(series.length, 1, 'одна строка серии');
  assert.deepEqual(series[0].days, ['2026-05-08', '2026-05-12'], 'праздник 11.05 не входит в дни серии');
});

test('D-62 календарь не считает снижением одну четвёрку, а таблица агента сохраняет коридор D-47', async () => {
  const { calendarAnomalies } = await import('../site/js/core/calendar-analysis.js');
  const days = ['2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-05-08'];
  const fives = Array.from({ length: 10 }, () => rowsFor(days, 5)).flat();
  const target = '2026-05-11';
  const quiet = [...fives, ...Array.from({ length: 33 }, () => rating({ appeal_date: target, mark: 5, operations: ['A'] })), rating({ appeal_date: target, mark: 4, operations: ['A'] })];
  assert.deepEqual(calendarAnomalies(args(quiet)), [], 'одна четвёрка на 34 оценки');
  assert.ok(detectAnomalies(args(quiet)).some(({ date, metric, direction }) => date === target && metric === 'voc' && direction === 'below'), 'D-47 по-прежнему видит выход из коридора');

  const fell = [...fives, ...Array.from({ length: 30 }, () => rating({ appeal_date: target, mark: 2, operations: ['A'] }))];
  const events = calendarAnomalies(args(fell));
  assert.ok(events.some(({ date }) => date === target), 'positive control: настоящее падение осталось');
  assert.ok(events.every(({ low, high }) => low === undefined && high === undefined), 'границ коридора у события нет');
});

test('D-62 повтор кода считается как в breakdown: одна оценка на разрез, первая запись побеждает', async () => {
  const { calendarAnomalies } = await import('../site/js/core/calendar-analysis.js');
  const days = ['2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-05-08'];
  const fives = Array.from({ length: 10 }, () => rowsFor(days, 5)).flat();
  const first = Array.from({ length: 30 }, (_, index) => rating({ appeal_date: '2026-05-11', mark: 2, operations: ['A'], voc_ccode: `DUP-${index}` }));
  const repeat = first.map((row) => ({ ...row, mark: 5 }));
  const [event] = calendarAnomalies(args([...fives, ...first, ...repeat])).filter(({ date }) => date === '2026-05-11');
  assert.ok(event, 'первая запись — двойка: снижение есть');
  assert.equal(event.value, 2);
  assert.equal(event.ratings, 30);
});

test('J-20 incidents require >0.05 below the daily plan for at least three working days', async () => {
  const { detectIncidents } = await import('../site/js/core/calendar-analysis.js');
  const days = ['2026-05-14', '2026-05-15', '2026-05-18'];
  assert.equal(detectIncidents(args(rowsFor(days))).length, 1, 'выходные не рвут серию');
  const [event] = detectIncidents(args(rowsFor([...days, '2026-05-16'], 4)));
  assert.deepEqual(event.days, days, 'суббота не считается днём инцидента');
  assert.equal(event.streak, 3);
  assert.deepEqual([event.from, event.date], [days[0], days.at(-1)]);
  assert.equal(detectIncidents(args(rowsFor(days), { reference: { plan: [plan(4.05)] } })).length, 0, 'ровно 0.05 недостаточно');
  assert.equal(detectIncidents(args(rowsFor(days), { reference: { plan: [plan(4.0501)] } })).length, 1, 'сравнение до округления');
  assert.equal(detectIncidents(args(rowsFor(days.slice(0, 2)))).length, 0, 'два рабочих дня недостаточно');
  assert.equal(detectIncidents(args(rowsFor(['2026-05-13', '2026-05-15', '2026-05-18']))).length, 0, 'пустой рабочий четверг обрывает серию');
  assert.equal(detectIncidents(args([...rowsFor(days), ...rowsFor(['2026-05-15', '2026-05-15', '2026-05-15'], 5)] )).length, 0, 'восстановление среднего дневного VOC рвёт серию');
  assert.equal(detectIncidents(args(rowsFor(days), { reference: { plan: [plan(4.7, '2026-05-15')] } })).length, 0, 'отсутствие плана разрывает серию');
  /* 11.05 — перенос праздника 09.05 с субботы: день отдыха серию не рвёт и в неё не входит, даже с высоким VOC */
  const across = ['2026-05-07', '2026-05-08', '2026-05-12'];
  const [holiday] = detectIncidents(args([...rowsFor(across), ...rowsFor(['2026-05-11'], 5)]));
  assert.ok(holiday, 'праздник не рвёт серию');
  assert.deepEqual(holiday.days, across, 'праздник не день инцидента');
});

test('J-286 incident volume: a day counts from 5 trigger ratings, a series from 30', async () => {
  const { detectIncidents, INCIDENT_MIN_DAY_RATINGS, INCIDENT_MIN_RATINGS } = await import('../site/js/core/calendar-analysis.js');
  const days = ['2026-05-14', '2026-05-15', '2026-05-18'];
  const volume = { minDayRatings: INCIDENT_MIN_DAY_RATINGS, minRatings: INCIDENT_MIN_RATINGS };
  const times = (count, list) => Array.from({ length: count }, () => rowsFor(list)).flat();
  const [event] = detectIncidents(args(times(10, days), volume));
  assert.ok(event, 'positive control: 10 оценок в день, 30 за серию — инцидент');
  assert.deepEqual([event.seriesRatings, event.seriesVoc, event.ratings], [30, 4, 10], 'серия — все её оценки; ratings — последний день');
  assert.ok(Math.abs(event.seriesGap - 0.7) < 1e-9, 'отрыв серии от нижней границы плана 4,7');
  assert.equal(detectIncidents(args(times(9, days), volume)).length, 0, '27 оценок за серию — мало');
  const thin = [...times(14, ['2026-05-14', '2026-05-18']), ...times(4, ['2026-05-15'])];
  assert.equal(detectIncidents(args(thin, volume)).length, 0, 'день из 4 оценок не входит в серию и рвёт её');
  /* Рвёт, а не пропускается: 3 дня + тонкий день + 3 дня — две серии, а не одна из шести дней */
  const week = ['2026-05-18', '2026-05-19', '2026-05-20'];
  const next = ['2026-05-22', '2026-05-25', '2026-05-26'];
  const split = detectIncidents(args([...times(10, [...week, ...next]), ...times(4, ['2026-05-21'])], volume));
  assert.deepEqual(split.map(({ days: run }) => run).sort(), [week, next]);
  assert.deepEqual(event.seriesByDay.map(({ ratings }) => ratings), [10, 10, 10]);
});

test('incident top15 is fixed by the whole channel export, unique ratings, independent of period, filters and daily order', async () => {
  const { detectIncidents } = await import('../site/js/core/calendar-analysis.js');
  const days = ['2026-05-04', '2026-05-05', '2026-05-06'];
  const rows = Array.from({ length: 16 }, (_, i) => rowsFor(days, 4, [`T${String(i).padStart(2, '0')}`])).flat();
  /* Апрельская история продвигает T15 и T01–T03 в топ: топ — по всей выгрузке, а не по периоду. Из равных по 3 оценки T13 — последний по ключу */
  rows.push(...rowsFor(['2026-04-01', '2026-04-02', '2026-04-03'], 5, ['T15']));
  rows.push(...Array.from({ length: 12 }, () => rating({ appeal_date: '2026-05-09', mark: 5, operations: ['T14', 'T14'] })));
  rows.push(...Array.from({ length: 3 }, (_, i) => rating({ appeal_date: '2026-04-10', mark: 5, operations: [`T${String(i + 1).padStart(2, '0')}`] })));
  const keys = (events) => events.map(({ key }) => key).sort();
  const events = detectIncidents(args(rows));
  assert.equal(events.length, 15);
  assert.ok(events.some(({ key }) => key === 'T15') && !events.some(({ key }) => key === 'T13'), 'история продвигает T15, вытесняя T13');
  assert.equal(events.find(({ key }) => key === 'T14').totalRatings, 15, 'повтор операции не удваивает частотность');
  assert.deepEqual(keys(detectIncidents(args([...rows].reverse()))), keys(events));
  /* Срез под фильтром — без T15: в топе он остаётся, но в срезе серий у него нет; T13 в топ не возвращается */
  const sliced = rows.filter(({ operations }) => !operations.includes('T15'));
  assert.deepEqual(keys(detectIncidents(args(sliced, { allRows: rows }))), keys(events).filter((key) => key !== 'T15'), 'фильтр шапки не меняет топ');
  const otherChannel = rows.map((row) => ({ ...row }));
  otherChannel.push(...Array.from({ length: 50 }, () => rating({ appeal_date: '2026-05-04', channel: 'НИБ', operations: ['T13'] })));
  assert.deepEqual(keys(detectIncidents(args(rows, { allRows: otherChannel }))), keys(events), 'оценки другого канала в топ не входят');
});

test('J-20 incident series preserve their start before the period and use each day plan', async () => {
  const { detectIncidents } = await import('../site/js/core/calendar-analysis.js');
  const rows = rowsFor(['2026-04-28', '2026-04-29', '2026-04-30', '2026-05-01', '2026-05-04']);
  const [event] = detectIncidents(args(rows));
  assert.equal(event.streak, 4, '01.05 — праздник: не входит в серию');
  assert.ok(!event.days.includes('2026-05-01'));
  assert.equal(event.startsBeforePeriod, true);
  const changed = { plan: [plan(4.7, '2026-04-01', '2026-04-30'), plan(4, '2026-05-01')] };
  assert.deepEqual(detectIncidents(args(rows, { reference: changed })), [], 'новый план восстанавливает майские дни');
  assert.deepEqual(detectIncidents(args(rows, { period: { from: '2026-05-05', to: '2026-05-10' } })), [], 'завершённая до периода серия не показывается');
});

test('J-20 chronology is default; incidents sort by duration then end date', () => {
  const events = [
    { kind: 'sustained-incident', key: 'A', date: '2026-05-20', streak: 3 },
    { kind: 'sustained-incident', key: 'B', date: '2026-05-18', streak: 6 },
    { kind: 'sustained-incident', key: 'C', date: '2026-05-21', streak: 3 },
  ];
  assert.deepEqual(calendar.sortEvents(events).map(({ key }) => key), ['C', 'A', 'B']);
  assert.deepEqual(calendar.sortEvents(events, 'duration').map(({ key }) => key), ['B', 'C', 'A']);
});

test('правка к 1.4.20: «Снижение ниже плана» — день канала ниже коридора на ≥ 0,05 при 30+ оценках; сегменты — нет', async () => {
  const { detectPlanDrops, PLAN_DROP_GAP, PLAN_DROP_MIN_RATINGS } = await import('../site/js/core/calendar-analysis.js');
  assert.deepEqual([PLAN_DROP_GAP, PLAN_DROP_MIN_RATINGS], [0.05, 30]);
  /* День из n оценок со средним VOC: k пятёрок и n−k четвёрок → VOC = 4 + k/n */
  const day = (appeal_date, n, k, segment = 'ММБ') => Array.from({ length: n }, (_, index) => rating({ appeal_date, segment, mark: index < k ? 5 : 4 }));
  const run = (rows, extra = {}) => detectPlanDrops({ rows, reference, period, channel: 'АБМ', ...extra });
  const keys = (events) => events.map(({ dimension, key, date }) => `${dimension}:${key}:${date}`).sort();
  /* План 4,70–4,90: 4,60 — ниже на 0,10; 4,66 — на 0,04 (мало); 4,65 — ровно 0,05 (берётся) */
  const [low] = run(day('2026-05-11', 50, 30));
  assert.ok(low, 'positive control: 4,60 при 50 оценках — снижение ниже плана');
  assert.deepEqual([low.kind, low.rule, low.planStatus, low.dimension, low.ratings], ['anomaly', 'plan', 'below', 'channel', 50]);
  assert.ok(Math.abs(low.planGap - 0.1) < 1e-9 && Math.abs(low.delta + 0.1) < 1e-9);
  assert.equal(calendar.eventType(low).label, 'Снижение VOC ниже плана', 'тег — тот же, что у статистического снижения ниже плана');
  assert.deepEqual(run(day('2026-05-11', 50, 33)), [], '4,66 — ниже всего на 0,04');
  assert.equal(run(day('2026-05-11', 40, 26)).length, 1, '4,65 — ровно 0,05: только канал, сегмент по плану не проверяется');
  assert.deepEqual(run(day('2026-05-11', 29, 10)), [], '29 оценок — мало, каким бы низким ни был VOC');
  /* Сегмент ниже коридора канала, канал в коридоре: 40 оценок ММБ по 4,50 и 60 оценок СБ по 5 → канал 4,80 */
  const mixed = [...day('2026-05-12', 40, 20, 'ММБ'), ...day('2026-05-12', 60, 60, 'СБ')];
  assert.deepEqual(run(mixed), [], 'сегмент ниже коридора канала — события нет: план ведётся на канал');
  assert.deepEqual(keys(run(day('2026-05-16', 50, 10))), ['channel:АБМ:2026-05-16'], 'выходной тоже проверяется: правило по дню, без окна');
  assert.deepEqual(run(day('2026-05-11', 50, 10), { reference: { plan: [] } }), [], 'без плана — событий нет');
  assert.deepEqual(run(day('2026-04-20', 50, 10)), [], 'день вне периода не берётся');
});

test('#248: дни канала ниже плана подряд — одна серия; день без оценок её не рвёт, день в плане — рвёт', async () => {
  const { detectPlanDrops } = await import('../site/js/core/calendar-analysis.js');
  const { insightText } = await import('../site/js/blocks/insights.js');
  const day = (appeal_date, n, k) => Array.from({ length: n }, (_, index) => rating({ appeal_date, mark: index < k ? 5 : 4 }));
  const run = (rows) => detectPlanDrops({ rows, reference, period, channel: 'АБМ' });
  /* План 4,70–4,90. 11.05 — 4,60; 12.05 без оценок; 13.05 — 4,50 (минимум); 14.05 — 4,64; 15.05 в плане; 18.05 — 4,60 */
  const rows = [...day('2026-05-11', 50, 30), ...day('2026-05-13', 40, 20), ...day('2026-05-14', 50, 32),
    ...day('2026-05-15', 50, 40), ...day('2026-05-18', 50, 30)];
  const events = run(rows);
  assert.equal(events.length, 2, 'positive control: серия до дня в плане и отдельный день после него');
  const series = events.find(({ from }) => from === '2026-05-11');
  assert.deepEqual([series.from, series.date, series.streak, series.ratings], ['2026-05-11', '2026-05-14', 3, 140]);
  assert.deepEqual(series.days, ['2026-05-11', '2026-05-12', '2026-05-13', '2026-05-14'], 'день без оценок внутри серии — точки полосы соединены');
  assert.deepEqual(series.seriesByDay.map(({ date }) => date), ['2026-05-11', '2026-05-13', '2026-05-14']);
  assert.ok(Math.abs(series.value - 4.5) < 1e-9 && Math.abs(series.delta + 0.2) < 1e-9, 'VOC серии — минимальный дневной, отрыв — его');
  assert.equal(calendar.eventType(series).label, 'Снижение VOC ниже плана · 3\u00a0дн');
  const text = insightText(series, { label: (_, key) => key, state: { filters: {} } });
  assert.match(text.date, /11\.05.*14\.05/, 'в ленте — диапазон дат серии');
  assert.match(text.value, /4,50/);
  assert.doesNotMatch(text.detail, /подряд/, 'число дней уже в теге');
  const single = events.find(({ from }) => from === '2026-05-18');
  assert.deepEqual([single.streak, calendar.eventType(single).label], [1, 'Снижение VOC ниже плана'], 'день в плане рвёт серию');
  /* Серия, начавшаяся до периода, видна, если кончается в нём */
  const [early] = run([...day('2026-04-30', 50, 30), ...day('2026-05-04', 50, 30)]);
  assert.deepEqual([early.from, early.date, early.startsBeforePeriod], ['2026-04-30', '2026-05-04', true]);
});

test('правка к 1.4.20: статистическое «Крит. снижение» — у сегментов, триггеров, продуктов и ОС, не у канала', async () => {
  const { calendarAnomalies } = await import('../site/js/core/calendar-analysis.js');
  const days = ['2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30', '2026-05-01', '2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-05-08'];
  const fives = days.flatMap((appeal_date) => Array.from({ length: 10 }, () => rating({ appeal_date, mark: 5, operations: ['A'] })));
  const drop = Array.from({ length: 30 }, () => rating({ appeal_date: '2026-05-11', mark: 2, operations: ['A'] }));
  const events = calendarAnomalies(args([...fives, ...drop]));
  /* Один сегмент и один триггер на всех оценках: копии схлопываются в старший разрез — сегмент (distinctAnomalies) */
  assert.ok(events.some(({ dimension }) => dimension === 'segment' || dimension === 'trigger'), 'positive control: статистическое снижение есть');
  assert.equal(events.some(({ dimension }) => dimension === 'channel'), false, 'у канала — правило плана, не статистика');
});
