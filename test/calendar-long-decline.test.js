/** «Затяжное снижение» в календаре событий — docs/blocks-insights.md */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { detectLongDeclines } from '../site/js/core/calendar-decline.js';
import { eventLanes, eventType, sortEvents } from '../site/js/core/calendar.js';
import { shiftDay } from '../site/js/core/dates.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { DECLINE_RULE, evaluateRule, ruleHistory } from '../site/js/core/incident-rules.js';
import { eventDetail } from '../site/js/state/detail-event.js';
import { createSelector } from '../site/js/state/selection.js';

installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderInsights } = await import('../site/js/blocks/insights.js');

const CHANNEL = 'АБМ';
const reference = { plan: [], operations: {}, labels: [] };
const MONDAY = '2026-01-05';
const WEEKS = 30;
/* Конец данных — день последней оценки, как в приложении: пятница последней недели */
const END = shiftDay(MONDAY, WEEKS * 7 - 3);
/* Неделя — 100 оценок по будням; `low(week)` из них единицы. Чётные недели чуть хуже: ряд без шума ловился бы при любом спуске */
const weekly = (low, overrides = {}) => Array.from({ length: WEEKS }, (_, week) => Array.from({ length: 100 }, (_, index) => rating({
  appeal_date: shiftDay(MONDAY, week * 7 + (index % 5)), channel: CHANNEL, mark: index < low(week) + (week % 2) ? 1 : 5, ...overrides,
}))).flat();
const falling = (week) => 2 + Math.floor(week / 2);
const steady = () => 4;
const period = { from: shiftDay(END, -25), to: END };
const detect = (rows, options = {}) => detectLongDeclines({ rows, reference, period, channel: CHANNEL, dataEnd: END, ...options });
const slices = (events) => events.map(({ dimension, key }) => `${dimension}:${key}`).sort();

test('LD-1 падает только разрез, который опускался; ровный рядом — нет', () => {
  const rows = [...weekly(falling, { segment: 'СБ', operations: ['Выписка'] }), ...weekly(steady, { segment: 'ММБ', operations: ['Платёж'] })];
  const found = slices(detect(rows));
  assert.ok(found.includes('segment:СБ'), found.join());
  assert.ok(!found.some((slice) => /ММБ|Платёж/.test(slice)), found.join());
  assert.deepEqual(detect(weekly(steady)), [], 'ровный канал — событий нет');
});

test('LD-2 те же события, что у страницы «Подбор инцидентов» с порогами по умолчанию', () => {
  const rows = weekly(falling);
  const [event] = detect(rows).filter(({ dimension }) => dimension === 'channel');
  const [own] = evaluateRule(DECLINE_RULE, {}, ruleHistory({ channelRows: rows, reference, channel: CHANNEL, cut: 'channel' })).events;
  assert.deepEqual([event.from, event.date, event.firedAt, event.weeks, event.ratings], [own.from, own.to, own.firedAt, own.length, own.ratings]);
  assert.ok(Math.abs(event.value - own.voc) < 1e-9 && Math.abs(event.startVoc - event.value - own.gap) < 1e-9);
});

test('LD-3 разрезы с одними и теми же оценками — одна строка, первой остаётся весь срез', () => {
  assert.deepEqual(slices(detect(weekly(falling))), [`channel:${CHANNEL}`]);
});

test('LD-4 повтор кода оценки в тот же день не меняет VOC и число оценок', () => {
  const rows = weekly(falling);
  const doubled = [...rows, ...rows.filter((_, index) => index % 3 === 0)];
  assert.deepEqual(detect(doubled), detect(rows));
});

test('LD-5 не видно будущего, короткой истории и спуска, закончившегося до периода', () => {
  const rows = weekly(falling);
  const past = { from: MONDAY, to: shiftDay(MONDAY, 24 * 7 - 1) };
  assert.deepEqual(detect(rows, { period: past }), [], '24 недели — окна ещё нет, хотя оценки дальше есть');
  const recovered = weekly((week) => (week < 27 ? falling(week) : 0));
  const whole = detect(recovered, { period: { from: MONDAY, to: END } });
  assert.ok(whole.length && whole[0].date < END, 'positive control: спуск был и закончился');
  assert.deepEqual(detect(recovered, { period: { from: shiftDay(whole[0].date, 1), to: END } }), []);
});

test('LD-6 дни события — четыре последние недели окна и недели после, а не все полгода', () => {
  const [event] = detect(weekly(falling));
  assert.equal(event.days.at(-1), event.date);
  assert.equal(event.days[0], shiftDay(event.firedAt, -27));
  assert.ok(event.from < event.days[0]);
  assert.deepEqual(eventDetail(event, CHANNEL).kind, 'long-decline', 'тип переживает ссылку и детализацию');
  const buckets = Array.from({ length: WEEKS }, (_, week) => ({ from: shiftDay(MONDAY, week * 7), to: shiftDay(MONDAY, week * 7 + 6) }));
  const [lane] = eventLanes([event], buckets);
  assert.equal(lane.kind, 'long-decline');
  assert.equal(lane.cells.length, Math.ceil(event.days.length / 7));
  assert.equal(sortEvents([event, { kind: 'new-slice', date: event.date, key: 'A', ratings: 1 }])[0], event);
});

test('LD-8 линия тренда не выходит за шкалу VOC', () => {
  const [event] = detect(weekly((week) => (week < 12 ? 0 : (week - 12) * 2)));
  assert.equal(event.startVoc, 5);
  assert.ok(Math.abs(event.startVoc + event.delta - event.value) < 1e-9);
});

test('LD-9 неделя без оценок спуск не продолжает: событие кончается последними оценками разреза', () => {
  const gone = weekly(falling, { segment: 'СБ', operations: ['Выписка'] }).filter(({ appeal_date: date }) => date < shiftDay(MONDAY, 27 * 7));
  const events = detect([...gone, ...weekly(steady, { segment: 'ММБ', operations: ['Платёж'] })], { period: { from: MONDAY, to: END } });
  assert.equal(events.find(({ key }) => key === 'СБ').date, shiftDay(MONDAY, 27 * 7 - 1));
});

test('LD-10 начало месяца: в периоде нет целой недели, а идущий спуск в ленте остаётся', () => {
  const rows = weekly(falling);
  const from = shiftDay(MONDAY, 29 * 7);
  const [event] = detect(rows, { period: { from, to: shiftDay(from, 3) } });
  assert.equal(event.date, shiftDay(from, -1));
});

test('LD-11 разрезы: ОС — только у АБМ, топ триггеров — по всей выгрузке канала, а не по фильтру', () => {
  const ios = weekly(falling, { device_os: 'ios', operations: ['Выписка'] });
  const rest = weekly(steady, { device_os: 'and', operations: ['Платёж'] });
  const found = slices(detect([...ios, ...rest]));
  assert.ok(found.includes('os:iOS'), found.join());
  const nib = [...ios, ...rest].map((row) => ({ ...row, channel: 'НИБ' }));
  const other = slices(detect(nib, { channel: 'НИБ' }));
  assert.ok(other.length && !other.some((slice) => slice.startsWith('os:')), other.join());
  /* Триггер вне топа канала: под фильтром он первый, но список от фильтра не зависит */
  const mixed = [...weekly(falling, { operations: ['Редкий'] }), ...weekly(steady, { operations: ['Платёж'] })];
  const big = Array.from({ length: 15 }, (_, at) => Array.from({ length: 4000 }, () => rating({ appeal_date: MONDAY, channel: CHANNEL, operations: [`Т${at}`] }))).flat();
  assert.ok(slices(detect(mixed)).includes('trigger:Редкий'), 'positive control');
  assert.ok(!slices(detect(mixed, { allRows: [...mixed, ...big] })).includes('trigger:Редкий'));
});

test('LD-12 «Главный вывод» затяжное снижение второй строкой не берёт', async () => {
  const { DOWN, FLAT, contextEvent } = await import('../site/js/core/conclusion-pool.js');
  const [event] = detect(weekly(falling));
  for (const direction of [DOWN, FLAT]) {
    assert.equal(contextEvent([event], period, direction), null);
    assert.ok(contextEvent([{ ...event, kind: 'sustained-incident' }], period, direction), 'positive control');
  }
});

test('LD-7 строка только в «Для аналитика»: тег с неделями, было и стало', () => {
  const rows = weekly(falling);
  const render = (analyst) => {
    const state = { channel: CHANNEL, filters: {}, days: [], focus: null };
    const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
    const block = createBlock({ id: 'insights', title: 'Тест' });
    renderInsights(block, { rows, state, period, reference, select, slice: select().rows, label: (_, key) => key, setState() {}, analyst });
    return block.element.querySelectorAll('.insight-row').filter((row) => /Затяжное/.test(readableText(row)));
  };
  const [row] = render(true);
  const [event] = detect(rows);
  assert.equal(eventType(event).label, `Затяжное снижение ${event.weeks} нед`);
  assert.match(readableText(row), /Канал\sцеликом.*был\s4,\d\d.*VOC\s4,\d\d/);
  assert.match(row.title, /за\s\d+\sнедел/);
  assert.equal(render(false).length, 0, 'на главной типа нет');
});
