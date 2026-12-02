/** «Подбор инцидентов»: правила, периоды, ссылка и карточка — docs/blocks-incident-rules.md */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { detectIncidents } from '../site/js/core/calendar-analysis.js';
import { shiftDay } from '../site/js/core/dates.js';
import {
  DECLINE_RULE, DROP_RULE, NO_PLAN, PLAN_RULE, SERIES_RULE, SHORT_HISTORY, SPARSE_SLICES,
  cutsFor, evaluateRule, incidentMembers, normalizeRules, ruleHistory, rulesFromText, rulesToText, snapParam,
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

test('IR-11 ссылка несёт только отличия, чужие значения прижимаются к границам и шагу', () => {
  assert.equal(rulesToText(normalizeRules()), '');
  assert.deepEqual(rulesFromText(''), null);
  assert.deepEqual(rulesFromText('cut:нет,planGap:abc'), null);
  const rules = { cut: 'trigger', planGap: 0.15, declineWeeks: 52 };
  assert.equal(rulesToText(rules), 'cut:trigger,planGap:0.15,declineWeeks:52');
  assert.deepEqual(rulesFromText(rulesToText(rules)), normalizeRules(rules));
  assert.deepEqual([snapParam('planGap', 9), snapParam('planGap', 0.154), snapParam('declineWeeks', 30), snapParam('dropDays', '')], [0.5, 0.15, 26, 1]);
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
