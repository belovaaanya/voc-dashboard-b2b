/* Полоса событий под графиком VOC (неделя 16–22.11, «Для аналитика»): группировка по интервалам графика и типам */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVENT_LANES, eventLanes } from '../site/js/core/calendar.js';

const days = (from, count) => Array.from({ length: count }, (_, i) => {
  const d = new Date(Date.parse(`${from}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10);
  return { from: d, to: d };
});

test('eventLanes: one lane per type in EVENT_LANES order, empty types dropped, dots by bucket with counts', () => {
  const buckets = days('2026-05-01', 10);
  const events = [
    { kind: 'incident', date: '2026-05-03', days: ['2026-05-03'] },
    { kind: 'incident', date: '2026-05-03', days: ['2026-05-02', '2026-05-03'] },
    { kind: 'anomaly', date: '2026-05-06', days: ['2026-05-04', '2026-05-05', '2026-05-06'] },
    { kind: 'release', date: '2026-05-05', days: ['2026-05-05', '2026-05-09'] },
    { kind: 'rollout', date: '2026-04-20', days: ['2026-04-20'] },
  ];
  const lanes = eventLanes(events, buckets);
  assert.deepEqual(lanes.map(({ kind }) => kind), ['anomaly', 'incident', 'release'], 'порядок EVENT_LANES; раскатка вне графика — строки нет');
  const cells = Object.fromEntries(lanes.map(({ kind, cells: list }) => [kind, list.map(({ index, count }) => [index, count])]));
  assert.deepEqual(cells.incident, [[1, 1], [2, 2]], 'две аварии 03.05: одна однодневная, другая со 02.05');
  assert.deepEqual(cells.anomaly, [[3, 1], [4, 1], [5, 1]], 'серия снижения — точка в каждый её день');
  assert.deepEqual(cells.release, [[4, 1]], 'релиз — точка в день релиза, а не в день первых оценок');
  assert.equal(EVENT_LANES.find(({ kind }) => kind === 'data-loss').label, 'Провал оценок', 'тип пропусков данных — существующий «Провал оценок»');
});

test('eventLanes: a week bucket counts a multi-day event once; days outside the buckets are ignored', () => {
  const weeks = [{ from: '2026-05-04', to: '2026-05-10' }, { from: '2026-05-11', to: '2026-05-17' }];
  const series = { kind: 'data-loss', date: '2026-05-12', days: ['2026-05-07', '2026-05-08', '2026-05-11', '2026-05-12'] };
  const early = { kind: 'data-loss', date: '2026-05-01', days: ['2026-04-30', '2026-05-01'] };
  const [lane] = eventLanes([series, early], weeks);
  assert.deepEqual(lane.cells.map(({ index, count }) => [index, count]), [[0, 1], [1, 1]], 'серия через две недели — по точке в каждой, не по дню');
  assert.deepEqual(eventLanes([], weeks), []);
  assert.deepEqual(eventLanes([series], []), []);
});

test('majorEvents: order by contribution to the channel VOC; under 30 ratings — no card', async () => {
  const { majorEvents, eventImpact } = await import('../site/js/core/calendar.js');
  const buckets = days('2026-05-01', 10);
  /* Канал: 100 оценок в день по 5 баллов; в день аварии 03.05 половина — тройки (VOC дня 4,0, остальных дней 5,0) */
  let code = 0;
  const rows = buckets.flatMap(({ from: day }) => Array.from({ length: 100 }, (_, index) => ({
    appeal_date: day, voc_ccode: `c${(code += 1)}`, mark: day === '2026-05-03' && index < 50 ? 3 : 5,
  })));
  /* Серия по дням: оценки разреза и отклонение вниз (у снижения — к средней окна, у инцидента — к нижней границе плана) */
  const series = (dates, ratings, gap, voc = 4) => dates.map((date) => ({ date, ratings, gap, voc }));
  const events = [
    { kind: 'incident', date: '2026-05-03', effect: 0.12 },
    { kind: 'anomaly', date: '2026-05-05', seriesByDay: series(['2026-05-05'], 40, 0.5) },
    { kind: 'sustained-incident', date: '2026-05-08', seriesByDay: series(['2026-05-06', '2026-05-07', '2026-05-08'], 80, 0.3) },
    { kind: 'sustained-incident', date: '2026-05-09', seriesByDay: series(['2026-05-07', '2026-05-08', '2026-05-09'], 10, 1) },
    { kind: 'anomaly', date: '2026-05-10', seriesByDay: series(['2026-05-10'], 10, 1.5) },
    { kind: 'release', date: '2026-05-04' },
    { kind: 'anomaly', date: '2026-04-20', seriesByDay: series(['2026-04-20'], 90, 0.5) },
  ];
  const picked = majorEvents(events, buckets, rows);
  assert.deepEqual(picked.map(({ event }) => event.date), ['2026-05-03', '2026-05-08', '2026-05-05', '2026-05-09'],
    'авария: VOC канала 5,0 в остальные дни против 4,0 в её день; инцидент 0,3 × 240/300 больше снижения 0,5 × 40/100 ' +
    'и инцидента 1,0 × 30/300; снижение на 10 оценках, релиз и событие вне графика не берутся');
  assert.ok(Math.abs(picked[0].weight - 1) < 1e-9, String(picked[0].weight));
  assert.ok(Math.abs(picked[1].weight - 0.24) < 1e-9, String(picked[1].weight));
  assert.deepEqual([picked[0].gap, picked[2].gap, picked[2].ratings, picked[2].voc], [0.12, 0.5, 40, 4], 'карточка показывает отклонение события, а не вклад');
  /* Серия, начавшаяся до графика: доля и отклонение — только по её дням на графике */
  const early = eventImpact({ kind: 'sustained-incident', date: '2026-05-02', seriesByDay: [
    ...series(['2026-04-28', '2026-04-29', '2026-04-30'], 100, 1), ...series(['2026-05-01', '2026-05-02'], 20, 0.3)] }, rows);
  assert.ok(Math.abs(early.impact - 0.3 * 40 / 200) < 1e-9 && early.ratings === 40 && Math.abs(early.gap - 0.3) < 1e-9, JSON.stringify(early));
  assert.equal(eventImpact({ kind: 'anomaly', date: '2026-05-10', seriesByDay: series(['2026-05-10'], 29, 1) }, rows), null, 'меньше 30 оценок — не карточка');
  /* Доля аварии вне 0–100 % — ошибка источника, во вклад не идёт; 0 (шаг 10 %) и пусто — идут */
  assert.equal(eventImpact({ kind: 'incident', date: '2026-05-03', effect: -0.1 }, rows), null);
  assert.equal(eventImpact({ kind: 'incident', date: '2026-05-03', effect: 1.5 }, rows), null);
  assert.ok(eventImpact({ kind: 'incident', date: '2026-05-03', effect: 0 }, rows).impact > 0, 'positive control: 0 — «<10 %», не исключается');
  /* Вклад меньше 0,01 — не карточка; на интервал — одна, с большим вкладом */
  assert.deepEqual(majorEvents([{ kind: 'anomaly', date: '2026-05-05', seriesByDay: series(['2026-05-05'], 30, 0.03) }], buckets, rows), [],
    '0,03 × 30/100 = 0,009 — меньше 0,01');
  const sameDay = majorEvents([events[1], { ...events[1], seriesByDay: series(['2026-05-05'], 100, 0.3) }], buckets, rows);
  assert.deepEqual(sameDay.map(({ ratings }) => ratings), [100], 'разрезы одного дня — одна карточка, с большим вкладом');
});

test('placeCards: cards do not overlap each other or the line; no room — no card; at most the limit', async () => {
  const { placeCards } = await import('../site/js/core/chart-geometry.js');
  const card = { width: 100, height: 40 };
  const xs = [50, 80, 300, 600];
  const candidates = xs.map((_, index) => ({ index }));
  const row = placeCards(candidates, { xs, width: 700, card, rows: [-50] });
  assert.deepEqual(row.map(({ index }) => index), [0, 2, 3], 'вторая карточка легла бы на первую — её нет, событие остаётся точкой');
  assert.equal(row[0].rect.x, 0, 'карточка у края прижата внутрь');
  assert.equal(placeCards(candidates, { xs, width: 700, card, rows: [-50], limit: 2 }).length, 2);
  /* Ширина — по тексту карточки: узкие соседи встают, широкая карточка у правого края прижата внутрь */
  const sized = placeCards([{ index: 0, width: 60 }, { index: 2, width: 40 }, { index: 3, width: 200 }], { xs, width: 700, card, rows: [-50] });
  assert.deepEqual(sized.map(({ index }) => index), [0, 2, 3]);
  assert.deepEqual(sized.map(({ rect }) => rect.width), [60, 40, 200]);
  assert.equal(sized[2].rect.x, 500);
  /* Внутри области: горизонтальная линия на высоте 100 закрывает средний ряд */
  const line = [{ x: 0, y: 100 }, { x: 700, y: 100 }];
  const inside = placeCards([{ index: 2 }], { xs, line, width: 700, height: 200, card });
  assert.ok(inside.length === 1 && (inside[0].rect.y + card.height < 96 || inside[0].rect.y > 104), JSON.stringify(inside[0]?.rect));
  const blocked = placeCards([{ index: 2 }], { xs, line: [{ x: 0, y: 0 }, { x: 700, y: 50 }, { x: 0, y: 100 }, { x: 700, y: 150 }, { x: 0, y: 200 }], width: 700, height: 200, card });
  assert.deepEqual(blocked, [], 'линия проходит по всей высоте — места нет');
});

test('неделя 16–22.11: строки полосы — снижение, авария, инцидент, затяжное снижение, релиз и раскатка рядом, новый срез, провал оценок', () => {
  assert.deepEqual(EVENT_LANES.map(({ kind }) => kind),
    ['anomaly', 'incident', 'sustained-incident', 'long-decline', 'release', 'rollout', 'new-slice', 'data-loss']);
  assert.deepEqual(EVENT_LANES.filter(({ sizeBy }) => sizeBy === 'strength').map(({ kind }) => kind), ['anomaly', 'incident'],
    'у снижения и аварии размер — сила, у остальных — число событий');
});

test('неделя 16–22.11: сила точки — у аварии доля × часы (0 — как 5 %, вне 0–100 % — ноль), у снижения — вклад в VOC канала', async () => {
  const { eventStrength } = await import('../site/js/core/calendar.js');
  const hour = 3600;
  assert.equal(eventStrength({ kind: 'incident', effect: 0.5, duration_seconds: 2 * hour }), 1);
  assert.equal(eventStrength({ kind: 'incident', effect: 0, duration_seconds: 2 * hour }), 0.1, 'доля «<10 %» — мелкая, но не ноль');
  assert.equal(eventStrength({ kind: 'incident', effect: null, duration_seconds: hour }), 0.05, 'доля не указана — как 5 %');
  assert.equal(eventStrength({ kind: 'incident', effect: -0.2, duration_seconds: 9 * hour }), 0, 'доля некорректна — самая мелкая точка');
  assert.equal(eventStrength({ kind: 'incident', effect: 0.3 }), 0.3, 'без длительности — час');
  const buckets = days('2026-05-01', 3);
  let code = 0;
  const rows = buckets.flatMap(({ from: day }) => Array.from({ length: 100 }, () => ({ appeal_date: day, voc_ccode: `s${(code += 1)}`, mark: 5 })));
  const drop = { kind: 'anomaly', date: '2026-05-02', days: ['2026-05-02'], seriesByDay: [{ date: '2026-05-02', ratings: 50, gap: 0.2, voc: 4 }] };
  assert.ok(Math.abs(eventStrength(drop, rows) - 0.1) < 1e-9, 'падение 0,2 × половина оценок канала');
  const levels = (events) => eventLanes(events, buckets, rows).flatMap(({ cells }) => cells.map(({ level }) => level));
  assert.deepEqual(levels([drop]), [3], '0,1 балла — крупная точка (порог 0,08)');
  assert.deepEqual(levels([{ ...drop, seriesByDay: [{ date: '2026-05-02', ratings: 30, gap: 0.05, voc: 4 }] }]), [1], '0,015 — мелкая');
  assert.deepEqual(levels([{ kind: 'incident', date: '2026-05-02', effect: 0.1, duration_seconds: 3 * hour }]), [2], '0,3 — средняя');
  assert.deepEqual(levels(Array.from({ length: 4 }, () => ({ kind: 'release', date: '2026-05-02' }))), [3], 'у релиза — по числу: 4 и больше — крупная');
});

test('неделя 16–22.11: точки соседних интервалов соединены линией цвета строки, через пропуск — нет; подсказка говорит, что значит размер', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync('site/js/blocks/dynamics.js', 'utf8');
  assert.match(source, /if \(next\?\.index !== index \+ 1\) return;/, 'линия — только к соседнему интервалу');
  assert.match(source, /'Размер — число событий'/);
  assert.match(source, /'Размер — сила: вклад в VOC канала'/);
});

test('pointEvents: the point tooltip lists the strip lanes of its interval; over three — two lines and the rest as a count', async () => {
  const { pointEvents } = await import('../site/js/blocks/dynamics.js');
  const buckets = days('2026-05-01', 3);
  const events = [
    { kind: 'anomaly', date: '2026-05-02', days: ['2026-05-02'] },
    { kind: 'incident', date: '2026-05-02', days: ['2026-05-02'] },
    { kind: 'incident', date: '2026-05-02', days: ['2026-05-01', '2026-05-02'] },
    { kind: 'release', date: '2026-05-02' },
    { kind: 'rollout', date: '2026-05-02' },
    { kind: 'rollout', date: '2026-05-02' },
    { kind: 'release', date: '2026-05-01' },
  ];
  const lanes = eventLanes(events, buckets);
  const lines = ({ shown, rest }) => [shown.map(({ lane, count }) => [lane.kind, count]), rest];
  assert.deepEqual(lines(pointEvents(lanes, 1)), [[['anomaly', 1], ['incident', 2]], 3], 'четыре типа: два в порядке полосы, ещё релиз и две раскатки');
  assert.deepEqual(lines(pointEvents(lanes, 0)), [[['incident', 1], ['release', 1]], 0], 'три типа и меньше — все строки, без «ещё»');
  assert.deepEqual(lines(pointEvents(lanes, 2)), [[], 0], 'день без событий — строк нет');
  const three = eventLanes(events.filter(({ kind }) => kind !== 'rollout'), buckets);
  assert.deepEqual(lines(pointEvents(three, 1)), [[['anomaly', 1], ['incident', 2], ['release', 1]], 0], 'ровно три типа — три строки, без «ещё»');
  assert.deepEqual(lines(pointEvents([], 1)), [[], 0], 'календарь не досчитал — строк нет');
});
