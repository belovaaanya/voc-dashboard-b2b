import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { SURVEY_STEPS, isWholeMonth, surveyConversion } from '../site/js/core/conversion.js';
import { negativeFeedbackShare } from '../site/js/core/metrics.js';
import { rating } from './helpers/ratings.js';

const byKey = (steps) => Object.fromEntries(steps.map(({ key, count, share }) => [key, { count, share }]));

test('CONV-1 ступени: MAU и опрос — нет в выгрузке, остальные — из оценок среза; доли от «поставили оценку»', () => {
  const ratings = [
    rating({ mark: 5, has_feedback: true }),
    rating({ mark: 4, has_feedback: false }),
    rating({ mark: 3, has_feedback: true }),
    rating({ mark: 2, has_feedback: false }),
    rating({ mark: 1, has_feedback: true }),
  ];
  const steps = byKey(surveyConversion(ratings));
  assert.deepEqual(steps.mau, { count: null, share: null }, 'MAU в выгрузке нет — «—», а не ноль');
  assert.deepEqual(steps.sent, { count: null, share: null });
  assert.deepEqual(steps.rated, { count: 5, share: 100 });
  assert.deepEqual(steps.negative, { count: 3, share: 60 }, 'сниженные — 1–3, а не 1–2');
  assert.deepEqual(steps.feedback, { count: 2, share: 40 }, 'обратная связь только у сниженных: пятёрка с комментарием не в счёт');
  assert.deepEqual(surveyConversion(ratings).map(({ key }) => key), SURVEY_STEPS.map(({ key }) => key), 'порядок ступеней — от аудитории к причине');
});

test('CONV-2 «с комментарием или обзвоном» — тот же признак, что доля с обратной связью у 1–3', () => {
  const ratings = [1, 2, 3, 3, 5].map((mark, index) => rating({ mark, has_feedback: index % 2 === 0 }));
  const { negative, feedback } = byKey(surveyConversion(ratings));
  assert.equal(feedback.count * 100 / negative.count, negativeFeedbackShare(ratings));
  assert.equal(feedback.count <= negative.count && negative.count <= 5, true, 'ступени не растут вниз по воронке');
});

test('CONV-3 без оценок доли не определены, а ступени — нули', () => {
  const steps = byKey(surveyConversion([]));
  assert.deepEqual(steps.rated, { count: 0, share: null });
  assert.deepEqual(steps.feedback, { count: 0, share: null });
});

test('CONV-4 целый месяц — с 1-го по последний день, закончившийся; иначе карточка «Дни относительно плана»', () => {
  assert.equal(isWholeMonth({ from: '2026-05-01', to: '2026-05-31', complete: true }), true);
  assert.equal(isWholeMonth({ from: '2026-02-01', to: '2026-02-28' }), true, 'февраль невисокосного года');
  assert.equal(isWholeMonth({ from: '2028-02-01', to: '2028-02-28' }), false, 'високосный: 29-е не включено');
  assert.equal(isWholeMonth({ from: '2026-05-01', to: '2026-05-13', complete: false }), false, 'текущий месяц, ещё идёт');
  assert.equal(isWholeMonth({ from: '2026-05-01', to: '2026-05-31', complete: false }), false);
  assert.equal(isWholeMonth({ from: '2026-05-02', to: '2026-05-31' }), false);
  assert.equal(isWholeMonth({ from: '2026-04-01', to: '2026-05-31' }), false, 'два месяца — не месяц');
  assert.equal(isWholeMonth({ from: '2026-04-01', to: '2026-06-30' }), false, 'квартал');
  assert.equal(isWholeMonth(null), false);
});

test('CONV-5 карточка: у аналитика за целый месяц — «Конверсия опроса», за неполный — дни плана', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { renderPlanDays } = await import('../site/js/blocks/plan-days.js');
  const render = (period, analyst = true) => {
    const view = { titles: [] };
    const block = {
      element: { classList: { toggle: (name, on) => { view.conversion = on; } } },
      setTitle: (title) => view.titles.push(title), setHead: (head) => { view.head = head; }, setState: (state, text) => { view.state = text ?? state; },
      setContent: (node) => { view.content = node; },
    };
    renderPlanDays(block, { slice: [rating({ mark: 5 }), rating({ mark: 2, has_feedback: true })], period, state: { channel: 'АБМ' }, reference: { plan: [] }, analyst });
    return view;
  };
  const month = render({ from: '2026-05-01', to: '2026-05-31', complete: true });
  assert.equal(month.conversion, true);
  assert.deepEqual(month.titles, ['Конверсия опроса']);
  const steps = month.content.querySelectorAll('.conversion__step');
  assert.equal(steps.length, 5);
  assert.equal(steps[0].querySelector('.value-empty').textContent, '—', 'MAU — прочерк, а не ноль');
  assert.equal(steps[2].querySelector('.conversion__value').textContent, '2');
  assert.match(steps[4].querySelector('.conversion__share').textContent, /^50,0\s%$/);
  assert.equal(steps[4].title, 'С комментарием или обзвоном');
  const part = render({ from: '2026-05-01', to: '2026-05-13', complete: false });
  assert.equal(part.conversion, false);
  assert.deepEqual(part.titles, ['Дни относительно плана']);
});

test('CONV-6 месяц целый только при данных за весь месяц: обрыв выгрузки и месяц до её начала — дни плана', () => {
  const month = { from: '2026-11-01', to: '2026-11-30', complete: true };
  const covered = [rating({ appeal_date: '2026-10-20' }), rating({ appeal_date: '2026-11-30' })];
  assert.equal(isWholeMonth(month, covered), true);
  assert.equal(isWholeMonth(month, [rating({ appeal_date: '2026-10-20' }), rating({ appeal_date: '2026-11-13' })]), false, 'выгрузка до 13.11 — не месяц');
  assert.equal(isWholeMonth(month, [rating({ appeal_date: '2026-11-05' }), rating({ appeal_date: '2026-12-02' })]), false, 'выгрузка начинается посреди месяца');
  assert.equal(isWholeMonth(month, []), false);
});

test('CONV-7 признак обратной связи не вычислен — ступень «—», а не ноль', () => {
  const steps = byKey(surveyConversion([rating({ mark: 2 }), rating({ mark: 5, has_feedback: true })]));
  assert.deepEqual(steps.feedback, { count: null, share: null });
  assert.equal(steps.negative.count, 1);
});

test('CONV-8 главная: конверсия за любой период — неполный месяц считается по срезу, в подписи — период', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { renderPlanDays } = await import('../site/js/blocks/plan-days.js');
  const view = { titles: [] };
  const block = {
    element: { classList: { toggle: (name, on) => { view.conversion = on; } } },
    setTitle: (title) => view.titles.push(title), setHead: (head) => { view.head = head; }, setState() {}, setContent: (node) => { view.content = node; },
  };
  const slice = [rating({ mark: 5, appeal_date: '2026-11-03' }), rating({ mark: 3, has_feedback: false, appeal_date: '2026-11-05' }), rating({ mark: 1, has_feedback: true, appeal_date: '2026-11-09' })];
  renderPlanDays(block, { slice, rows: slice, period: { from: '2026-11-01', to: '2026-11-09', complete: false }, state: { channel: 'АБМ' }, reference: { plan: [] }, analyst: false });
  assert.equal(view.conversion, true, 'на главной — конверсия и за неполный месяц');
  assert.deepEqual(view.titles, ['Конверсия опроса']);
  assert.equal(view.head.note, 'за 01.11–09.11.26, от оценивших', 'период назван: ступени — не за месяц');
  const values = [...view.content.querySelectorAll('.conversion__value')].map((node) => node.textContent);
  assert.deepEqual(values, ['3', '2', '1'], 'оценки, сниженные и с ОС — по срезу периода');
  assert.match(view.content.querySelectorAll('.conversion__share')[4].textContent, /^33,3\s%$/);
});

test('CONV-beam маска луча гаснет к краям рамки и по ширине, и по высоте: у широкой части нет жёсткого верха и низа', () => {
  const css = readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  const body = css.match(/\.conversion__beam\s*\{([^}]*)\}/)[1].replace(/\s+/g, ' ');
  const mask = body.match(/mask-image:([^;]+);/)[1];
  const gradients = [...mask.matchAll(/linear-gradient\((\d+)deg,\s*(.*?)\)(?=\s*(?:,\s*linear-gradient|$))/g)].map(([, angle, stops]) => ({ angle: Number(angle), stops }));
  assert.ok(gradients.some(({ angle }) => angle === 90), 'positive control: затухание по ширине на месте');
  const vertical = gradients.find(({ angle }) => angle === 180);
  assert.ok(vertical, 'есть затухание по высоте');
  assert.match(vertical.stops, /^transparent,/, 'верх рамки прозрачный');
  assert.match(vertical.stops, /,\s*transparent$/, 'низ рамки прозрачный');
  assert.match(body, /mask-composite:\s*intersect/, 'маски пересекаются: края гаснут по обеим осям');
});
