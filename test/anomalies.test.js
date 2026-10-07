import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ABOVE, BELOW, bandVerdicts, compareAnomalies, detectAnomalies } from '../site/js/anomalies.js';
import { customPeriod } from '../site/js/period.js';
import { rating } from './helpers/ratings.js';

const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} ≠ ${expected}`);

test('AN-1 day outside mean ± sample std of the window SHOULD be an anomaly, inside SHOULD not', () => {
  const verdicts = bandVerdicts([4, 5, 4, 5, 3]);

  assert.equal(verdicts[0], null);
  assert.equal(verdicts[1], null, 'одного значения в окне мало для разброса');
  assert.equal(verdicts[2].direction, null);
  assert.equal(verdicts[2].streak, 0);

  const day = verdicts[4];
  close(day.mean, 4.5, 'mean');
  close(day.std, Math.sqrt(1 / 3), 'std выборочное, n − 1');
  close(day.low, 4.5 - Math.sqrt(1 / 3), 'low');
  close(day.delta, -1.5, 'delta');
  close(day.deviation, -1.5 / Math.sqrt(1 / 3), 'deviation');
  assert.equal(day.direction, BELOW);
  assert.equal(day.windowValues, 4);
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

test('AN-3 streak SHOULD count consecutive days outside the band in the same direction', () => {
  const baseline = [4, 5, 4, 5, 4, 5, 4, 5, 4, 5];
  const verdicts = bandVerdicts([...baseline, 1, 1, 9, null, 1]);

  assert.deepEqual(
    verdicts.slice(10).map((verdict) => verdict && [verdict.direction, verdict.streak]),
    [[BELOW, 1], [BELOW, 2], [ABOVE, 1], null, [BELOW, 1]],
  );
});

test('AN-4 flat window SHOULD not flag float noise, and any change SHOULD be flagged without sigma', () => {
  const noisy = 0.1 + 0.2;
  const flat = [noisy, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3];
  assert.equal(bandVerdicts([...flat, noisy])[10].direction, null, 'та же 0,3 с хвостом float — не аномалия');

  const changed = bandVerdicts([...flat, 0.4])[10];
  assert.equal(changed.direction, ABOVE);
  assert.equal(changed.deviation, null);
});

const period = customPeriod('2026-05-01', '2026-05-01');
const history = ['2026-04-21', '2026-04-22', '2026-04-23', '2026-04-24', '2026-04-25', '2026-04-26', '2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30'];

function sample() {
  const rows = history.flatMap((date, index) => [
    rating({ appeal_date: date, mark: index % 2 ? 4 : 5, problem: index % 2 ? 'Выписка' : null }),
    rating({ appeal_date: date, mark: index % 2 ? 5 : 4, segment: 'СБ' }),
  ]);
  for (let index = 0; index < 3; index += 1) {
    rows.push(rating({ appeal_date: '2026-05-01', mark: 1, problem: 'Выписка', problem_type: 'Ошибка' }));
  }
  rows.push(rating({ appeal_date: '2026-05-01', mark: 4, segment: 'СБ' }));
  return rows;
}

const reference = {
  operations: { АБМ: { 'Отправка платежа': { kp: 'Платежи', product: 'Платёжное поручение' } } },
  plan: [{ channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4.5, max: 4.9 }],
};

const anomalies = detectAnomalies({ rows: sample(), reference, period, channel: 'АБМ' });
const find = (dimension, key) => anomalies.find((anomaly) => anomaly.dimension === dimension && anomaly.key === key);

test('AN-5 VOC SHOULD be tracked by channel, segment, operation and product', () => {
  for (const [dimension, key] of [['channel', 'АБМ'], ['segment', 'ММБ'], ['trigger', 'Отправка платежа'], ['product', 'Платёжное поручение']]) {
    const anomaly = find(dimension, key);
    assert.ok(anomaly, `${dimension}/${key}`);
    assert.equal(anomaly.metric, 'voc');
    assert.equal(anomaly.direction, BELOW);
  }
  close(find('channel', 'АБМ').value, 7 / 4, 'VOC дня по оценкам канала');
  assert.equal(find('channel', 'АБМ').ratings, 4);
  assert.equal(find('segment', 'СБ'), undefined, 'СБ остался в коридоре');
});

test('AN-6 frequency SHOULD count rating mentions per day, with zero on days without the label', () => {
  const problem = find('problem', 'Выписка');
  assert.equal(problem.metric, 'frequency');
  assert.equal(problem.value, 3);
  close(problem.mean, 0.5, 'дни без упоминаний — нули, а не пропуски');
  assert.equal(problem.windowValues, 10);
  assert.equal(problem.ratings, 4, 'оценок канала за день');

  assert.ok(anomalies.every(({ key }) => key !== 'Без разметки'));
  assert.ok(anomalies.every(({ date }) => date >= period.from), 'дни окна не попадают в результат');
});

test('AN-7 plan SHOULD be attached to channel and segment VOC only', () => {
  assert.equal(find('channel', 'АБМ').planStatus, 'below');
  assert.equal(find('channel', 'АБМ').plan.min, 4.5);
  assert.equal(find('segment', 'ММБ').plan, null, 'записи плана для сегмента нет');
  assert.equal(find('trigger', 'Отправка платежа').plan, null);
  assert.equal(find('problem', 'Выписка').plan, null);
});

test('AN-8 day without channel ratings SHOULD be a gap in the window, not a zero', () => {
  const rows = sample().filter(({ appeal_date: date }) => date !== '2026-04-25');
  const problem = detectAnomalies({ rows, reference, period, channel: 'АБМ' }).find(({ key }) => key === 'Выписка');
  assert.equal(problem.windowValues, 9);
});

test('AN-9 anomalies SHOULD be ordered by date, then by strength, flat window first', () => {
  const at = (date, deviation) => ({ date, deviation, dimension: 'channel', key: 'АБМ' });
  const ordered = [at('2026-05-01', -1.2), at('2026-05-02', 1.1), at('2026-05-01', null), at('2026-05-01', 3)].sort(compareAnomalies);

  assert.deepEqual(ordered.map(({ date, deviation }) => [date, deviation]), [
    ['2026-05-02', 1.1],
    ['2026-05-01', null],
    ['2026-05-01', 3],
    ['2026-05-01', -1.2],
  ]);
});
