import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DOWN, FLAT, MIN_CANDIDATE_RATINGS, UP, candidatePool, contextEvent, directionOf, mainConclusion } from '../site/js/core/conclusion-pool.js';
import { ANOMALY_EVENT, INCIDENT_EVENT, ROLLOUT_EVENT } from '../site/js/core/calendar.js';
import { ABOVE, BELOW } from '../site/js/core/anomalies.js';
import { rating } from './helpers/ratings.js';

const many = (count, overrides) => Array.from({ length: count }, () => rating(overrides));

test('POOL-1 направление — по знаку ΔVOC, округлённой как на карточках', () => {
  assert.equal(directionOf(0.012), UP);
  assert.equal(directionOf(-0.02), DOWN);
  assert.equal(directionOf(0.004), FLAT, '«0,00» на карточке — без изменений');
  assert.equal(directionOf(-0.004), FLAT);
  assert.equal(directionOf(null), null);
});

test('POOL-2 рост — один драйвер, снижение — один антидрайвер; второй кандидат — другого типа', () => {
  /* Триггер «Платёж» тянет вниз сильнее всех (у ММБ его гасит рост «Выписки»); второй — сильнейший другого типа, сегмент */
  const previous = [
    ...many(40, { segment: 'ММБ', operations: ['Платёж'], mark: 5 }),
    ...many(40, { segment: 'ММБ', operations: ['Выписка'], mark: 4 }),
    ...many(40, { segment: 'СБ', operations: ['Вход'], mark: 5 }),
  ];
  const current = [
    ...many(40, { segment: 'ММБ', operations: ['Платёж'], mark: 1 }),
    ...many(40, { segment: 'ММБ', operations: ['Выписка'], mark: 5 }),
    ...many(40, { segment: 'СБ', operations: ['Вход'], mark: 3 }),
  ];
  const pool = candidatePool(previous, current);
  assert.deepEqual(new Set(pool.candidates.map(({ type }) => type)), new Set(['trigger', 'segment']), 'один пул разных типов');
  const conclusion = mainConclusion(pool);
  assert.equal(conclusion.direction, DOWN);
  assert.equal(conclusion.main.name, 'Платёж');
  assert.equal(conclusion.main.impact < 0, true);
  assert.equal(conclusion.second.type, 'segment', 'вторая строка — другой тип');
  assert.equal(conclusion.second.impact < 0, true, 'в том же направлении');

  const up = mainConclusion(candidatePool(current, previous));
  assert.equal(up.direction, UP);
  assert.equal(up.main.name, 'Платёж');
  assert.equal(up.main.impact > 0, true, 'при росте — драйвер');
});

test(`POOL-3 малые срезы не побеждают: у кандидата не меньше ${MIN_CANDIDATE_RATINGS} оценок`, () => {
  const previous = [...many(40, { operations: ['Большой'], mark: 5 }), ...many(5, { operations: ['Малый'], mark: 5 })];
  const current = [...many(40, { operations: ['Большой'], mark: 4 }), ...many(5, { operations: ['Малый'], mark: 1 })];
  const pool = candidatePool(previous, current);
  assert.equal(pool.candidates.some(({ name }) => name === 'Малый'), false, 'у «Малого» вклад сильнее, но оценок 5');
  assert.equal(mainConclusion(pool).main.name, 'Большой');
  assert.equal(candidatePool(many(10, { operations: ['A'], mark: 5 }), many(10, { operations: ['A'], mark: 1 })).candidates.length, 0);
});

test('POOL-4 проблема — кандидат, только если новая или жалоб стало больше; «Без разметки» — не причина', () => {
  const problem = (name, count, mark) => many(count, { mark, problem: name, operations: ['Общий'], segment: null });
  const previous = [...problem('Старая', 50, 2), ...many(60, { mark: 5, operations: ['Общий'], segment: null })];
  const current = [...problem('Старая', 40, 2), ...problem('Новая', 35, 1), ...many(60, { mark: 5, operations: ['Общий'], segment: null })];
  const pool = candidatePool(previous, current);
  const problems = pool.candidates.filter(({ type }) => type === 'problem').map(({ name }) => name);
  assert.deepEqual(problems, ['Новая'], 'жалоб на «Старую» стало меньше — не причина снижения');
  assert.equal(pool.candidates.some(({ name }) => name === 'Без разметки'), false);
});

test('POOL-5 ОС и версия — кандидаты только в мобильном канале', () => {
  const row = (channel, os, version, mark) => ({ channel, device_os: os, app_version: version, operations: ['Вход'], mark });
  const build = (channel) => candidatePool(
    [...many(40, row(channel, 'ios', '5.1', 5)), ...many(40, row(channel, 'and', '5.1', 5))],
    [...many(40, row(channel, 'ios', '5.2', 1)), ...many(40, row(channel, 'and', '5.1', 5))],
  );
  const mobile = new Set(build('АБМ').candidates.map(({ type }) => type));
  assert.ok(mobile.has('os') && mobile.has('app_version'));
  const web = new Set(build('НИБ').candidates.map(({ type }) => type));
  assert.equal(web.has('os') || web.has('app_version'), false);
});

test('POOL-6 событие второй строки — из периода и по направлению', () => {
  const period = { from: '2026-05-01', to: '2026-05-31' };
  const events = [
    { kind: INCIDENT_EVENT, date: '2026-05-12', effect: 1 },
    { kind: ANOMALY_EVENT, direction: ABOVE, date: '2026-05-20', deviation: 2 },
    { kind: ROLLOUT_EVENT, date: '2026-04-20', users: 5 },
  ];
  assert.equal(contextEvent(events, period, DOWN).kind, INCIDENT_EVENT);
  assert.equal(contextEvent(events, period, UP).kind, ANOMALY_EVENT, 'рост VOC — к росту, а не авария');
  assert.equal(contextEvent([{ kind: ANOMALY_EVENT, direction: BELOW, date: '2026-04-30' }], period, DOWN), null, 'вне периода — нет');
  assert.equal(contextEvent(null, period, DOWN), null);
});

test('POOL-7 триггер из фильтра — сам срез, а не причина, даже если у части оценок есть второй триггер', () => {
  const rows = (mark, extraMark) => [
    ...many(130, { operations: ['Платёж'], segment: 'ММБ', mark }),
    ...many(40, { operations: ['Платёж', 'Выписка'], segment: 'СБ', mark: extraMark }),
  ];
  const pool = candidatePool(rows(5, 5), rows(3, 4));
  assert.equal(pool.candidates.some(({ name }) => name === 'Платёж'), false, '«Платёж» есть в каждой оценке — это фильтр');
  assert.ok(pool.candidates.some(({ name }) => name === 'Выписка'), 'positive control: второй триггер остаётся кандидатом');
});

test('POOL-8 вариант A: главная причина — только триггер, версия или проблема; сегмент и ОС — контекст второй строки', () => {
  /* Сегмент ММБ — 80 % оценок и забирает почти весь ΔVOC; триггер «Выписка» — конкретная причина внутри него */
  const previous = [...many(160, { segment: 'ММБ', operations: ['Выписка'], mark: 5 }), ...many(160, { segment: 'ММБ', operations: ['Вход'], mark: 5 }), ...many(80, { segment: 'СБ', operations: ['Вход'], mark: 5 })];
  const current = [...many(160, { segment: 'ММБ', operations: ['Выписка'], mark: 2 }), ...many(160, { segment: 'ММБ', operations: ['Вход'], mark: 4 }), ...many(80, { segment: 'СБ', operations: ['Вход'], mark: 5 })];
  const pool = candidatePool(previous, current);
  const segment = pool.candidates.find(({ name }) => name === 'ММБ');
  const trigger = pool.candidates.find(({ name }) => name === 'Выписка');
  assert.ok(Math.abs(segment.impact) > Math.abs(trigger.impact), 'positive control: широкий сегмент сильнее конкретного триггера');
  const conclusion = mainConclusion(pool);
  assert.equal(conclusion.main.name, 'Выписка', 'главная — конкретная причина');
  assert.equal(conclusion.second.name, 'ММБ', 'сегмент — во второй строке как контекст');
  assert.equal(conclusion.second.type, 'segment');
});
