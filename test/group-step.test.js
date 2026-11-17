/** J-?: один шаг на группу аналитики — URL, автоматический шаг, ближайший подходящий блоку и подпись замены. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fitStep, groupStep, isAutoStep, stepNote, stepOptions } from '../site/js/state/group-step.js';
import { readState, toSearch } from '../site/js/state/url-state.js';

const MONTH = { from: '2026-05-01', to: '2026-05-31' };
const YEARS = { from: '2023-01-01', to: '2026-05-31' };

test('шаг группы живёт в URL: пишется и читается; неизвестный не читается', () => {
  assert.equal(readState('?step=week').step, 'week');
  assert.equal(new URLSearchParams(toSearch({ step: 'month', filters: {}, local: {} })).get('step'), 'month');
  assert.equal(Object.hasOwn(readState('?step=hour'), 'step'), false);
  assert.ok(!toSearch({ channel: 'АБМ', step: null }).includes('step='), 'снятый шаг не пишется');
});

test('J-?: у «Топ проблем» свои период и шаг в URL — независимо от графика', () => {
  const state = readState('?step=day&problems-step=month&problems-from=2026-04-01&problems-to=2026-04-30&dynamics-from=2026-05-01&dynamics-to=2026-05-31');
  assert.equal(state.step, 'day');
  assert.equal(state.problemsStep, 'month');
  assert.deepEqual(state.local.problems, { preset: null, from: '2026-04-01', to: '2026-04-30' });
  assert.deepEqual(state.local.dynamics, { preset: null, from: '2026-05-01', to: '2026-05-31' });
  const back = new URLSearchParams(toSearch({ ...state, filters: {} }));
  assert.equal(back.get('problems-step'), 'month');
  assert.equal(back.get('problems-from'), '2026-04-01');
  assert.equal(back.get('step'), 'day', 'positive control: шаг графика — свой');
  assert.equal(Object.hasOwn(readState('?problems-step=hour'), 'problemsStep'), false, 'неизвестный шаг не читается');
});

test('без выбора шаг автоматический по периоду группы; на главной без кварталов', () => {
  assert.equal(groupStep(undefined, MONTH, false), 'day');
  assert.equal(groupStep(undefined, YEARS, true), 'quarter');
  assert.equal(groupStep('quarter', MONTH, false), 'month', 'квартальный из ссылки «Для аналитика» на главной — месячный');
  assert.equal(groupStep('week', MONTH, true), 'week');
  assert.deepEqual(stepOptions(false).map(({ value }) => value), ['day', 'week', 'month']);
});

test('блок берёт ближайший подходящий шаг и пишет почему', () => {
  assert.deepEqual(fitStep('day', ['week', 'month']), { step: 'week', fitted: true });
  assert.deepEqual(fitStep('quarter', ['day', 'week', 'month']), { step: 'month', fitted: true });
  assert.deepEqual(fitStep('week', ['week', 'month']), { step: 'week', fitted: false });
  assert.equal(stepNote('week', 'дни для таблицы слишком мелкие'), 'по неделям: дни для таблицы слишком мелкие');
  assert.equal(stepNote('month'), 'по месяцам');
});

test('автоматический шаг блок заменяет молча — подпись замены только у выбранного вручную', () => {
  assert.equal(isAutoStep(undefined), true);
  assert.equal(isAutoStep('week'), false);
  assert.deepEqual(fitStep('day', ['week', 'month'], { auto: true }), { step: 'week', fitted: false });
  assert.deepEqual(fitStep('day', ['week', 'month'], { auto: false }), { step: 'week', fitted: true });
});

test('новый период группы и шапки снимает ручной шаг (J-181)', () => {
  const main = readFileSync(new URL('../site/js/main.js', import.meta.url), 'utf8');
  assert.match(main, /selectionReset = id === SHARED_PERIOD \? \{[^}]*step: null/);
  assert.match(main, /onPeriodChange:[\s\S]{0,200}step: null/);
  assert.match(main, /PROBLEMS_PERIOD \? \{ problemsStep: null \}/, 'новый период «Топ проблем» снимает его ручной шаг');
  assert.match(main, /onPeriodChange:[\s\S]{0,240}problemsStep: null/);
});
