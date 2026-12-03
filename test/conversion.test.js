import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { SURVEY_STEPS, audienceFor, conversionScope, isWholeMonth, surveyConversion } from '../site/js/core/conversion.js';
import { negativeFeedbackShare } from '../site/js/core/metrics.js';
import { rating } from './helpers/ratings.js';

const AUDIENCE = { channel: 'АБМ', segment: null, month: '2026-05', mau: 1000, surveyed: 200 };
const byKey = (steps) => Object.fromEntries(steps.map(({ key, count, share }) => [key, { count, share }]));

test('CONV-1 доли — от MAU: MAU и получившие опрос — из листа audience, оценки, 1–3 и «с ОС» — из среза', () => {
  const ratings = [rating({ mark: 5 }), rating({ mark: 4 }), rating({ mark: 2, has_feedback: true }), rating({ mark: 1, has_feedback: false }), rating({ mark: 5 })];
  const steps = byKey(surveyConversion(ratings, AUDIENCE));
  assert.deepEqual(steps.mau, { count: 1000, share: 100 }, 'MAU — база, 100 %');
  assert.deepEqual(steps.sent, { count: 200, share: 20 });
  assert.deepEqual(steps.rated, { count: 5, share: 0.5 });
  assert.deepEqual(steps.negative, { count: 2, share: 0.2 });
  assert.deepEqual(steps.feedback, { count: 1, share: 0.1 }, 'с ОС — от MAU, не от сниженных');
  assert.deepEqual(SURVEY_STEPS.map(({ key }) => key), ['mau', 'sent', 'rated', 'negative', 'feedback']);
});

test('CONV-2 «с ОС» без недозвона и отказа: признак has_feedback уже false у них (J-134); не вычислен — «—», а не ноль', () => {
  const steps = byKey(surveyConversion([rating({ mark: 2, has_feedback: false }), rating({ mark: 3, has_feedback: true })], AUDIENCE));
  assert.equal(steps.feedback.count, 1);
  const legacy = byKey(surveyConversion([rating({ mark: 2 })], AUDIENCE));
  assert.equal(legacy.feedback.count, null);
  const noRecipients = byKey(surveyConversion([rating({ mark: 5 })], { ...AUDIENCE, surveyed: null }));
  assert.deepEqual(noRecipients.sent, { count: null, share: null }, 'получивших нет в листе — «—»');
});

test('CONV-3 строка audience: канал и сегмент отдельно, месяц «YYYY-MM»; без MAU — нет строки', () => {
  const sheet = [AUDIENCE, { channel: 'АБМ', segment: 'ММБ', month: '2026-05', mau: 400, surveyed: 90 }, { channel: 'НИБ', segment: null, month: '2026-05', mau: null }];
  assert.equal(audienceFor(sheet, { channel: 'АБМ', month: '2026-05' }).mau, 1000, 'весь канал — своя строка, сегменты не складываются');
  assert.equal(audienceFor(sheet, { channel: 'АБМ', segment: 'ММБ', month: '2026-05' }).mau, 400);
  assert.equal(audienceFor(sheet, { channel: 'АБМ', month: '2026-04' }), null);
  assert.equal(audienceFor(sheet, { channel: 'НИБ', month: '2026-05' }), null, 'пустой MAU — данных нет');
  assert.equal(audienceFor(undefined, { channel: 'АБМ', month: '2026-05' }), null);
});

test('CONV-5 срез: весь канал или один сегмент; триггер, ОС и т. п. или несколько сегментов — не считается', () => {
  assert.deepEqual(conversionScope({}), { segment: null });
  assert.deepEqual(conversionScope({ segment: ['ММБ'] }), { segment: 'ММБ' });
  assert.deepEqual(conversionScope({ segment: ['ММБ', 'СБ'] }), { reason: 'segments' });
  assert.deepEqual(conversionScope({ trigger: ['T1'] }), { reason: 'filters' });
  assert.deepEqual(conversionScope({ os: ['iOS'], segment: [] }), { reason: 'filters' });
  assert.deepEqual(conversionScope({ os: [] }), { segment: null }, 'пустой фильтр не сужает');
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

test('CONV-6 месяц целый только при данных за весь месяц: обрыв выгрузки и месяц до её начала — дни плана', () => {
  const month = { from: '2026-11-01', to: '2026-11-30', complete: true };
  const covered = [rating({ appeal_date: '2026-10-20' }), rating({ appeal_date: '2026-11-30' })];
  assert.equal(isWholeMonth(month, covered), true);
  assert.equal(isWholeMonth(month, [rating({ appeal_date: '2026-10-20' }), rating({ appeal_date: '2026-11-13' })]), false, 'выгрузка до 13.11 — не месяц');
  assert.equal(isWholeMonth(month, [rating({ appeal_date: '2026-11-05' }), rating({ appeal_date: '2026-12-02' })]), false, 'выгрузка начинается посреди месяца');
  assert.equal(isWholeMonth(month, []), false);
});

async function renderCard(context) {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { renderConversion } = await import('../site/js/blocks/conversion.js');
  const view = {};
  const block = { setTitle() {}, setHead: (head) => { view.head = head; }, setState: (state, text) => { view.state = text ?? state; }, setContent: (node) => { view.content = node; } };
  const slice = context.slice ?? [rating({ mark: 5, appeal_date: '2026-05-01' }), rating({ mark: 2, has_feedback: true, appeal_date: '2026-05-31' })];
  renderConversion(block, { slice, rows: context.rows ?? slice, period: { from: '2026-05-01', to: '2026-05-31', complete: true },
    state: { channel: 'АБМ', filters: {} }, audience: [AUDIENCE], ...context });
  return view;
}

test('CONV-7 пустые состояния с причиной: узкий фильтр, несколько сегментов, нет MAU — ступени не считаются', async () => {
  const { CONVERSION_STATES } = await import('../site/js/blocks/conversion.js');
  assert.equal((await renderCard({ state: { channel: 'АБМ', filters: { trigger: ['T1'] } } })).state, CONVERSION_STATES.filters);
  assert.equal((await renderCard({ state: { channel: 'АБМ', filters: { segment: ['ММБ', 'СБ'] } } })).state, CONVERSION_STATES.segments);
  assert.equal((await renderCard({ audience: [{ ...AUDIENCE, month: '2026-04' }] })).state, 'Нет данных о MAU и рассылке опроса за месяц', 'строки за месяц нет — не доли от оценок');
  assert.equal((await renderCard({ state: { channel: 'АБМ', filters: {}, includeCashback: false } })).state, CONVERSION_STATES.cashback, 'без кэшбека оценки срезаны, а MAU — нет');
});

test('CONV-8 карточка: крупно доля от MAU, мелко число; MAU — 100 %; малые доли — два знака; подпись — «от MAU за май»', async () => {
  const view = await renderCard({});
  assert.equal(view.head.note, 'от MAU за май');
  const steps = view.content.querySelectorAll('.conversion__step');
  const value = (step) => step.querySelector('.conversion__value')?.textContent.replace(/\s/g, ' ');
  const small = (step) => step.querySelector('.conversion__share').textContent.replace(/\s/g, ' ');
  assert.deepEqual(steps.map(value), ['100,0 %', '20,0 %', '0,20 %', '0,10 %', '0,10 %'], 'меньше 1 % — два знака');
  assert.deepEqual(steps.map(small), ['1 000 пользователей', '200 клиентов', '2 оценки', '1 оценка', '1 оценка']);
});

test('CONV-10 изменение к прошлому месяцу — доля от MAU в п.п.: нужен MAU прошлого месяца; смысл роста у каждой ступени', () => {
  const previous = Array.from({ length: 4 }, () => rating({ mark: 2, has_feedback: false }));
  const current = [rating({ mark: 5 }), rating({ mark: 2, has_feedback: true })];
  const before = { ...AUDIENCE, month: '2026-04', mau: 1000, surveyed: 100 };
  const steps = Object.fromEntries(surveyConversion(current, AUDIENCE, { previous, previousAudience: before }).map((step) => [step.key, step.change]));
  assert.equal(steps.mau, null, 'у MAU изменения нет: база');
  assert.ok(Math.abs(steps.sent.value - 10) < 1e-9 && steps.sent.growth === 'good');
  assert.ok(Math.abs(steps.rated.value - (0.2 - 0.4)) < 1e-9 && steps.rated.growth === 'good');
  assert.ok(Math.abs(steps.negative.value - (0.1 - 0.4)) < 1e-9 && steps.negative.growth === 'bad');
  assert.ok(Math.abs(steps.feedback.value - 0.1) < 1e-9 && steps.feedback.growth === 'good');
  assert.ok(surveyConversion(current, AUDIENCE, { previous }).every(({ change }) => change === null), 'без MAU прошлого месяца — без изменений');
});

test('CONV-11 изменение малой доли — два знака: иначе «0,0 п. п.» у любой ступени ниже процента', async () => {
  const previous = [rating({ mark: 5, appeal_date: '2026-04-10' }), rating({ mark: 5, appeal_date: '2026-04-10' }), rating({ mark: 5, appeal_date: '2026-04-10' })];
  const rows = [...previous, rating({ mark: 5, appeal_date: '2026-04-01' }), rating({ mark: 5, appeal_date: '2026-05-31' })];
  const view = await renderCard({ rows, select: () => ({ rows: previous }), audience: [AUDIENCE, { ...AUDIENCE, month: '2026-04' }] });
  const rated = view.content.querySelectorAll('.conversion__step')[2];
  assert.match(rated.querySelector('.conversion__change').textContent, /^−0,10\sп\.\sп\./, '0,20 % против 0,30 %');
  /* Иерархия (созвон с дизайнером 17.11): рядом с долей — только стрелка, дельта в п. п. и база — в подсказке */
  const change = rated.querySelector('.delta');
  assert.ok(change.querySelector('.delta__arrow'), 'стрелка видна');
  assert.ok(change.children[0].attributes.class.split(' ').includes('visually-hidden'), 'число дельты не видно, только для screen reader');
  assert.match(rated.title, /^Поставили оценку\nК прошлому месяцу: −0,10\sп\.\sп\., доля от MAU$/);
});

test('CONV-12 узкая карточка: оценки, 1–3 и «с ОС» от MAU, изменения стрелкой, колонки CSS совпадают с центрами полосы', async () => {
  const { readFileSync } = await import('node:fs');
  const rows = [rating({ mark: 5, appeal_date: '2026-04-01' }), rating({ mark: 5, appeal_date: '2026-05-31' })];
  const view = await renderCard({ compact: true, rows, select: () => ({ rows: [rating({ mark: 5 })] }), audience: [AUDIENCE, { ...AUDIENCE, month: '2026-04' }] });
  assert.match(view.content.attributes.class, /conversion--compact/);
  assert.equal(view.content.querySelectorAll('.conversion__step').length, 3);
  assert.equal(view.content.querySelectorAll('.delta__arrow').length, view.content.querySelectorAll('.delta').length, 'изменение — стрелкой, как в широкой');
  const css = readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  const js = readFileSync(new URL('../site/js/blocks/conversion.js', import.meta.url), 'utf8');
  const fr = css.match(/\.conversion--compact\s*\{\s*grid-template-columns:\s*([^;]+);/)[1].replace(/fr/g, '').trim().split(/\s+/).map(Number);
  assert.deepEqual(fr, JSON.parse(js.match(/const COMPACT_COLUMNS = (\[[^\]]+\])/)[1]));
});

test('CONV-9 рамка луча с запасом: дальнее свечение (масштаб и 3σ размытия) гаснет внутри неё, а не срезается краем', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { renderConversion, HEADROOM } = await import('../site/js/blocks/conversion.js');
  const { readRepo, cssOnly } = await import('./helpers/source-scan.js');
  const view = {};
  const block = { setTitle() {}, setHead() {}, setState() {}, setContent: (node) => { view.content = node; } };
  const slice = [rating({ mark: 5, appeal_date: '2026-11-01' }), rating({ mark: 2, has_feedback: true, appeal_date: '2026-11-30' })];
  renderConversion(block, { slice, rows: slice, period: { from: '2026-11-01', to: '2026-11-30' }, state: { channel: 'АБМ', filters: {} }, audience: [{ channel: 'АБМ', segment: null, month: '2026-11', mau: 1000, surveyed: 100 }] });
  const svg = view.content.querySelector('.conversion__beam');
  const [, top, , height] = svg.getAttribute('viewBox').split(' ').map(Number);
  /* Тестовый DOM не разбирает селекторы тегов: фильтры — по имени тега */
  const filters = [...svg.querySelectorAll('*')].filter((node) => node.tagName === 'FILTER');
  /* Радиус по Y — второе число `stdDeviation` (рамка растянута, по X и Y радиусы разные) */
  const deviations = Object.fromEntries(filters.map((filter) => [filter.getAttribute('id'), Number(String(filter.children[0].getAttribute('stdDeviation')).split(' ').at(-1))]));
  const blurred = [...svg.querySelectorAll('.conversion__band')].filter((band) => band.getAttribute('filter'));
  assert.equal(blurred.length, 2, 'positive control: размытая и чёткая копии контура');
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

test('CONV-13 база изменения — прошлый календарный месяц со своим срезом, и только если выгрузка покрывает его целиком', async () => {
  const { previousMonth } = await import('../site/js/core/conversion.js');
  assert.deepEqual([previousMonth({ from: '2026-10-01' }).from, previousMonth({ from: '2026-10-01' }).to], ['2026-09-01', '2026-09-30'], 'октябрь, выбранный вручную, — к сентябрю, а не 31.08–30.09');
  assert.deepEqual([previousMonth({ from: '2026-03-01' }).from, previousMonth({ from: '2026-03-01' }).to], ['2026-02-01', '2026-02-28']);
  const asked = [];
  const select = (range) => { asked.push(range); return { rows: [rating({ mark: 5 })] }; };
  const audience = [AUDIENCE, { ...AUDIENCE, month: '2026-04' }];
  const full = [rating({ mark: 5, appeal_date: '2026-04-01' }), rating({ mark: 5, appeal_date: '2026-05-31' })];
  const withChange = await renderCard({ rows: full, select, audience, period: { preset: 'custom', from: '2026-05-01', to: '2026-05-31', complete: true } });
  assert.deepEqual(asked.map(({ from, to }) => [from, to]), [['2026-04-01', '2026-04-30']], 'срез прошлого месяца — свой, по его границам');
  assert.ok(withChange.content.querySelectorAll('.delta').length > 0);
  const partial = [rating({ mark: 5, appeal_date: '2026-04-15' }), rating({ mark: 5, appeal_date: '2026-05-31' })];
  const noChange = await renderCard({ rows: partial, select, audience });
  assert.equal(noChange.content.querySelectorAll('.delta').length, 0, 'выгрузка с середины апреля — изменения нет, а не ложный рост');
});

test('CONV-14 незаконченный период — последний полный месяц со своим срезом и явной подписью «за октябрь» (J-331)', async () => {
  const { conversionMonth } = await import('../site/js/core/conversion.js');
  const rows = [rating({ mark: 5, appeal_date: '2026-09-01' }), rating({ mark: 5, appeal_date: '2026-11-13' })];
  const november = { preset: 'month', from: '2026-11-01', to: '2026-11-13', complete: false };
  assert.deepEqual(conversionMonth(november, rows), { month: { preset: 'custom', from: '2026-10-01', to: '2026-10-31', complete: true }, shifted: true });
  assert.equal(conversionMonth({ preset: 'quarter', from: '2026-07-01', to: '2026-09-30', complete: true }, rows).month.from, '2026-09-01', 'квартал — его последний полный месяц');
  assert.equal(conversionMonth({ from: '2026-10-01', to: '2026-10-31', complete: true }, rows).shifted, false, 'полный месяц — он сам');
  assert.equal(conversionMonth(november, [rating({ mark: 5, appeal_date: '2026-10-20' }), rating({ mark: 5, appeal_date: '2026-11-13' })]), null, 'полного месяца в выгрузке нет');

  const asked = [];
  const october = [rating({ mark: 5 }), rating({ mark: 2, has_feedback: true })];
  const select = (range) => { asked.push([range.from, range.to]); return { rows: october }; };
  const view = await renderCard({ period: november, rows, select, slice: [rating({ mark: 1 })],
    audience: [{ ...AUDIENCE, month: '2026-10' }, { ...AUDIENCE, month: '2026-09' }] });
  assert.equal(view.head.note, 'за октябрь — последний полный месяц, от MAU', 'подпись называет месяц явно');
  assert.deepEqual(asked[0], ['2026-10-01', '2026-10-31'], 'срез — октября, а не ноябрьский');
  assert.deepEqual(asked[1], ['2026-09-01', '2026-09-30'], 'изменение — к сентябрю');
  const counts = view.content.querySelectorAll('.conversion__share').map((node) => node.textContent.replace(/\s/g, ' '));
  assert.equal(counts[2], '2 оценки', 'оценки октября');
  const { CONVERSION_STATES } = await import('../site/js/blocks/conversion.js');
  const none = await renderCard({ period: november, rows: [rating({ mark: 5, appeal_date: '2026-10-20' })], select });
  assert.equal(none.state, CONVERSION_STATES.month);
  assert.equal(none.head.note, 'от MAU', 'без месяца: подпись не спорит с пустым состоянием');
});

test('CONV-15 листа MAU нет совсем — приглушённая композиция с надписью «Данные в процессе сбора», без единого числа', async () => {
  const { PENDING } = await import('../site/js/blocks/conversion.js');
  for (const [audience, compact] of [[[], false], [undefined, false], [[], true]]) {
    const view = await renderCard({ audience, compact, state: { channel: 'АБМ', filters: { trigger: ['T1'] } } });
    assert.equal(view.state, undefined, 'не пустое состояние — раньше любых других причин');
    assert.equal(view.head, undefined, 'шапка без бейджа и подписи «от MAU»');
    const layout = view.content;
    assert.ok(layout.getAttribute('class').split(' ').includes('conversion--pending'));
    const note = layout.querySelector('.conversion__pending');
    assert.equal(note.getAttribute('role'), 'status', 'скринридер читает надпись');
    assert.match(note.textContent, /^Данные в процессе сбора\. Подключаем MAU и рассылки опроса$/);
    assert.equal(layout.querySelector('.conversion__steps').getAttribute('aria-hidden'), 'true', 'каркас ступеней не озвучивается');
    assert.equal(layout.querySelector('.conversion__beam').getAttribute('aria-hidden'), 'true');
    /* Луч условный: от левого края карточки (колонка MAU), а не от оценок */
    assert.match(layout.querySelector('.conversion__band').getAttribute('d'), /^M0 /);
    /* «Для продакта» — широкая карточка, пять ступеней; у аналитика — узкая, три */
    assert.equal(layout.querySelectorAll('.conversion__bar').length, compact ? 3 : 5, 'на месте чисел — серые полосы');
    assert.equal(layout.getAttribute('class').split(' ').includes('conversion--compact'), compact);
    assert.equal(layout.querySelectorAll('.conversion__value').length, 0);
    /* Подписи ступеней — «MAU», «ОПРОС», «ОЦЕНКИ», «1–3», «С ОС»: «1–3» — название ступени, других цифр в карточке нет */
    assert.doesNotMatch(layout.textContent.replace('1–3', ''), /\d/, 'ни одного числа, похожего на данные');
  }
  assert.doesNotMatch(PENDING.title + PENDING.detail, /progress|\d/, 'без «in progress» и сроков');
});

test('CONV-16 пометка заглушки на карточке: ставит конверсия, снимают данные MAU и дни плана', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { renderPlanDays } = await import('../site/js/blocks/plan-days.js');
  const card = document.createElement('section');
  const block = { element: card, setTitle() {}, setHead() {}, setState() {}, setContent() {} };
  const pending = () => (card.getAttribute('class') ?? '').split(' ').includes('card--conversion-pending');
  const slice = [rating({ mark: 5, appeal_date: '2026-05-01' })];
  const base = { slice, rows: slice, previousSlice: [], state: { channel: 'АБМ', filters: {} }, reference: null, label: (_d, code) => code };
  renderPlanDays(block, { ...base, period: { from: '2026-05-01', to: '2026-05-31', complete: true }, audience: [] });
  assert.ok(pending(), 'главная без MAU — заглушка');
  renderPlanDays(block, { ...base, period: { from: '2026-05-01', to: '2026-05-31', complete: true }, audience: [AUDIENCE] });
  assert.ok(!pending(), 'MAU пришёл — карточка снова воронка');
  renderPlanDays(block, { ...base, period: { from: '2026-05-01', to: '2026-05-31', complete: true }, audience: [] });
  renderPlanDays(block, { ...base, analyst: true, period: { from: '2026-05-01', to: '2026-05-15', complete: true }, audience: [] });
  assert.ok(!pending(), 'дни плана у аналитика — без пометки заглушки');
});

test('CONV-17 прогрессивное размытие луча: слева мягко, к колонке оценок контур переходит в чёткую копию без шва', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { beamNode } = await import('../site/js/blocks/conversion.js');
  const steps = [['mau', 1000], ['sent', 300], ['rated', 100], ['negative', 4], ['feedback', 3]].map(([key, count]) => ({ key, count }));
  const svg = beamNode(steps, false);
  const all = [...svg.querySelectorAll('*')];
  const byId = Object.fromEntries(all.filter((node) => node.getAttribute('id')).map((node) => [node.getAttribute('id'), node]));
  const ref = (value) => value?.match(/#([^)]+)/)?.[1];
  /* Маска — на группе, фильтр — на контуре внутри: маска режет уже размытый слой */
  const layers = all.filter((node) => node.tagName === 'G').map((group) => {
    const [band] = [...group.children];
    const deviation = String(byId[ref(band.getAttribute('filter'))].children[0].getAttribute('stdDeviation')).split(' ').map(Number);
    return { mask: ref(group.getAttribute('mask')), deviation, d: band.getAttribute('d') };
  });
  assert.equal(layers.length, 2, 'positive control: размытая и чёткая копии одного контура');
  assert.equal(layers[0].d, layers[1].d, 'контур один — копии не расходятся по форме');
  const [soft, crisp] = layers;
  assert.ok(soft.mask.endsWith('-soft') && crisp.mask.endsWith('-crisp'));
  assert.ok(Math.max(...crisp.deviation) <= 2, 'у оценок и дальше луч почти чёткий — как в макете (размытие 2)');
  assert.ok(Math.min(...soft.deviation) >= 4, 'над MAU и опросом — мягкий (размытие 10)');
  const opacities = (name) => [...byId[ref(byId[name].children[0].getAttribute('fill'))].children].map((stop) => Number(stop.getAttribute('stop-opacity')));
  const left = opacities(soft.mask);
  const right = opacities(crisp.mask);
  assert.ok(left.length > 2, 'переход — частые стопы, а не скачок');
  left.forEach((value, index) => assert.ok(Math.abs(value + right[index] - 1) < 1e-9, `стоп ${index}: маски дополняют друг друга`));
  assert.equal(left[0], 1);
  assert.equal(left.at(-1), 0);
  /* Цвет — серый макета, общий с воронкой обзвона: без светящейся нити и цветного ядра */
  assert.equal(svg.querySelectorAll('.conversion__thread').length + svg.querySelectorAll('.conversion__core').length, 0);
  const css = readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  assert.match(css, /\.conversion__flow-stop\s*\{\s*stop-color:\s*var\(--funnel-gray-edge\)/);
  assert.match(css, /\.conversion__flow-stop--mid\s*\{\s*stop-color:\s*var\(--funnel-gray-mid\)/);
});

test('CONV-18 толщина луча — по числам ступеней: корень доли от первой известной, не тоньше нити; без числа луча нет', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { beamHeights, beamNode } = await import('../site/js/blocks/conversion.js');
  const steps = (counts) => ['mau', 'sent', 'rated', 'negative', 'feedback'].map((key, index) => ({ key, count: counts[index] }));
  const heights = beamHeights(steps([10000, 2500, 400, 100, 1]));
  /* Корень: доля 25 % → половина толщины MAU, 4 % → пятая часть, 1 % → десятая */
  assert.deepEqual(heights.slice(0, 4).map((value) => Number((value / heights[0]).toFixed(6))), [1, 0.5, 0.2, 0.1]);
  assert.ok(heights[4] > 0 && heights[4] < heights[3], 'малая ступень — нить, но не ноль');
  /* Другие данные — другая форма: у луча нет зашитых ширин */
  const other = beamHeights(steps([10000, 9000, 4000, 1000, 500]));
  assert.ok(other[2] > heights[2] * 2, 'больше оценивших — луч у оценок толще');
  /* Без MAU и опроса — база оценки, слева луча нет */
  const pending = beamHeights(steps([null, null, 400, 100, 25]));
  assert.deepEqual(pending.slice(0, 2), [null, null], 'ступени без числа — без луча, форма не выдумана');
  assert.deepEqual(pending.slice(2).map((value) => Number((value / pending[2]).toFixed(6))), [1, 0.5, 0.25]);
  const svg = beamNode(steps([null, null, 400, 100, 25]), false);
  const d = svg.querySelector('.conversion__band').getAttribute('d');
  assert.match(d, /^M200 /, 'луч начинается у левого края колонки оценок (третья из пяти равных)');
  /* Пропуск внутри известных — среднее геометрическое соседей */
  const gap = beamHeights(steps([10000, null, 100, 25, 4]));
  assert.ok(Math.abs(gap[1] - Math.sqrt(gap[0] * gap[2])) < 1e-9);
  /* Чисел нет совсем — луча нет */
  assert.equal(beamNode(steps([null, null, null, null, null]), false).querySelectorAll('.conversion__band').length, 0);
});
