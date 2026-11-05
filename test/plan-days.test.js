import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ABOVE_PLAN, BELOW_PLAN, IN_PLAN, planDays } from '../site/js/plan.js';
import { rating } from './helpers/ratings.js';

const PLANS = [{ channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4, max: 4.5 }];
const day = (date, ...marks) => marks.map((mark) => rating({ appeal_date: date, mark }));

test('J-85 дни считаются по VOC дня против коридора, границы включительно (D-22)', () => {
  const days = planDays([
    ...day('2026-05-01', 3), ...day('2026-05-02', 4), ...day('2026-05-03', 4, 5), ...day('2026-05-04', 5),
  ], PLANS, 'АБМ');
  assert.deepEqual({ below: days[BELOW_PLAN], in: days[IN_PLAN], above: days[ABOVE_PLAN], total: days.total }, { below: 1, in: 2, above: 1, total: 4 });
});

test('J-85 день без оценок или без записи плана не считается ни в какую сторону', () => {
  const days = planDays([...day('2026-04-30', 1), ...day('2026-05-01', 5)], PLANS, 'АБМ');
  assert.equal(days.total, 1);
  assert.equal(days[ABOVE_PLAN], 1);
  assert.equal(planDays(day('2026-05-01', 5), [], 'АБМ').total, 0, 'positive control: без плана дней нет');
  assert.equal(planDays(day('2026-05-01', 5), PLANS, 'НИБ').total, 0, 'план другого канала не применяется');
});
