/** «Подбор инцидентов»: правила, периоды, ссылка и карточка — docs/blocks-incident-rules.md */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { detectIncidents } from '../site/js/core/calendar-analysis.js';
import { shiftDay } from '../site/js/core/dates.js';
import {
  DECLINE_RULE, DROP_RULE, NO_PLAN, PLAN_RULE, SERIES_RULE, SHORT_HISTORY, SPARSE_SLICES,
  RULE_PARAMS, countIncidents, cutsFor, evaluateRule, incidentMembers, normalizeRules, paramRange, profileValues, ruleHistory, rulesFromText, rulesToText, snapParam,
} from '../site/js/core/incident-rules.js';
import { declineOf, declineRuns, declineVerdictsAcross } from '../site/js/core/long-decline.js';
import { readState, toSearch } from '../site/js/state/url-state.js';

const CHANNEL = 'АБМ';
const reference = { plan: [{ channel: CHANNEL, segment: null, period_from: '2026-01-01', period_to: '2026-12-31', min: 4.8, max: 4.9 }], operations: [], labels: [] };
/* `low` из 100 оценок — единицы, остальные пятёрки: VOC = 5 − 0,04 · low */
const dayRows = (date, low, { size = 100, operation = 'Платёж' } = {}) => Array.from({ length: size }, (_, index) => rating({
  appeal_date: date, channel: CHANNEL, operations: [operation], mark: index < (low * size) / 100 ? 1 : 5,
}));
/* 01.06.2026 — понедельник; в недели с 01.06 и 22.06 праздников в будни нет */
const days = (lows, from = '2026-06-01') => lows.flatMap((low, index) => (low === null ? [] : dayRows(shiftDay(from, index), low)));
const historyOf = (channelRows, cut = 'channel', ref = reference) => ruleHistory({ channelRows, reference: ref, channel: CHANNEL, cut });
const eventsOf = (rule, rules, history) => evaluateRule(rule, rules, history).events;

test('IR-1 ниже плана: дни подряд — один инцидент, порог включительно, восстановление начинает новый', () => {
  const history = historyOf(days([3, 8, 8, 3, 8]));
  const events = eventsOf(PLAN_RULE, { planGap: 0.12 }, history);
  assert.deepEqual(events.map(({ from, to, length }) => [from, to, length]), [['2026-06-05', '2026-06-05', 1], ['2026-06-02', '2026-06-03', 2]]);
  assert.equal(eventsOf(PLAN_RULE, { planGap: 0.13 }, history).length, 0, 'порог выше отрыва — инцидентов нет');
  assert.ok(Math.abs(events[0].voc - 4.68) < 1e-9 && Math.abs(events[0].gap - 0.12) < 1e-9);
});

test('IR-2 N дней подряд: выходные серию не рвут, рабочий день без оценок рвёт, срабатывает на N-й день', () => {
  const history = historyOf(days([3, 3, 3, 8, 8, 0, 0, 8, 3]));
  const [event] = eventsOf(SERIES_RULE, { seriesDays: 3 }, history);
  assert.deepEqual([event.from, event.to, event.firedAt], ['2026-06-04', '2026-06-08', '2026-06-08']);
  assert.equal(eventsOf(SERIES_RULE, { seriesDays: 4 }, history).length, 0);
  const gap = historyOf(days([8, 8, null, 8, 8]));
  assert.equal(eventsOf(SERIES_RULE, { seriesDays: 3 }, gap).length, 0, 'без среды серии 2 и 2');
});

test('IR-3 малый день не участвует, серия без 30 оценок — не инцидент', () => {
  const small = historyOf(dayRows('2026-06-01', 20, { size: 20 }));
  assert.equal(eventsOf(PLAN_RULE, { planRatings: 5 }, small).length, 0);
  const pair = historyOf([...dayRows('2026-06-01', 20, { size: 20 }), ...dayRows('2026-06-02', 20, { size: 20 })]);
  assert.equal(eventsOf(PLAN_RULE, { planRatings: 5 }, pair)[0].firedAt, '2026-06-02', 'объём набрался на второй день');
  assert.equal(eventsOf(PLAN_RULE, { planRatings: 25 }, pair).length, 0);
});

test('IR-4 пороги по умолчанию на триггерах — те же серии, что у «Инцидента» календаря', () => {
  const rows = ['А', 'Б', 'В'].flatMap((operation, shift) => Array.from({ length: 60 }, (_, index) => index)
    .flatMap((index) => dayRows(shiftDay('2026-03-02', index), (index * 7 + shift * 5) % 23 < 12 ? 9 : 2, { operation, size: 50 })));
  const calendar = detectIncidents({ rows, reference, channel: CHANNEL, period: { from: '2026-03-01', to: '2026-12-31' } });
  const own = eventsOf(SERIES_RULE, {}, historyOf(rows, 'trigger'));
  const id = (key, from, to) => `${key} ${from} ${to}`;
  assert.ok(calendar.length > 3, 'positive control: серии в наборе есть');
  assert.deepEqual(own.map((event) => id(event.key, event.from, event.to)).sort(), calendar.map((event) => id(event.key, event.from, event.date)).sort());
});

test('IR-5 снижение к своему уровню: порог — доля среднего окна, план не нужен', () => {
  const steady = Array.from({ length: 19 }, (_, index) => 2 + (index % 2));
  const history = historyOf(days([...steady, 2, 2, 12]), 'channel', { plan: [], operations: [], labels: [] });
  const events = eventsOf(DROP_RULE, { dropShare: 2 }, history);
  assert.deepEqual(events.map(({ from }) => from), ['2026-06-22']);
  assert.equal(eventsOf(DROP_RULE, { dropShare: 10 }, history).length, 0, 'падение около 8 % порог 10 % не проходит');
  assert.equal(eventsOf(DROP_RULE, { dropShare: 2, dropDays: 2 }, history).length, 0);
});

/* Повторяемый шум недель без Math.random */
const noise = (index) => 0.02 * Math.sin(index * 12.9898) + 0.01 * Math.cos(index * 4.1414);
const weeks = (count, shape) => Array.from({ length: count }, (_, index) => ({ n: 500, mean: 4.8 + noise(index) - shape(index) }));

test('IR-6 затяжное снижение: плавный спуск ловится, ровный ряд, рост и одна плохая неделя — нет', () => {
  const fires = (series) => declineVerdictsAcross([series], { weeks: 26, minDecline: 0.05 })[0].some((verdict) => verdict?.declining);
  assert.equal(fires(weeks(26, (index) => (0.1 * index) / 25)), true);
  assert.equal(fires(weeks(40, () => 0)), false);
  assert.equal(fires(weeks(40, (index) => -(0.1 * index) / 39)), false);
  assert.equal(fires(weeks(40, (index) => (index === 38 ? 0.4 : 0))), false);
});

test('IR-6a затяжное снижение: разброс, возврат к началу и ранний провал', () => {
  const declining = (series, minDecline = 0.05) => declineVerdictsAcross([series], { weeks: 26, minDecline })[0].at(-1).declining;
  const noisy = weeks(26, (index) => (0.1 * index) / 25 + 8 * noise(index * 3 + 1));
  assert.ok(declineOf(noisy).decline >= 0.05, 'линия опустилась достаточно');
  assert.equal(declining(noisy), false, 'но спуск не отличить от разброса');
  const returned = weeks(26, (index) => (index < 4 ? 0.2 : (0.18 * (index - 4)) / 21));
  assert.ok(declineOf(returned.slice(4)).decline > 0.1);
  assert.equal(declineOf(returned).lower, false, 'конец окна не ниже начала');
  const brokenStart = weeks(26, (index) => (0.1 * index) / 25 + (index === 2 ? 0.6 : 0));
  assert.equal(declining(brokenStart), true, 'одна плохая неделя в начале не прячет спуск');
});

test('IR-7 затяжное снижение: недели с малым объёмом не участвуют, дырявое окно не оценивается', () => {
  const series = weeks(26, (index) => (0.1 * index) / 25);
  assert.ok(declineOf(series));
  assert.equal(declineOf(series.map((week, index) => (index % 3 ? week : { ...week, n: 29 }))), null);
  assert.equal(declineOf(series.map((week, index) => (index % 3 ? week : null))), null);
});

test('IR-8 тревоги с коротким перерывом — одно затяжное снижение, с длинным — два', () => {
  const verdicts = (...alarms) => Array.from({ length: 12 }, (_, index) => ({ declining: alarms.includes(index) }));
  assert.deepEqual(declineRuns(verdicts(1, 2, 6)), [{ first: 1, last: 6 }]);
  assert.deepEqual(declineRuns(verdicts(1, 2, 7)), [{ first: 1, last: 2 }, { first: 7, last: 7 }]);
});

test('IR-9 инцидент стоит в одном периоде, сумма столбцов равна числу инцидентов на любом шаге', () => {
  const history = historyOf(Array.from({ length: 120 }, (_, index) => index).flatMap((index) => dayRows(shiftDay('2026-03-02', index), index % 9 < 3 ? 9 : 2)));
  for (const step of ['week', 'month', 'quarter']) {
    const { events, buckets } = evaluateRule(PLAN_RULE, { step }, history);
    assert.ok(events.length > 5);
    assert.equal(buckets.reduce((total, { count }) => total + count, 0), events.length, step);
  }
});

test('IR-10 «посчитать нельзя» — причина, а не ноль; до накопления окна столбец не проверен', () => {
  const rows = Array.from({ length: 7 * 14 }, (_, index) => dayRows(shiftDay('2026-03-02', index), 2, { size: 10 })).flat();
  const noPlan = { plan: [], operations: [], labels: [] };
  assert.equal(evaluateRule(PLAN_RULE, {}, historyOf(rows, 'channel', noPlan)).unavailable, NO_PLAN);
  const thin = Array.from({ length: 7 * 14 }, (_, index) => dayRows(shiftDay('2026-03-02', index), 0, { size: 2 })).flat();
  assert.equal(evaluateRule(DECLINE_RULE, { declineWeeks: 13 }, historyOf(thin)).unavailable, SPARSE_SLICES, '14 оценок в неделю — тренд не проверялся');
  assert.equal(evaluateRule(DECLINE_RULE, { declineWeeks: 26 }, historyOf(rows)).unavailable, SHORT_HISTORY);
  const { buckets } = evaluateRule(DECLINE_RULE, { declineWeeks: 13 }, historyOf(rows));
  assert.deepEqual(buckets.map(({ checked }) => checked), [false, false, true, true], '13-я неделя кончается 31.05');
  assert.equal(historyOf([]), null);
});

/* Будний день канала: низкие оценки — только у одной версии одного триггера */
const mixedDay = (date, badVersion) => Array.from({ length: 120 }, (_, index) => {
  const bad = index < 30;
  return rating({
    appeal_date: date, channel: CHANNEL, segment: index % 2 ? 'ММБ' : 'СБ', device_os: bad ? 'and' : 'ios', app_version: bad ? badVersion : '7.0',
    operations: [bad ? 'Платёж' : 'Выписка'], mark: bad && index % 3 ? 2 : 5,
  });
});

test('IR-10a разрезы «ОС» и «Версии» — только у мобильного канала, версии — с ОС и от 100 оценок', () => {
  const rows = [...mixedDay('2026-06-01', '5.1'), ...mixedDay('2026-06-02', '5.1'), ...mixedDay('2026-06-03', '5.1'), ...mixedDay('2026-06-04', '5.1'), ...mixedDay('2026-06-05', '5.2')];
  assert.deepEqual(cutsFor(rows, CHANNEL), ['channel', 'segment', 'trigger', 'os', 'version']);
  assert.deepEqual(cutsFor(rows.map((row) => ({ ...row, channel: 'НИБ' })), 'НИБ'), ['channel', 'segment', 'trigger']);
  assert.deepEqual(cutsFor(days([2]), CHANNEL), ['channel', 'segment', 'trigger'], 'в выгрузке нет ОС и версий');
  assert.deepEqual(historyOf(rows, 'os').series.map(({ key }) => key), ['Android', 'iOS']);
  assert.deepEqual(historyOf(rows, 'version').series.map(({ key }) => key), ['iOS 7.0', 'Android 5.1'], 'у Android 5.2 только 30 оценок');
  assert.deepEqual(eventsOf(SERIES_RULE, {}, historyOf(rows, 'version')).map(({ key, from, to }) => [key, from, to]), [['Android 5.1', '2026-06-01', '2026-06-04']]);
});

test('IR-10b состав инцидента: кто тянул вниз в его дни, без своего разреза и без тех, кто не ниже уровня', () => {
  const history = historyOf([...mixedDay('2026-06-01', '5.1'), ...mixedDay('2026-06-02', '5.1'), ...mixedDay('2026-06-03', '9.9')]);
  const [event] = eventsOf(PLAN_RULE, {}, history);
  const members = Object.fromEntries(incidentMembers(event, history).map(({ cut, members: list }) => [cut, list]));
  assert.deepEqual(Object.keys(members), ['segment', 'trigger', 'os', 'version']);
  assert.deepEqual(members.trigger.map(({ key }) => key), ['Платёж'], '«Выписка» — одни пятёрки');
  assert.deepEqual(members.version.map(({ key, ratings }) => [key, ratings]), [['Android 5.1', 60], ['Android 9.9', 30]]);
  const spread = members.trigger[0].drag - event.gap;
  assert.ok(Math.abs(spread - (90 / 120) * (5 - event.voc - event.gap)) < 1e-9, 'вклады всех триггеров в сумме дают отрыв');
  const byTrigger = historyOf([...mixedDay('2026-06-01', '5.1')], 'trigger');
  const [own] = eventsOf(PLAN_RULE, { planRatings: 5 }, byTrigger);
  assert.equal(own.key, 'Платёж');
  assert.deepEqual(incidentMembers(own, byTrigger).map(({ cut }) => cut), ['segment', 'os', 'version']);
});

/* Каждая неделя — 5 будней по `size` оценок; `lowOf(неделя)` — доля единиц в процентах */
const weeklyRows = (count, lowOf, { size = 40, from = '2026-01-12', ...overrides } = {}) => Array.from({ length: count * 5 }, (_, index) => {
  const week = Math.floor(index / 5);
  const low = Math.round((size * lowOf(week)) / 100);
  return Array.from({ length: size }, (_item, at) => rating({ appeal_date: shiftDay(from, week * 7 + (index % 5)), channel: CHANNEL, mark: at < low ? 1 : 5, ...overrides }));
}).flat();

test('IR-13 затяжное снижение целиком: отрыв и оценки — за показанные даты, срабатывает на первой тревоге', () => {
  const rows = weeklyRows(40, (week) => 2.5 + (week * 20) / 39);
  const history = historyOf(rows);
  assert.equal(history.weeks.length, 40, 'воскресенье без оценок последнюю неделю не отнимает');
  const [event, ...others] = eventsOf(DECLINE_RULE, {}, history);
  assert.equal(others.length, 0);
  assert.deepEqual([event.from, event.to, event.firedAt], ['2026-01-12', history.to, shiftDay('2026-01-12', 25 * 7 + 6)]);
  assert.equal(event.length, 40);
  assert.equal(event.ratings, rows.length);
  assert.ok(Math.abs(event.gap - 0.8) < 0.06, `весь спуск 0,8, а не последнее окно: ${event.gap}`);
  assert.ok(Math.abs(event.voc - 4.1) < 0.06);
  assert.deepEqual([event.days[0], event.days.length], [shiftDay('2026-01-12', 36 * 7), 28], 'состав — по последним 4 неделям');
  const { events, buckets } = evaluateRule(DECLINE_RULE, { step: 'week' }, history);
  assert.equal(buckets.reduce((total, { count }) => total + count, 0), events.length);
});

test('IR-14 оборванные крайние недели в тренд не входят', () => {
  const rows = weeklyRows(5, () => 5);
  const cut = rows.filter(({ appeal_date: date }) => date >= '2026-01-14' && date <= '2026-02-12');
  assert.deepEqual(historyOf(cut).weeks.map(({ from }) => from), ['2026-01-19', '2026-01-26', '2026-02-02']);
});

test('IR-15 вероятность затяжного снижения: на шуме без тренда — около заявленного 1 %, поправка на разрезы строже', () => {
  let state = 5;
  const random = () => { state = (state * 48271) % 2147483647; return state / 2147483647; };
  const gauss = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  const series = (slope = 0) => Array.from({ length: 13 }, (_, index) => ({ n: 500, mean: 4.8 - slope * index + 0.06 * gauss() }));
  const rate = Array.from({ length: 4000 }, () => declineOf(series()).p <= 0.01).filter(Boolean).length / 4000;
  assert.ok(rate > 0.003 && rate < 0.013, `ложных ${rate}`);
  const alone = Array.from({ length: 200 }, () => series(0.012)).filter((item) => { const { p, lower } = declineOf(item); return lower && p < 0.01 && p > 0.002; });
  assert.ok(alone.length > 5, 'positive control: есть пограничные ряды');
  const calm = Array.from({ length: 19 }, (_, at) => Array.from({ length: 13 }, (_item, index) => ({ n: 500, mean: 4.8 + 0.002 * index + 0.01 * ((index + at) % 2) })));
  const fires = (list) => declineVerdictsAcross(list, { weeks: 13, minDecline: 0.01 })[0].at(-1).declining;
  assert.ok(alone.every((item) => fires([item]) && !fires([item, ...calm])), 'один из 20 разрезов с p около 1 % — не событие');
});

test('IR-16 «–» там, где правилу не с чем сравнить: нет плана за месяц, нет окна у снижения', () => {
  const rows = Array.from({ length: 90 }, (_, index) => dayRows(shiftDay('2026-04-01', index), 2, { size: 40 })).flat();
  const late = { ...reference, plan: [{ ...reference.plan[0], period_from: '2026-06-01' }] };
  assert.deepEqual(evaluateRule(PLAN_RULE, {}, historyOf(rows, 'channel', late)).buckets.map(({ checked }) => checked), [false, false, true]);
  assert.deepEqual(evaluateRule(PLAN_RULE, {}, historyOf(rows)).buckets.map(({ checked }) => checked), [true, true, true]);
  assert.equal(evaluateRule(PLAN_RULE, { planRatings: 100 }, historyOf(rows)).unavailable, SPARSE_SLICES, 'дней со 100 оценками нет');
  const thin = Array.from({ length: 60 }, (_, index) => dayRows(shiftDay('2026-04-01', index), 0, { size: 1 })).flat();
  assert.equal(evaluateRule(DROP_RULE, {}, historyOf(thin)).unavailable, SPARSE_SLICES);
  assert.equal(evaluateRule(DROP_RULE, {}, historyOf(rows)).unavailable, null);
});

test('IR-17 снижение к своему уровню: день без оценок серию не рвёт, отрыв положительный', () => {
  const steady = Array.from({ length: 21 }, (_, index) => 2 + (index % 2));
  const [event, ...others] = eventsOf(DROP_RULE, {}, historyOf(days([...steady, 25, null, 25])));
  assert.equal(others.length, 0);
  assert.deepEqual([event.from, event.to, event.length], ['2026-06-22', '2026-06-24', 2]);
  assert.ok(event.gap > 0.5 && event.gap < 1);
});

test('IR-18 состав: только оценки своего разреза, от 5 оценок, без «Не дозвонились» и заглушек сегмента', () => {
  const date = '2026-06-01';
  const many = (count, overrides) => Array.from({ length: count }, () => rating({ appeal_date: date, channel: CHANNEL, ...overrides }));
  const rows = [
    ...many(30, { segment: 'ММБ', operations: ['А'], mark: 3 }), ...many(5, { segment: 'ММБ', operations: ['Б'], mark: 1 }), ...many(4, { segment: 'ММБ', operations: ['В'], mark: 1 }),
    ...many(6, { segment: 'ММБ', operations: ['Не дозвонились'], mark: 1 }), ...many(40, { segment: 'Без сегмента', operations: ['Г'], mark: 1 }), ...many(40, { segment: 'NA', operations: ['Г'], mark: 1 }),
  ];
  const listOf = (cut, other) => {
    const history = historyOf(rows, cut);
    return incidentMembers(eventsOf(PLAN_RULE, {}, history)[0], history).find((group) => group.cut === other).members.map(({ key }) => key);
  };
  assert.deepEqual(listOf('segment', 'trigger'), ['А', 'Б'], '«Г» — оценки другого сегмента');
  assert.deepEqual(listOf('channel', 'segment'), ['ММБ']);
});

test('IR-19 повтор кода оценки считается один раз, другой справочник пересчитывает историю', () => {
  const rows = days([8]);
  const doubled = [...rows, ...rows.map((row) => ({ ...row }))];
  assert.equal(historyOf(doubled).series[0].days[0].n, 100);
  const other = { ...reference, plan: [{ ...reference.plan[0], min: 4.5 }] };
  assert.equal(eventsOf(PLAN_RULE, {}, historyOf(rows)).length, 1);
  assert.equal(eventsOf(PLAN_RULE, {}, historyOf(rows, 'channel', other)).length, 0);
});

test('IR-23 ползунок кончается на последнем пороге с инцидентом и никогда не прячет выбранное значение', () => {
  const history = historyOf([...days([3, 8, 8, 12, 3]), ...days([6, 6, 6, 3, 3], '2026-06-15')]);
  for (const key of ['planGap', 'planRatings', 'seriesGap', 'seriesDays', 'seriesRatings']) {
    const { rule, step } = RULE_PARAMS[key];
    const { min, max, dataMax } = paramRange(key, { seriesGap: 0.02 }, history);
    const at = (value) => eventsOf(rule, { seriesGap: 0.02, [key]: value }, history).length;
    assert.equal(min, RULE_PARAMS[key].min);
    assert.equal(max, dataMax);
    assert.ok(at(max) > 0, `${key}: на правом краю инцидент есть`);
    assert.equal(at(max + step), 0, `${key}: за краем инцидентов нет`);
  }
  assert.equal(paramRange('planGap', {}, history).max, 0.28, '4,80 − 4,52');
  assert.deepEqual(paramRange('planGap', { planGap: 1 }, history), { min: 0.01, max: 1, dataMax: 0.28 });
  assert.deepEqual(paramRange('planGap', {}, historyOf(days([0, 0]))), { min: 0.01, max: RULE_PARAMS.planGap.initial, dataMax: null });
  assert.equal(paramRange('planGap', { planGap: 0.02 }, historyOf(days([0, 0]))).max, RULE_PARAMS.planGap.initial, 'инцидентов нет — край на значении по умолчанию');
  assert.ok(paramRange('planRatings', { planGap: 0.28 }, history).max <= 100, 'край считается при текущих остальных порогах');
});

test('IR-24 окно затяжного снижения — не длиннее истории', () => {
  const history = historyOf(weeklyRows(40, () => 5));
  assert.deepEqual(paramRange('declineWeeks', {}, history), { min: 13, max: 39, dataMax: 39 });
  assert.equal(paramRange('declineWeeks', { declineWeeks: 52 }, history).max, 52, 'окно из ссылки ползунок показывает как есть');
  assert.deepEqual(paramRange('declineWeeks', { declineWeeks: 13 }, historyOf(weeklyRows(8, () => 5))), { min: 13, max: 13, dataMax: null });
});

test('IR-25 профиль: точки сетки от края до края, счёт тот же, что у карточки', () => {
  assert.deepEqual(profileValues('planGap', { min: 0.01, max: 0.05 }, 40), [0.01, 0.02, 0.03, 0.04, 0.05]);
  const sparse = profileValues('planRatings', { min: 5, max: 1035 }, 40);
  assert.deepEqual([sparse.length, sparse[0], sparse.at(-1)], [40, 5, 1035]);
  assert.ok(sparse.every((value) => snapParam('planRatings', value) === value));
  assert.deepEqual(profileValues('dropDays', { min: 1, max: 1 }, 40), [1]);
  const steady = Array.from({ length: 21 }, (_, index) => 2 + (index % 2));
  const history = historyOf(days([...steady, 12, 12, 30]));
  assert.deepEqual([1, 2, 3].map((dropDays) => countIncidents(DROP_RULE, normalizeRules({ dropDays }), history)), [1, 1, 1], 'одна серия из трёх дней');
  assert.equal(countIncidents(DROP_RULE, normalizeRules({ dropDays: 4 }), history), 0, 'дни входят в ключ кэша');
  for (const rule of [PLAN_RULE, SERIES_RULE, DROP_RULE]) {
    for (const change of [{}, { planGap: 0.3, seriesDays: 2, dropShare: 5 }, { dropDays: 2 }, {}]) {
      assert.equal(countIncidents(rule, normalizeRules(change), history), eventsOf(rule, change, history).length);
    }
  }
});

test('IR-26 среднее в месяц — по проверенному сроку; короче месяца не считается', () => {
  const rows = Array.from({ length: 122 }, (_, index) => dayRows(shiftDay('2026-03-02', index), index % 7 === 0 ? 8 : 2, { size: 50 })).flat();
  const { events, perMonth } = evaluateRule(PLAN_RULE, {}, historyOf(rows));
  assert.ok(Math.abs(perMonth - events.length / 4) < 0.1);
  assert.equal(evaluateRule(PLAN_RULE, {}, historyOf(days([8, 8]))).perMonth, null);
});

test('IR-11 ссылка несёт только отличия, чужие значения прижимаются к границам и шагу', () => {
  assert.equal(rulesToText(normalizeRules()), '');
  assert.deepEqual(rulesFromText(''), null);
  assert.deepEqual(rulesFromText('cut:нет,planGap:abc'), null);
  const rules = { cut: 'trigger', planGap: 0.15, declineWeeks: 52 };
  assert.equal(rulesToText(rules), 'cut:trigger,planGap:0.15,declineWeeks:52');
  assert.deepEqual(rulesFromText(rulesToText(rules)), normalizeRules(rules));
  assert.deepEqual([snapParam('planGap', 9), snapParam('planGap', 0.154), snapParam('declineWeeks', 30), snapParam('dropDays', '')], [4, 0.15, 26, 1]);
  const state = readState('?channel=АБМ&page=incidents&rules=cut:trigger,seriesDays:5');
  assert.equal(state.rules.seriesDays, 5);
  assert.equal(new URLSearchParams(toSearch(state)).get('rules'), 'cut:trigger,seriesDays:5');
});

test('IR-12 карточка: перетаскивание пересчитывает её без записи в URL, отпускание пишет порог, ползунок тот же', async () => {
  const document = installFakeDocument();
  const { incidentRule } = await import('../site/js/blocks/incident-rules.js');
  const body = document.createElement('div');
  const block = { element: body, setTitle() {}, setHead() {}, setState() { throw new Error('данные есть'); }, setContent(node) { body.replaceChildren(node); } };
  const written = [];
  const context = { channelRows: days([3, 8, 8, 3, 8]), reference, state: { channel: CHANNEL }, label: (_, key) => key, setState: (next) => written.push(next) };
  const render = incidentRule(PLAN_RULE);
  render(block, context);
  const count = () => body.querySelector('.incident-rule__count').textContent;
  const [input] = body.querySelectorAll('.slider__input');
  assert.equal(count(), '2');
  const item = body.querySelector('.incident-item').textContent;
  assert.match(item, /05\.06\.26/);
  assert.match(item, /Триггеры.*Платёж 4,68/s);
  input.value = '0.2';
  input.dispatch('input');
  assert.equal(count(), '0');
  assert.equal(written.length, 0, 'кадр перетаскивания в историю не пишется');
  input.dispatch('change');
  assert.equal(written[0].rules.planGap, 0.2);
  render(block, { ...context, state: written[0] });
  assert.equal(body.querySelectorAll('.slider__input')[0], input, 'фокус и перетаскивание не теряются');
  assert.equal(count(), '0');
});

/* Карточка правила на подменном DOM: `at(state)` — отрисовка в этом состоянии, `written` — что ушло в URL */
async function cardOf(rule, channelRows, channel = CHANNEL) {
  const document = installFakeDocument();
  const { incidentRule } = await import('../site/js/blocks/incident-rules.js');
  const body = document.createElement('div');
  const block = { element: body, setTitle() {}, setHead() {}, setState() {}, setContent(node) { body.replaceChildren(node); } };
  const written = [];
  const render = incidentRule(rule);
  const at = (rules, override = {}) => render(block, { channelRows, reference, state: { channel, rules }, label: (_, key) => key, setState: (next) => written.push(next), ...override });
  return { body, at, written, items: () => body.querySelectorAll('.incident-item').length, buttons: () => body.querySelectorAll('.paging-button').map(({ textContent }) => textContent) };
}

test('IR-20 «назад» возвращает ползунок, разрез чужого канала из ссылки не стирается', async () => {
  const { body, at, written } = await cardOf(PLAN_RULE, days([3, 8, 8, 3, 8]));
  const [input] = [at({ planGap: 0.2 }), ...body.querySelectorAll('.slider__input')].slice(1);
  assert.equal(Number(input.value), 0.2);
  at({});
  assert.equal(Number(input.value), 0.05);
  at({ cut: 'version' });
  assert.equal(body.querySelector('.incident-rule__count').textContent, '2', 'версий в выгрузке нет — канал целиком');
  input.value = '0.1';
  input.dispatch('change');
  assert.deepEqual([written[0].rules.cut, written[0].rules.planGap], ['version', 0.1]);
});

test('IR-21 порции: ещё 5, обратно к 5; коротким списком и другим разрезом раскрытие снимается', async () => {
  const rows = Array.from({ length: 60 }, (_, index) => dayRows(shiftDay('2026-03-02', index), index % 3 ? 2 : index < 6 ? 20 : 8)).flat();
  const { body, at, items, buttons } = await cardOf(PLAN_RULE, rows);
  at({});
  assert.equal(items(), 5);
  body.querySelector('.paging-button').dispatch('click', { detail: 1 });
  assert.equal(items(), 10);
  assert.ok(buttons().includes('Скрыть'));
  at({ planGap: 0.5 });
  assert.ok(items() > 0 && items() < 5, 'positive control: инцидентов меньше порции');
  assert.deepEqual(buttons(), []);
  at({});
  assert.equal(items(), 10, 'ползунок раскрытие не снимает');
  at({ cut: 'trigger' });
  assert.equal(items(), 5);
});

test('IR-22 «Вернуть пороги» оставляет разрез и шаг ссылки', async () => {
  installFakeDocument();
  const { renderIncidentRules } = await import('../site/js/blocks/incident-rules.js');
  let head = null;
  const written = [];
  const block = { setTitle() {}, setHead: (slots) => { head = slots; }, setState() {}, setContent() {} };
  const show = (rules) => renderIncidentRules(block, { channelRows: days([8]), reference, state: { channel: CHANNEL, rules }, label: (_, key) => key, setState: (next) => written.push(next) });
  show({ cut: 'version', step: 'week' });
  assert.deepEqual(head.actions, [], 'пороги не тронуты — возвращать нечего');
  show({ cut: 'version', step: 'week', planGap: 0.2 });
  head.actions[0].onClick();
  assert.deepEqual(written[0].rules, { cut: 'version', step: 'week' });
});

test('IR-27 карточка: край ползунка — по данным, профиль приходит после карточки и отмечает выбранный порог', async () => {
  const { body, at } = await cardOf(PLAN_RULE, days([3, 8, 3, 12, 8]));
  at({});
  const [input] = body.querySelectorAll('.slider__input');
  const [profile] = body.querySelectorAll('.slider__profile');
  assert.equal(input.getAttribute('max'), '0.28');
  assert.equal(profile.querySelectorAll('.slider__mark').length, 0);
  await new Promise((resolve) => { setTimeout(resolve, 60); });
  const marks = profile.querySelectorAll('.slider__mark');
  assert.equal(marks.length, 28);
  assert.match(marks[4].title, /^0,05: 2\u00a0инцидента$/);
  assert.match(marks.at(-1).title, /^0,28: 1\u00a0инцидент$/);
  const current = () => profile.querySelectorAll('.slider__mark--current').map(({ title }) => title.slice(0, 4));
  assert.deepEqual(current(), ['0,05']);
  input.value = '0.2';
  input.dispatch('input');
  assert.deepEqual(current(), ['0,20']);
});

test('IR-28 край «Снижения» при длинных сериях: инцидент, который появляется только при более строгом пороге, достижим', () => {
  const lows = [24, 19, 24, 13, 23, 25, 29, 12, 25, 27, 84, 85, 55, 3, 148, 22, 158, 178, 191, 212, 206, 182, 20, 20];
  /* Отдельный провальный день отодвигает край одиночных дней: край серии оказывается между точками */
  lows.push(...Array.from({ length: 12 }, (_, index) => 20 + (index % 3)), 355);
  const rows = lows.flatMap((low, index) => Array.from({ length: 361 }, (_, at) => rating({
    appeal_date: shiftDay('2026-03-16', index + 2 * Math.floor(index / 5)), channel: CHANNEL, mark: at < low ? 1 : 5,
  })));
  const history = historyOf(rows);
  const at = (dropShare, dropDays = 4) => eventsOf(DROP_RULE, { dropShare, dropDays }, history).length;
  assert.equal(at(0.5), 0, 'control: при мягком пороге длинной серии нет');
  const { dataMax } = paramRange('dropShare', { dropDays: 4 }, history);
  assert.ok(dataMax > 20, `край ${dataMax}`);
  assert.ok(at(dataMax) > 0);
  assert.equal(at(dataMax + 0.1), 0);
  const single = paramRange('dropShare', { dropDays: 1 }, history).dataMax;
  assert.deepEqual([at(single, 1) > 0, at(single + 0.1, 1)], [true, 0]);
  assert.ok(single > dataMax + 5, 'positive control: край серии внутри диапазона');
});

test('IR-29 новая шкала не показывает столбики прежней; прерванный расчёт досчитывается', async () => {
  const wide = days([3, 8, 3, 12, 8]);
  const narrow = days([3, 6, 3, 6, 6]);
  const { body, at } = await cardOf(PLAN_RULE, wide);
  const pause = () => new Promise((resolve) => { setTimeout(resolve, 60); });
  const titles = () => body.querySelector('.slider__profile').querySelectorAll('.slider__mark').map(({ title }) => title);
  at({});
  await pause();
  const before = titles();
  assert.match(before.at(-1), /^0,28/);
  at({ planGap: 0.1 });
  assert.deepEqual(titles(), before, 'свой порог профиль не меняет — мигать нечему');
  at({ planGap: 0.1 }, { channelRows: narrow });
  assert.deepEqual(titles(), [], 'чужих чисел над новой шкалой нет');
  at({ planGap: 0.1 });
  await pause();
  assert.deepEqual(titles(), before, 'прежний срез после прерванного расчёта — со своим профилем');
  at({ planRatings: 100 }, { channelRows: narrow });
  await pause();
  assert.match(titles().at(-1), /^0,05/, 'край раздвинут до порога по умолчанию');
});

test('IR-30 профиль считается при текущих остальных порогах', async () => {
  const { body, at } = await cardOf(SERIES_RULE, days([8, 8, 3, 8, 8, null, null, 8, 3, 3]));
  at({ seriesDays: 2 });
  await new Promise((resolve) => { setTimeout(resolve, 60); });
  const marks = body.querySelectorAll('.slider__profile')[0].querySelectorAll('.slider__mark');
  assert.match(marks[0].title, /: 2\u00a0инцидента$/);
});

/* Как в браузере: значение прижимается к границам в момент записи */
function clampLikeBrowser(input) {
  let { value } = input;
  const limit = (name) => Number(input.getAttribute(name));
  Object.defineProperty(input, 'value', { get: () => value, set: (next) => { value = String(Math.min(limit('max'), Math.max(limit('min'), Number(next)))); } });
}

test('IR-32 порог за прежним краем встаёт на место, а не прижимается к нему', async () => {
  const { body, at } = await cardOf(PLAN_RULE, days([3, 8, 3, 12, 8]));
  at({});
  const [input] = body.querySelectorAll('.slider__input');
  clampLikeBrowser(input);
  at({ planGap: 1 });
  assert.equal(input.value, '1');
});

test('IR-33 прежний долгий расчёт не перекрывает профиль нового среза', async () => {
  const { body, at } = await cardOf(PLAN_RULE, days([3, 8, 3, 12, 8]));
  const now = Date.now;
  let clock = 0;
  Date.now = () => { clock += 100; return clock; };
  try {
    at({});
    at({}, { channelRows: days([3, 6, 3, 6, 6]) });
    await new Promise((resolve) => { setTimeout(resolve, 400); });
  } finally {
    Date.now = now;
  }
  assert.match(body.querySelectorAll('.slider__mark').at(-1)?.title ?? '', /инцидент/);
  assert.equal(body.querySelector('.slider__profile').querySelectorAll('.slider__mark').length, 5, 'шкала нового среза — до 0,05');
});

test('IR-31 ползунок: границы раньше значения, неподвижный не теряет фокус, столбики — на своих местах', async () => {
  installFakeDocument();
  const { slider } = await import('../site/js/components/slider.js');
  const made = slider({ label: 'Порог', min: 0, max: 10, step: 1, value: 5, format: String, onInput() {}, onChange() {} });
  const { input, field } = made;
  clampLikeBrowser(input);
  made.setRange({ min: 0, max: 40 });
  made.setValue(30);
  assert.equal(input.value, '30');
  made.setProfile([{ value: 0, level: 1, title: 'а' }, { value: 20, level: 0.5, title: 'б' }, { value: 40, level: 0, title: 'в' }]);
  const marks = field.querySelectorAll('.slider__mark');
  assert.deepEqual(marks.map(({ style }) => [style.getPropertyValue('--mark-at'), style.getPropertyValue('--mark-level')]), [['0', '1'], ['0.5', '0.5'], ['1', '0']]);
  assert.equal(input.style.getPropertyValue('--slider-fill'), '0.75');
  assert.equal(field.querySelector('.slider__profile').getAttribute('aria-hidden'), 'true');
  assert.equal(input.getAttribute('aria-disabled'), 'false');
  made.setRange({ min: 2, max: 2 });
  assert.equal(input.getAttribute('aria-disabled'), 'true');
  assert.ok(!input.disabled, 'disabled снял бы фокус посреди шага клавиатуры');
});

test('IR-34 шапка говорит, у чего ищется снижение: подпись выбора и строка под ней меняются вместе', async () => {
  installFakeDocument();
  const { renderIncidentRules } = await import('../site/js/blocks/incident-rules.js');
  let head = null;
  let content = null;
  const block = { setTitle() {}, setHead: (slots) => { head = slots; }, setState() {}, setContent: (node) => { content = node; } };
  const scopeAt = (cut) => {
    renderIncidentRules(block, { channelRows: days([8]), reference, state: { channel: CHANNEL, rules: { cut } }, label: (_, key) => key, setState() {} });
    return content.querySelectorAll('.incident-rules__scope')[0].textContent.replaceAll('\u00a0', ' ');
  };
  assert.match(scopeAt('channel'), /канала целиком/);
  assert.match(scopeAt('trigger'), /^Каждый из топ-15 триггеров проверяется отдельно/);
  const [steps] = head.controls;
  assert.equal(steps.querySelectorAll('.segmented-field__caption')[0].textContent, 'На графиках');
  assert.equal(content.querySelectorAll('.check-chips__caption')[0].textContent, 'Искать снижение');
  const on = () => content.querySelectorAll('.control-popover__checkbox').filter(({ checked }) => checked).map(({ dataset }) => dataset.choice);
  assert.deepEqual(on(), ['По триггерам']);
  assert.match(scopeAt('trigger.channel'), /в каждом включённом варианте/);
  assert.deepEqual(on(), ['По каналу', 'По триггерам']);
});

test('IR-35 несколько разрезов: инциденты складываются, включённый разрез не меняет остальные', () => {
  const rows = Array.from({ length: 5 }, (_, index) => mixedDay(shiftDay('2026-06-01', index), '5.1')).flat();
  const id = ({ cut, key, from, to }) => `${cut} ${key} ${from} ${to}`;
  for (const rule of [PLAN_RULE, SERIES_RULE]) {
    const single = ['channel', 'trigger', 'version'].map((cut) => evaluateRule(rule, {}, historyOf(rows, cut)));
    const both = evaluateRule(rule, {}, historyOf(rows, 'channel.trigger.version'));
    assert.deepEqual(both.events.map(id).sort(), single.flatMap(({ events }) => events.map(id)).sort());
    assert.deepEqual(both.byCut, ['channel', 'trigger', 'version'].map((cut, index) => ({ cut, count: single[index].events.length })));
    assert.equal(countIncidents(rule, normalizeRules(), historyOf(rows, 'channel.trigger.version')), both.events.length);
  }
  const history = historyOf(rows, 'channel.version');
  const { events, buckets } = evaluateRule(PLAN_RULE, {}, history);
  assert.deepEqual(events.map(({ cut }) => cut).sort(), ['channel', 'version'], 'positive control: инцидент есть в обоих');
  assert.equal(buckets.reduce((total, { count }) => total + count, 0), 2);
  const membersOf = (cut) => incidentMembers(events.find((event) => event.cut === cut), history).map((group) => group.cut);
  assert.deepEqual([membersOf('channel'), membersOf('version')], [['segment', 'trigger', 'os', 'version'], ['segment', 'trigger']], 'состав — без разреза самого инцидента');
});

test('IR-35a поправка на случайность — внутри разреза: соседний разрез не прячет и не добавляет снижения', () => {
  const cuts = ['channel', 'trigger', 'version'];
  let drops = 0;
  /* Провал последнего дня от незаметного до явного: рядом с порогом общая поправка дала бы другое число */
  for (let bad = 2; bad <= 25; bad += 1) {
    const rows = Array.from({ length: 12 }, (_, index) => Array.from({ length: 200 }, (__, at) => rating({
      appeal_date: shiftDay('2026-06-15', index + 2 * Math.floor(index / 5)), channel: CHANNEL, device_os: at % 2 ? 'and' : 'ios', app_version: `5.${at % 4}`,
      operations: [`Т${at % 8}`], mark: (index === 11 && at % 8 === 0 && at / 8 < bad) || (at * 7 + index) % 40 === 0 ? 3 : 5,
    }))).flat();
    const single = cuts.map((cut) => evaluateRule(DROP_RULE, {}, historyOf(rows, cut)).events.length);
    const together = evaluateRule(DROP_RULE, {}, historyOf(rows, cuts.join('.')));
    assert.deepEqual(together.byCut.map(({ count }) => count ?? 0), single, `провал ${bad}`);
    drops += together.events.length;
  }
  assert.ok(drops > 10, `positive control: снижения есть (${drops})`);
});

test('IR-35b разрез, который нельзя проверить, — прочерк, а не ноль; периоды и строки списка — по всем разрезам', async () => {
  /* Версия живёт пять недель: окна в полгода у неё нет, у канала есть */
  const rows = Array.from({ length: 40 }, (_, week) => weeklyRows(1, () => week, { from: shiftDay('2026-01-12', week * 7), device_os: 'and', app_version: `5.${Math.floor(week / 5)}` })).flat();
  assert.equal(evaluateRule(DECLINE_RULE, {}, historyOf(rows, 'version')).unavailable, SPARSE_SLICES);
  assert.deepEqual(evaluateRule(DECLINE_RULE, {}, historyOf(rows, 'channel.version')).byCut, [{ cut: 'channel', count: 1 }, { cut: 'version', count: null }]);
  const decline = await cardOf(DECLINE_RULE, rows);
  const split = () => decline.body.querySelectorAll('.incident-rule__split').map(({ textContent }) => textContent);
  decline.at({ cut: 'channel.version' });
  assert.deepEqual(split(), ['Из них: канал 1, версии – (мало оценок)']);
  decline.at({ cut: 'channel' });
  assert.deepEqual(split(), []);

  /* Первый разрез проверить нельзя (сегмент не заполнен), второй можно: периоды берутся и от него */
  const noSegment = days([8, 8, 8]).map((row) => ({ ...row, segment: 'NA' }));
  assert.equal(evaluateRule(PLAN_RULE, {}, historyOf(noSegment, 'segment')).unavailable, SPARSE_SLICES);
  const mixed = evaluateRule(PLAN_RULE, {}, historyOf(noSegment, 'segment.trigger'));
  assert.equal(mixed.unavailable, null);
  assert.deepEqual(mixed.buckets.map(({ checked, count }) => [checked, count]), [[true, 1]]);

  const plan = await cardOf(PLAN_RULE, days([8]));
  plan.at({ cut: 'channel.trigger' }, { label: (cut, key) => `${cut}:${key}` });
  assert.deepEqual(plan.body.querySelectorAll('.incident-item__slice').map(({ textContent }) => textContent).sort(), ['trigger:Платёж', 'Канал целиком']);
});

test('IR-36 состав разрезов в ссылке: порядок один, чужое и повторы отброшены, старая ссылка с одним разрезом работает', () => {
  assert.equal(rulesToText({ cut: 'version.channel.version.нет' }), 'cut:channel.version');
  assert.equal(rulesToText({ cut: 'channel' }), '');
  assert.equal(rulesFromText('cut:trigger').cut, 'trigger');
  const state = readState('?channel=АБМ&page=incidents&rules=cut:version.segment');
  assert.equal(new URLSearchParams(toSearch(state)).get('rules'), 'cut:segment.version');
});

test('IR-37 чипы: включить, выключить, всё сразу; последний не выключается, разрез другого канала в ссылке остаётся', async () => {
  installFakeDocument();
  const { renderIncidentRules } = await import('../site/js/blocks/incident-rules.js');
  const rows = mixedDay('2026-06-01', '5.1');
  const click = (cut, choice, channel = CHANNEL) => {
    let content = null;
    const written = [];
    const block = { setTitle() {}, setHead() {}, setState() {}, setContent: (node) => { content = node; } };
    const channelRows = channel === CHANNEL ? rows : rows.map((row) => ({ ...row, channel }));
    renderIncidentRules(block, { channelRows, reference, state: { channel, rules: { cut } }, label: (_, key) => key, setState: (next) => written.push(next) });
    const input = content.querySelectorAll('.control-popover__checkbox').find(({ dataset }) => dataset.choice === choice);
    if (input.disabled) return 'закрыт';
    input.dispatch('change');
    return written[0].rules.cut;
  };
  assert.equal(click('channel', 'По каналу'), 'закрыт');
  assert.equal(click('channel', 'По версиям'), 'channel.version');
  assert.equal(click('channel.version', 'По каналу'), 'version');
  assert.equal(click('version', 'Везде'), 'channel.segment.trigger.os.version');
  assert.equal(click('channel.segment.trigger.os.version', 'Везде'), 'channel');
  assert.equal(click('channel.version', 'По сегментам', 'НИБ'), 'channel.segment.version');
});
