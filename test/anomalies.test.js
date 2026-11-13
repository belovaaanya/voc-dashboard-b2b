import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ABOVE,
  ANOMALY_BAND_WIDTH,
  BELOW,
  anomalyCoverage,
  anomalyWindow,
  bandVerdicts,
  compareAnomalies,
  detectAnomalies,
  isWorkingDay,
  measureEvents,
} from '../site/js/core/anomalies.js';
import { earliestDate, latestDate } from '../site/js/core/dates.js';
import { customPeriod } from '../site/js/core/period.js';
import { rating } from './helpers/ratings.js';

const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} ≠ ${expected}`);

test('AN-1 day outside mean ± √2 sample std of the window SHOULD be an anomaly, inside SHOULD not', () => {
  const verdicts = bandVerdicts([4, 5, 4, 5, 3]);

  assert.equal(verdicts[0], null);
  assert.equal(verdicts[1], null, 'одного значения в окне мало для разброса');
  assert.equal(verdicts[2].direction, null);
  assert.equal(verdicts[2].streak, 0);

  const day = verdicts[4];
  close(day.mean, 4.5, 'mean');
  close(day.std, Math.sqrt(1 / 3), 'std выборочное, n − 1');
  close(day.low, 4.5 - Math.SQRT2 * Math.sqrt(1 / 3), 'low: ширина коридора √2·σ');
  close(day.delta, -1.5, 'delta');
  close(day.deviation, -1.5 / Math.sqrt(1 / 3), 'deviation');
  assert.equal(day.direction, BELOW);
  assert.equal(day.windowValues, 4);
});

test('AN-1b default width SHOULD be √2·σ: a day beyond σ but within √2·σ is not an anomaly', () => {
  const series = [4, 5, 4, 5, 3.8];
  assert.equal(ANOMALY_BAND_WIDTH, Math.SQRT2);
  assert.equal(bandVerdicts(series)[4].direction, null);
  assert.equal(bandVerdicts(series, { width: 1 })[4].direction, BELOW);
});

test('AN-2 window SHOULD take only the previous days and skip days without data', () => {
  const windowed = bandVerdicts([-50, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 3]);
  assert.equal(windowed[11].direction, ABOVE, 'день старше окна не участвует');
  assert.equal(windowed[11].windowValues, 10);

  const gaps = bandVerdicts([1, 2, null, 5, null]);
  assert.equal(gaps[3].windowValues, 2);
  assert.equal(gaps[3].direction, ABOVE);
  assert.equal(gaps[4], null);
});

test('AN-3 streak SHOULD count consecutive days outside the band in the same direction, a gap breaks it', () => {
  const baseline = [4, 5, 4, 5, 4, 5, 4, 5, 4, 5];
  const outcome = (values) => bandVerdicts(values).slice(10).map((verdict) => verdict && [verdict.direction, verdict.streak]);

  assert.deepEqual(outcome([...baseline, 1, 1, 9]), [[BELOW, 1], [BELOW, 2], [ABOVE, 1]]);
  assert.deepEqual(outcome([...baseline, 1, null, 1]), [[BELOW, 1], null, [BELOW, 1]]);
});

test('AN-4 flat window SHOULD not flag float noise at either edge, and any change SHOULD be flagged without sigma', () => {
  const noisy = 0.1 + 0.2;
  const upper = [noisy, ...Array(9).fill(0.3)];
  assert.equal(bandVerdicts([...upper, noisy])[10].direction, null, 'верхняя граница');

  const lower = [0.30000000000000004, ...Array(9).fill(0.3000000000000001)];
  assert.equal(bandVerdicts([...lower, 0.30000000000000004])[10].direction, null, 'нижняя граница');

  const changed = bandVerdicts([...upper, 0.4])[10];
  assert.equal(changed.direction, ABOVE);
  assert.equal(changed.deviation, null);
});

test('AN-5 band SHOULD stay inside the possible range without changing the verdict', () => {
  const counts = bandVerdicts([0, 1, 0, 1, 0], { floor: 0 })[4];
  assert.equal(counts.low, 0);
  assert.equal(counts.direction, null);

  const marks = bandVerdicts([5, 4, 5, 4, 5], { ceiling: 5 })[4];
  assert.equal(marks.high, 5);
  assert.equal(marks.direction, null);
});

test('AN-6 working days SHOULD be Monday to Friday', () => {
  assert.deepEqual(
    ['2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04'].map(isWorkingDay),
    [true, false, false, true],
  );
});

const history = ['2026-04-17', '2026-04-20', '2026-04-21', '2026-04-22', '2026-04-23', '2026-04-24', '2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30'];
const period = customPeriod('2026-05-01', '2026-05-04');
const twoTriggers = ['Отправка платежа', 'Подтверждение платежа'];

function sample() {
  const rows = history.flatMap((date, index) => [
    rating({ appeal_date: date, mark: index % 2 ? 4 : 5, problem: index % 2 ? 'Выписка' : null }),
    rating({ appeal_date: date, mark: index % 2 ? 5 : 4, segment: 'СБ' }),
  ]);
  for (let index = 0; index < 5; index += 1) rows.push(rating({ appeal_date: '2026-04-25', mark: 1, problem: 'Выписка' }));
  for (let index = 0; index < 3; index += 1) {
    rows.push(rating({ appeal_date: '2026-05-01', mark: 1, problem: 'Выписка', problem_type: 'Ошибка', operations: twoTriggers }));
  }
  rows.push(rating({ appeal_date: '2026-05-01', mark: 4, segment: 'СБ' }));
  rows.push(rating({ appeal_date: '2026-05-02', mark: 1, segment: 'СБ' }));
  rows.push(rating({ appeal_date: '2026-05-04', mark: 4, segment: 'СБ' }));
  rows.push(rating({ appeal_date: '2026-05-04', mark: 5, segment: 'СБ' }));
  return rows;
}

const reference = {
  operations: {
    АБМ: {
      'Отправка платежа': { kp: 'Платежи', product: 'Платёжное поручение' },
      'Подтверждение платежа': { kp: 'Платежи', product: 'Платёжное поручение' },
    },
  },
  plan: [{ channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4.5, max: 4.9 }],
};

const anomalies = detectAnomalies({ rows: sample(), reference, period, channel: 'АБМ', dataEnd: '2026-05-04' });
const find = (metric, dimension, key, date = '2026-05-01') =>
  anomalies.find((anomaly) => anomaly.metric === metric && anomaly.dimension === dimension && anomaly.key === key && anomaly.date === date);

test('AN-7 VOC SHOULD be tracked by channel, segment, operation and product over working days only', () => {
  for (const [dimension, key] of [['channel', 'АБМ'], ['segment', 'ММБ'], ['trigger', 'Отправка платежа'], ['product', 'Платёжное поручение']]) {
    assert.equal(find('voc', dimension, key)?.direction, BELOW, `${dimension}/${key}`);
  }

  const channel = find('voc', 'channel', 'АБМ');
  close(channel.value, 7 / 4, 'VOC дня по оценкам канала');
  close(channel.mean, 4.5, 'субботние единицы не попали в окно');
  assert.equal(channel.windowValues, 10);
  assert.equal(channel.channel, 'АБМ');

  assert.equal(find('voc', 'segment', 'ММБ').ratings, 3, 'оценки сегмента, а не всего дня');
  assert.equal(find('voc', 'product', 'Платёжное поручение').ratings, 4, 'два триггера одного продукта — одна оценка');
  assert.ok(anomalies.every(({ date }) => isWorkingDay(date)), 'выходные не оцениваются');
});

test('AN-8 frequency SHOULD count ratings per working day in every slice, so vanished ratings show up', () => {
  const problem = find('frequency', 'problem', 'Выписка');
  assert.equal(problem.value, 3);
  close(problem.mean, 0.5, 'дни без упоминаний — нули');
  assert.equal(problem.ratings, 4, 'оценок канала за день');

  assert.equal(find('frequency', 'problem_type', 'Ошибка').deviation, null, 'метки раньше не было');

  const vanished = find('frequency', 'segment', 'ММБ', '2026-05-04');
  assert.equal(vanished.value, 0);
  assert.equal(vanished.direction, BELOW);
  assert.equal(find('voc', 'segment', 'ММБ', '2026-05-04'), undefined, 'без оценок VOC не определён');

  assert.ok(anomalies.every(({ key }) => key !== 'Без разметки'));
  assert.ok(anomalies.every(({ date }) => date >= period.from), 'дни окна не попадают в результат');
});

test('AN-9 plan SHOULD be attached to channel and segment VOC only', () => {
  assert.equal(find('voc', 'channel', 'АБМ').planStatus, 'below');
  assert.equal(find('voc', 'channel', 'АБМ').plan.max, 4.9);
  assert.equal(find('voc', 'segment', 'ММБ').plan.max, 4.9, 'своей записи у сегмента нет — коридор канала (R-32)');
  assert.equal(find('voc', 'trigger', 'Отправка платежа').plan.min, 4.5, 'J-14: триггер сравнивается с планом канала');
  assert.equal(find('frequency', 'channel', 'АБМ', '2026-05-01')?.plan ?? null, null);
});

test('AN-9b plan SHOULD follow the filters that narrowed the rows, like the metric card (D-42)', () => {
  const plans = {
    ...reference,
    plan: [...reference.plan, { channel: 'АБМ', segment: 'ММБ', period_from: '2026-05-01', period_to: '2026-05-31', min: 4.6, max: 5 }],
  };
  const detect = (filters) => detectAnomalies({ rows: sample(), reference: plans, period, channel: 'АБМ', dataEnd: '2026-05-04', filters });
  const channelPlan = (filters) => detect(filters).find((item) => item.metric === 'voc' && item.dimension === 'channel' && item.date === '2026-05-01').plan;
  const segmentPlan = (filters) => detect(filters).find((item) => item.metric === 'voc' && item.dimension === 'segment' && item.key === 'ММБ' && item.date === '2026-05-01').plan;

  assert.equal(channelPlan(undefined).min, 4.5, 'без фильтров — план канала');
  assert.equal(channelPlan({ segment: ['ММБ'] }).min, 4.5, 'J-14: план канала');
  assert.equal(channelPlan({ segment: ['ММБ', 'СБ'] }).min, 4.5);
  assert.equal(channelPlan({ trigger: ['Отправка платежа'] }).min, 4.5);
  assert.equal(segmentPlan({ segment: ['ММБ'] }).min, 4.5);
  assert.equal(segmentPlan({ domain: ['Платежи'] }).min, 4.5);
});

test('AN-10 days after the export end or the period SHOULD not be evaluated', () => {
  const rows = [...sample(), rating({ appeal_date: '2026-05-05', mark: 1 })];
  const cut = detectAnomalies({ rows, reference, period, channel: 'АБМ', dataEnd: '2026-05-05' });
  assert.ok(cut.every(({ date }) => date <= period.to));

  const early = detectAnomalies({ rows: sample(), reference, period, channel: 'АБМ', dataEnd: '2026-05-01' });
  assert.ok(early.length > 0);
  assert.ok(early.every(({ date }) => date === '2026-05-01'), 'после конца выгрузки нули частотности выдуманы');

  const unbounded = detectAnomalies({ rows: sample(), reference, period: customPeriod('2026-05-01', '2026-05-08'), channel: 'АБМ' });
  assert.ok(unbounded.every(({ date }) => date <= '2026-05-04'), 'без dataEnd выгрузка кончается на последней оценке');

  const late = detectAnomalies({ rows: sample(), reference, period: customPeriod('2026-04-01', '2026-05-01'), channel: 'АБМ', dataEnd: '2026-05-04' });
  assert.ok(late.every(({ date }) => date >= '2026-04-17'), 'до первой оценки канала дней нет');
});

test('AN-11 anomalies SHOULD be ordered by date, then by sigma, flat windows after, then channel and track', () => {
  const at = (date, deviation, extra = {}) => ({ date, deviation, channel: 'АБМ', metric: 'voc', dimension: 'channel', key: 'АБМ', ...extra });
  const ordered = [
    at('2026-05-01', -1.2),
    at('2026-05-04', 1.1),
    at('2026-05-01', null),
    at('2026-05-01', 3),
    at('2026-05-01', 3, { channel: 'НИБ' }),
    at('2026-05-01', 3, { metric: 'frequency' }),
    at('2026-05-01', 3, { dimension: 'segment', key: 'СБ' }),
    at('2026-05-01', 3, { dimension: 'segment', key: 'КИБ' }),
  ].sort(compareAnomalies);

  assert.deepEqual(
    ordered.map(({ date, deviation, channel, metric, dimension, key }) => [date, deviation, channel, metric, dimension, key]),
    [
      ['2026-05-04', 1.1, 'АБМ', 'voc', 'channel', 'АБМ'],
      ['2026-05-01', 3, 'АБМ', 'voc', 'channel', 'АБМ'],
      ['2026-05-01', 3, 'АБМ', 'voc', 'segment', 'КИБ'],
      ['2026-05-01', 3, 'АБМ', 'voc', 'segment', 'СБ'],
      ['2026-05-01', 3, 'АБМ', 'frequency', 'channel', 'АБМ'],
      ['2026-05-01', 3, 'НИБ', 'voc', 'channel', 'АБМ'],
      ['2026-05-01', -1.2, 'АБМ', 'voc', 'channel', 'АБМ'],
      ['2026-05-01', null, 'АБМ', 'voc', 'channel', 'АБМ'],
    ],
  );
});

test('AN-12 export bounds SHOULD be the earliest and latest rating dates, empty for no rows', () => {
  const rows = [rating({ appeal_date: '2026-05-04' }), rating({ appeal_date: '2026-04-17' }), rating({ appeal_date: '2026-05-01' })];
  assert.equal(earliestDate(rows), '2026-04-17');
  assert.equal(latestDate(rows), '2026-05-04');
  assert.equal(earliestDate([]), '');
});

test('AN-13 window of a day SHOULD be the previous working days of its band, weekends skipped', () => {
  assert.deepEqual(anomalyWindow('2026-05-04'), { from: '2026-04-20', to: '2026-05-01' });
  assert.deepEqual(anomalyWindow('2026-05-02', 2), { from: '2026-04-30', to: '2026-05-01' }, 'у субботы окно — будни до неё');

  const channel = find('voc', 'channel', 'АБМ');
  const { from, to } = anomalyWindow(channel.date);
  const windowDays = new Set(sample().filter(({ appeal_date: date }) => date >= from && date <= to && isWorkingDay(date)).map(({ appeal_date: date }) => date));
  assert.equal(windowDays.size, channel.windowValues, 'те же дни, что у коридора');
});

test('AN-14 coverage SHOULD count working days of the period and those with a window', () => {
  const coverage = (from, to) => anomalyCoverage({ rows: sample(), period: customPeriod(from, to), dataEnd: '2026-05-04' });
  assert.deepEqual(coverage('2026-05-01', '2026-05-04'), { workingDays: 2, evaluatedDays: 2 });
  assert.deepEqual(coverage('2026-05-02', '2026-05-03'), { workingDays: 0, evaluatedDays: 0 });
  assert.deepEqual(coverage('2026-04-17', '2026-04-21'), { workingDays: 3, evaluatedDays: 1 }, 'окно набирается с третьего рабочего дня');
  assert.deepEqual(coverage('2026-05-05', '2026-05-08'), { workingDays: 0, evaluatedDays: 0 }, 'после конца выгрузки дни не оцениваются');
});

test('AN-15 a row with the same ratings as a slice to its left on the day and in the window SHOULD name it as the original (D-49)', () => {
  const channel = { dimension: 'channel', key: 'АБМ' };
  assert.deepEqual(find('voc', 'trigger', 'Отправка платежа').duplicateOf, channel, 'триггер есть у каждой оценки выборки');
  assert.deepEqual(find('voc', 'product', 'Платёжное поручение').duplicateOf, channel, 'остаётся самый левый разрез');
  assert.equal(find('voc', 'segment', 'ММБ').duplicateOf, null, 'у части дней есть оценки СБ');
  assert.equal(find('voc', 'channel', 'АБМ').duplicateOf, null);
  assert.equal(find('frequency', 'problem', 'Выписка').duplicateOf, null);
  assert.ok(anomalies.every((anomaly) => !('members' in anomaly)), 'служебные номера оценок наружу не выходят');
});

test('AN-15 complaints SHOULD not hide behind volume, and a row with its own plan verdict SHOULD stay', () => {
  const rows = history.flatMap((date) => [
    rating({ appeal_date: date, mark: 5 }),
    rating({ appeal_date: date, mark: 5, segment: 'СБ', operations: ['Выписка'] }),
  ]);
  for (let index = 0; index < 3; index += 1) {
    rows.push(rating({ appeal_date: '2026-05-01', mark: 1, segment: 'СБ', operations: ['Выписка', 'Сверка'], problem: 'Выписка', problem_type: 'Ошибка' }));
  }
  const plans = { plan: [...reference.plan, { channel: 'АБМ', segment: 'СБ', period_from: '2026-05-01', period_to: '2026-05-31', min: 1, max: 5 }] };
  const found = detectAnomalies({ rows, reference: plans, period, channel: 'АБМ', dataEnd: '2026-05-04' });
  const of = (metric, dimension, key) => found.find((anomaly) => anomaly.metric === metric && anomaly.dimension === dimension && anomaly.key === key && anomaly.date === '2026-05-01');

  assert.equal(of('frequency', 'trigger', 'Сверка').value, 3, 'у триггера те же три оценки, что у проблемы');
  assert.equal(of('frequency', 'problem', 'Выписка').duplicateOf, null, 'рост жалоб не прячется за ростом числа оценок');
  assert.deepEqual(of('frequency', 'problem_type', 'Ошибка').duplicateOf, { dimension: 'problem', key: 'Выписка' });

  const onlySegment = rows.filter(({ segment }) => segment === 'СБ');
  const segmentRow = detectAnomalies({ rows: onlySegment, reference: plans, period, channel: 'АБМ', dataEnd: '2026-05-04' })
    .find((anomaly) => anomaly.metric === 'voc' && anomaly.dimension === 'segment' && anomaly.date === '2026-05-01');
  assert.equal(segmentRow.planStatus, 'below', 'J-14: единый план канала');
  assert.deepEqual(segmentRow.duplicateOf, { dimension: 'channel', key: 'АБМ' }, 'тот же срез и тот же план — повтор');
});

test('AN-15 equal numbers on different ratings SHOULD not count as a duplicate', () => {
  const rows = history.flatMap((date, index) => [
    rating({ appeal_date: date, mark: 5, problem: 'А' }),
    rating({ appeal_date: date, mark: 5, problem: index % 2 ? 'Б1' : 'Б2', problem_type: 'В' }),
    rating({ appeal_date: date, mark: 5, segment: 'СБ', operations: ['Выписка'] }),
  ]);
  for (const problem of ['А', 'А', 'А']) rows.push(rating({ appeal_date: '2026-05-01', mark: 5, problem }));
  for (const problem of ['Б1', 'Б1', 'Б1']) rows.push(rating({ appeal_date: '2026-05-01', mark: 5, problem, problem_type: 'В' }));
  const found = detectAnomalies({ rows, reference, period, channel: 'АБМ', dataEnd: '2026-05-04' });
  const of = (dimension, key) => found.find((anomaly) => anomaly.metric === 'frequency' && anomaly.dimension === dimension && anomaly.key === key && anomaly.date === '2026-05-01');

  assert.deepEqual([of('problem', 'А').value, of('problem_type', 'В').value], [3, 3], 'числа совпадают');
  assert.equal(of('problem_type', 'В').duplicateOf, null, 'оценки разные — строка своя');

  const single = rows.map((row) => (row.problem === 'Б2' ? { ...row, problem: 'Б1' } : row));
  const echo = detectAnomalies({ rows: single, reference, period, channel: 'АБМ', dataEnd: '2026-05-04' })
    .find((anomaly) => anomaly.dimension === 'problem_type' && anomaly.key === 'В' && anomaly.date === '2026-05-01');
  assert.deepEqual(echo?.duplicateOf, { dimension: 'problem', key: 'Б1' }, 'категория из одной проблемы повторяет её');
});

test('AN-15 two keys of one slice on the same ratings SHOULD both stay: each names its own operation', () => {
  const together = ['Отправка платежа', 'Подтверждение платежа'];
  const rows = history.flatMap((date) => [
    rating({ appeal_date: date, mark: 5, operations: together }),
    rating({ appeal_date: date, mark: 4, operations: ['Выписка'] }),
  ]);
  for (let index = 0; index < 3; index += 1) rows.push(rating({ appeal_date: '2026-05-01', mark: 1, operations: together }));
  const triggers = detectAnomalies({ rows, period, channel: 'АБМ', dataEnd: '2026-05-04' })
    .filter((anomaly) => anomaly.metric === 'voc' && anomaly.dimension === 'trigger' && anomaly.date === '2026-05-01');

  assert.deepEqual(triggers.map(({ key, duplicateOf }) => [key, duplicateOf]), [
    ['Отправка платежа', null],
    ['Подтверждение платежа', null],
  ], 'не копии ни друг друга, ни сегмента');
});

test('R-42 OS SHOULD be tracked for VOC and frequency under its header label, the main negative category for frequency only', () => {
  const rows = history.flatMap((date, index) => [
    rating({ appeal_date: date, mark: 5, device_os: 'and', category: index % 2 ? 'Платежи' : null }),
    rating({ appeal_date: date, mark: 5, device_os: 'ios', segment: 'СБ', operations: ['Выписка'] }),
  ]);
  for (let index = 0; index < 3; index += 1) {
    rows.push(rating({ appeal_date: '2026-05-01', mark: 1, device_os: 'ios', segment: 'СБ', operations: ['Выписка'], category: 'Платежи' }));
  }
  rows.push(rating({ appeal_date: '2026-05-01', mark: 5, device_os: 'and' }));
  const found = detectAnomalies({ rows, reference, period, channel: 'АБМ', dataEnd: '2026-05-04' });
  const of = (metric, dimension, key) => found.find((anomaly) => anomaly.metric === metric && anomaly.dimension === dimension && anomaly.key === key && anomaly.date === '2026-05-01');

  assert.equal(of('voc', 'os', 'iOS')?.direction, BELOW, 'ключ ОС — подпись фильтра шапки, а не код выгрузки');
  assert.equal(of('frequency', 'os', 'iOS')?.direction, ABOVE);
  assert.equal(of('voc', 'os', 'ios'), undefined);
  const category = of('frequency', 'category', 'Платежи');
  assert.equal(category?.direction, ABOVE);
  assert.equal(category.value, 3);
  assert.ok(found.every(({ metric, dimension }) => !(metric === 'voc' && dimension === 'category')), 'VOC по категории не отслеживается');
  assert.ok(found.every(({ key }) => key !== 'Без разметки'), 'оценка без ОС или категории разреза не образует');
  assert.deepEqual(of('voc', 'os', 'iOS').duplicateOf, { dimension: 'segment', key: 'СБ' }, 'iOS — те же оценки, что СБ: строка повторяет сегмент (D-49)');
  assert.equal(of('frequency', 'os', 'iOS').duplicateOf?.dimension, 'segment');
});

/*
  Праздник в будний день — выходной таблицы аномалий: 1 мая 2026 — пятница, оценок нет, как в любой праздник.
  Без правила этот ноль — провал частотности канала и расширенный коридор на 10 рабочих дней вперёд
*/
test('AN-HOL праздник в будни не даёт провала частотности и не входит в окно таблицы аномалий', () => {
  const workdays = ['2026-04-16', '2026-04-17', '2026-04-20', '2026-04-21', '2026-04-22', '2026-04-23', '2026-04-24', '2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30', '2026-05-04'];
  const rows = workdays.flatMap((date) => [5, 5, 4, 5].map((mark) => rating({ appeal_date: date, mark })));
  const period = customPeriod('2026-05-01', '2026-05-04');
  const detect = (holidaysAsRest) => detectAnomalies({ rows, period, channel: 'АБМ', dataEnd: '2026-05-04', holidaysAsRest });
  const holidayDrop = (anomalies) => anomalies.find(({ date, metric, dimension }) => date === '2026-05-01' && metric === 'frequency' && dimension === 'channel');

  assert.ok(holidayDrop(detect(false)), 'positive control: без правила пустой праздник — провал частотности');
  const table = detect(true);
  assert.equal(holidayDrop(table), undefined, 'праздник — выходной: провала нет');
  assert.equal(table.filter(({ date }) => date === '2026-05-04').length, 0, 'понедельник после праздника в обычном коридоре: праздник не расширил окно');

  /* Дельта VOC события — к прошлому рабочему дню, а не к празднику с парой оценок */
  const withHoliday = [...rows, rating({ appeal_date: '2026-05-01', mark: 1 }), ...[1, 1, 1].map(() => rating({ appeal_date: '2026-05-04', mark: 1 }))];
  const [event] = measureEvents({
    anomalies: detectAnomalies({ rows: withHoliday, period, channel: 'АБМ', dataEnd: '2026-05-04', holidaysAsRest: true })
      .filter(({ date, metric, dimension }) => date === '2026-05-04' && metric === 'voc' && dimension === 'channel'),
    rows: withHoliday, period, minimumRatings: 0, holidaysAsRest: true,
  });
  assert.equal(event?.previousDay, '2026-04-30', 'прошлый рабочий день — четверг, а не праздничная пятница');
});
