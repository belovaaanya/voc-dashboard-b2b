import { test } from 'node:test';
import assert from 'node:assert/strict';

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
  /* «Для аналитика» карточка узкая: ступени «—» (MAU, опрос) не показаны, три колонки */
  assert.match(month.content.attributes.class, /conversion--compact/);
  const steps = month.content.querySelectorAll('.conversion__step');
  assert.equal(steps.length, 3, 'узкая карточка — только ступени с данными');
  assert.equal(steps[0].querySelector('.conversion__value').textContent, '2', 'у оценок крупно — число');
  assert.match(steps[2].querySelector('.conversion__value').textContent, /^50,0\s%$/, 'у «С ОС» крупно — доля');
  assert.match(steps[2].querySelector('.conversion__share').textContent, /^1\s/, 'мелко — число');
  assert.equal(steps[2].title, 'С комментарием или обзвоном');
  const main = render({ from: '2026-05-01', to: '2026-05-31', complete: true }, false);
  const wide = main.content.querySelectorAll('.conversion__step');
  assert.equal(wide.length, 5, 'на главной — все пять ступеней');
  assert.doesNotMatch(main.content.attributes.class, /compact/);
  assert.equal(wide[0].querySelector('.value-empty').textContent, '—', 'MAU — прочерк, а не ноль');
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
  const values = [...view.content.querySelectorAll('.conversion__value')].map((node) => node.textContent.replace(/\s/g, ' '));
  assert.deepEqual(values, ['3', '66,7 %', '33,3 %'], 'крупно: оценки — числом, сниженные и с ОС — долей, по срезу периода');
  const small = [...view.content.querySelectorAll('.conversion__share')].map((node) => node.textContent.replace(/\s/g, ' '));
  assert.deepEqual(small.slice(2), ['100,0 %', '2 оценки', '1 оценка'], 'мелко: у оценок «100 %», у долей — число');
});

test('CONV-9 рамка луча с запасом: дальнее свечение (масштаб и 3σ размытия) гаснет внутри неё, а не срезается краем', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { renderConversion, HEADROOM } = await import('../site/js/blocks/conversion.js');
  const { readRepo, cssOnly } = await import('./helpers/source-scan.js');
  const view = {};
  const block = { setTitle() {}, setHead() {}, setState() {}, setContent: (node) => { view.content = node; } };
  const slice = [rating({ mark: 5 }), rating({ mark: 2, has_feedback: true })];
  renderConversion(block, { slice, rows: slice, period: { from: '2026-11-01', to: '2026-11-30' } });
  const svg = view.content.querySelector('.conversion__beam');
  const [, top, , height] = svg.getAttribute('viewBox').split(' ').map(Number);
  /* Тестовый DOM не разбирает селекторы тегов: фильтры — по имени тега */
  const filters = [...svg.querySelectorAll('*')].filter((node) => node.tagName === 'FILTER');
  const deviations = Object.fromEntries(filters.map((filter) => [filter.getAttribute('id'), Number(filter.children[0].getAttribute('stdDeviation'))]));
  const blurred = [...svg.querySelectorAll('.conversion__band')].filter((band) => band.getAttribute('filter'));
  assert.equal(blurred.length, 3, 'positive control: три слоя размытия');
  for (const band of blurred) {
    const ys = [...band.getAttribute('d').matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(([, , y]) => Number(y));
    const reach = 3 * deviations[band.getAttribute('filter').match(/#([^)]+)/)[1]];
    assert.ok(Math.min(...ys) - reach >= top && Math.max(...ys) + reach <= top + height, `${band.getAttribute('filter')}: свечение внутри рамки`);
  }
  /* Запас рамки в CSS — та же доля строки, что в viewBox: полоса в пикселях та же, что без запаса */
  const bandHeight = height - 2 * HEADROOM;
  assert.equal(Number(view.content.style.getPropertyValue('--beam-headroom')), HEADROOM / bandHeight);
  const css = cssOnly(readRepo('site/css/blocks/metrics.css')).replace(/\s+/g, ' ');
  const rule = (selector) => css.match(new RegExp(`${selector.replace(/[.:]/g, '\\$&')} \\{([^}]*)\\}`))[1];
  assert.match(rule('.conversion__beam'), /top: calc\(-100% \* var\(--beam-headroom\)\)/);
  assert.match(rule('.conversion__beam'), /height: calc\(100% \* \(1 \+ 2 \* var\(--beam-headroom\)\)\)/);
  assert.match(rule('.conversion__beam'), /pointer-events: none/, 'рамка шире карточки не перехватывает нажатия у заголовка и соседей');
  assert.match(rule('.conversion__beam'), /-webkit-mask-composite: source-in;.*mask-composite: intersect/, 'по высоте свечение гаснет у строки: заголовок карточки не задет');
  /* На главной карточка в две колонки: пропорция полосы раздула бы строку луча и вытеснила числа — строка гибкая, по остатку высоты */
  assert.match(rule('.conversion'), /grid-template-rows: auto minmax\(var\(--space-8\), 1fr\) auto auto/);
  assert.doesNotMatch(css, /\.conversion::before/);
});

test('CONV-10 изменение к прошлому периоду: оценки — числом, 1–3 и «с ОС» — долей в п.п., смысл роста у каждой ступени', () => {
  const previous = [...Array.from({ length: 8 }, () => rating({ mark: 5 })), rating({ mark: 2, has_feedback: true }), rating({ mark: 1, has_feedback: false })];
  const current = [...Array.from({ length: 6 }, () => rating({ mark: 5 })), ...[2, 2, 3].map((mark) => rating({ mark, has_feedback: true }))];
  const steps = Object.fromEntries(surveyConversion(current, previous).map((step) => [step.key, step.change]));
  assert.equal(steps.mau, null);
  assert.deepEqual(steps.rated, { kind: 'count', value: -1, percent: -10, growth: 'good' }, 'больше оценок — хорошо; в процентах к прошлому: 9 против 10 — −10 %');
  assert.equal(steps.negative.kind, 'share');
  assert.ok(Math.abs(steps.negative.value - (300 / 9 - 20)) < 1e-9, 'доля 1–3: 33,3 % против 20 %');
  assert.equal(steps.negative.growth, 'bad', 'рост доли 1–3 — плохо');
  assert.ok(Math.abs(steps.feedback.value - (300 / 9 - 10)) < 1e-9);
  assert.equal(steps.feedback.growth, 'good');
  assert.ok(surveyConversion(current, []).every(({ change }) => change === null), 'без прошлого периода изменений нет');
});

test('CONV-11 незаконченный период: дельта оценок третьим серым и «?» с прогнозом, доли — прежнего цвета; целый месяц — как был', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { renderConversion } = await import('../site/js/blocks/conversion.js');
  const render = (period) => {
    let content;
    const block = { setTitle() {}, setHead() {}, setState() {}, setContent: (node) => { content = node; } };
    const slice = [rating({ mark: 5, appeal_date: '2026-11-03' }), rating({ mark: 2, has_feedback: true, appeal_date: '2026-11-05' })];
    const previousSlice = Array.from({ length: 10 }, (_, index) => rating({ mark: index ? 5 : 1, has_feedback: false, appeal_date: '2026-10-10' }));
    renderConversion(block, { slice, previousSlice, period, rows: slice });
    const changes = [...content.querySelectorAll('.conversion__change')];
    const tone = (node) => node.querySelector('.delta')?.attributes.class.split(' ').find((name) => name.startsWith('tone--'));
    return { rated: changes[0], negative: changes[1], tone };
  };
  const unfinished = render({ preset: 'month', from: '2026-11-01', to: '2026-11-09', complete: false });
  assert.equal(unfinished.tone(unfinished.rated), 'tone--faint', 'часть ноября против целого октября — не тревога');
  const hint = unfinished.rated.querySelector('.metric__forecast');
  assert.ok(hint, '«?» с прогнозом по темпу');
  assert.match(hint.dataset.forecast, /к концу месяца будет ≈7 оценок \(−3 к октябрю\)/);
  assert.equal(unfinished.tone(unfinished.negative), 'tone--negative', 'доли сравнимы и при неполном периоде — цвет по смыслу');
  const whole = render({ preset: 'month', from: '2026-11-01', to: '2026-11-30', complete: true });
  assert.equal(whole.tone(whole.rated), 'tone--negative', 'целый месяц: меньше оценок — красный, как был');
  assert.equal(whole.rated.querySelector('.metric__forecast'), null);
});

test('CONV-12 узкая карточка: дельты без стрелок, колонки CSS совпадают с центрами полосы', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { renderConversion } = await import('../site/js/blocks/conversion.js');
  const { readFileSync } = await import('node:fs');
  const render = (compact) => {
    let content;
    const block = { setTitle() {}, setHead() {}, setState() {}, setContent: (node) => { content = node; } };
    const slice = [rating({ mark: 5 }), rating({ mark: 2, has_feedback: true }), rating({ mark: 5 })];
    const previousSlice = [rating({ mark: 5 }), rating({ mark: 5 }), rating({ mark: 1, has_feedback: false }), rating({ mark: 5 })];
    renderConversion(block, { slice, previousSlice, period: { preset: 'month', from: '2026-05-01', to: '2026-05-31', complete: true }, rows: slice, compact });
    return content;
  };
  assert.equal(render(true).querySelectorAll('.delta__arrow').length, 0, 'узко — без стрелок: знак и цвет несут направление');
  assert.ok(render(false).querySelectorAll('.delta__arrow').length > 0, 'на главной стрелки остаются');
  assert.ok(render(true).querySelectorAll('.delta').some((node) => node.querySelector('.visually-hidden')), 'направление словом — для screen reader');
  const css = readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  const js = readFileSync(new URL('../site/js/blocks/conversion.js', import.meta.url), 'utf8');
  const fr = css.match(/\.conversion--compact\s*\{\s*grid-template-columns:\s*([^;]+);/)[1].replace(/fr/g, '').trim().split(/\s+/).map(Number);
  const columns = JSON.parse(js.match(/const COMPACT_COLUMNS = (\[[^\]]+\])/)[1]);
  assert.deepEqual(fr, columns, 'колонки узкой карточки — те же доли, что центры полосы');
});

test('CONV-13 узкая карточка и старая выгрузка без признака ОС: колонок всё равно три, «С ОС» — «—»', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { renderConversion } = await import('../site/js/blocks/conversion.js');
  let content;
  const block = { setTitle() {}, setHead() {}, setState() {}, setContent: (node) => { content = node; } };
  const slice = [rating({ mark: 5 }), rating({ mark: 2 })];
  renderConversion(block, { slice, previousSlice: [], period: { from: '2026-05-01', to: '2026-05-31', complete: true }, rows: slice, compact: true });
  assert.match(content.attributes.class, /conversion--compact/);
  const steps = content.querySelectorAll('.conversion__step');
  assert.equal(steps.length, 3);
  assert.equal(steps[2].querySelector('.value-empty').textContent, '—');
});

test('CONV-14 иерархия: крупно значение и изменение в одной строке, мелко второе значение; у оценок — проценты', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { renderConversion } = await import('../site/js/blocks/conversion.js');
  let content;
  const block = { setTitle() {}, setHead() {}, setState() {}, setContent: (node) => { content = node; } };
  const slice = [rating({ mark: 5 }), rating({ mark: 2, has_feedback: true }), rating({ mark: 5 })];
  const previousSlice = Array.from({ length: 4 }, () => rating({ mark: 5, has_feedback: false }));
  renderConversion(block, { slice, previousSlice, period: { preset: 'month', from: '2026-05-01', to: '2026-05-31', complete: true }, rows: slice });
  const steps = content.querySelectorAll('.conversion__step');
  const line = (step) => step.querySelector('.conversion__line');
  assert.equal(line(steps[2]).querySelector('.conversion__value').textContent, '3');
  assert.match(line(steps[2]).querySelector('.conversion__change').textContent, /^−25\s%/, 'оценки: 3 против 4 — −25 %');
  assert.match(steps[2].querySelector('.conversion__share').textContent, /^100,0\s%$/);
  assert.match(line(steps[3]).querySelector('.conversion__change').textContent, /^\+33,3\sп\.\sп\./, '1–3 — изменение доли в п.п. в строке доли');
  assert.ok(line(steps[0]).querySelector('.value-empty'), 'MAU — «—», как было');
});
