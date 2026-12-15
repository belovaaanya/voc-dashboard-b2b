/**
 * Прогноз числа оценок незаконченного месяца или квартала (core/forecast.js) и его вид в карточках метрик:
 * дельта оценок третьим серым без смысла роста, «?» с прогнозом по темпу; полный период и диапазон — как были.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installFakeDocument, readableText } from './fake-dom.js';
import { ratingsWithMarks } from './helpers/ratings.js';

installFakeDocument();
const { ratingsForecast } = await import('../site/js/core/forecast.js');
const { resolvePreset, customPeriod } = await import('../site/js/core/period.js');
const { formatPeriodDative } = await import('../site/js/core/format.js');
const { countGroupNode, forecastNode, forecastText } = await import('../site/js/blocks/metric-card.js');
const { renderVocChannel } = await import('../site/js/blocks/voc-channel.js');
const { vocSegment } = await import('../site/js/blocks/voc-segment.js');

const classes = (node) => node.attributes.class.split(' ');
const NOVEMBER = resolvePreset('month', '2026-11-13');

test('FC-1 темп: оценки ÷ прошедшие дни × дни периода; изменение — к прошлому периоду целиком', () => {
  assert.deepEqual(NOVEMBER, { preset: 'month', from: '2026-11-01', to: '2026-11-13', complete: false });
  const forecast = ratingsForecast(1300, NOVEMBER, 2800);
  assert.equal(forecast.elapsed, 13);
  assert.equal(forecast.total, 30);
  assert.equal(forecast.forecast, 3000);
  assert.equal(forecast.change, 200);
  assert.deepEqual([forecast.previous.from, forecast.previous.to], ['2026-10-01', '2026-10-31']);
  assert.equal(ratingsForecast(1300, NOVEMBER).change, null, 'без прошлого периода — только прогноз');
});

test('FC-2 квартал: дни квартала целиком, сравнение — с прошлым кварталом', () => {
  const quarter = resolvePreset('quarter', '2026-11-13');
  const forecast = ratingsForecast(4400, quarter, 9000);
  assert.equal(forecast.elapsed, 44);
  assert.equal(forecast.total, 92);
  assert.equal(forecast.forecast, 9200);
  assert.equal(forecast.unit, 'quarter');
  assert.equal(forecast.previous.from, '2026-07-01');
});

test('FC-3 прогноза нет у законченного периода, диапазона, недель, полугодия и года', () => {
  assert.equal(ratingsForecast(100, resolvePreset('month', '2026-10-31')), null, 'месяц закончился');
  assert.equal(ratingsForecast(100, resolvePreset('previous-month', '2026-11-13')), null);
  assert.equal(ratingsForecast(100, customPeriod('2026-11-01', '2026-11-13')), null, 'произвольный диапазон');
  assert.equal(ratingsForecast(100, resolvePreset('days-30', '2026-11-13')), null);
  assert.equal(ratingsForecast(100, resolvePreset('half-year', '2026-11-13')), null);
  assert.equal(ratingsForecast(100, resolvePreset('calendar-year', '2026-11-13')), null);
  assert.equal(ratingsForecast(100, null), null);
});

test('FC-4 период «к чему» в дательном падеже', () => {
  assert.equal(formatPeriodDative('2026-10-01', 'month'), 'октябрю');
  assert.equal(formatPeriodDative('2026-05-01', 'month'), 'маю');
  assert.equal(formatPeriodDative('2026-07-01', 'quarter'), 'III кварталу');
});

test('FC-5 текст подсказки: округлённый прогноз, число согласовано, изменение со знаком', () => {
  assert.equal(forecastText(1300, 2800, NOVEMBER), 'Если темп сохранится, к концу месяца будет ≈3 000 оценок (+200 к октябрю)');
  assert.equal(forecastText(13, 40, NOVEMBER), 'Если темп сохранится, к концу месяца будет ≈30 оценок (−10 к октябрю)');
  assert.equal(forecastText(1, null, NOVEMBER), 'Если темп сохранится, к концу месяца будет ≈2 оценки', 'без прошлого периода — без скобки');
  assert.match(forecastText(4400, 9000, resolvePreset('quarter', '2026-11-13')), /к концу квартала будет ≈9 200 оценок \(\+200 к III кварталу\)$/);
  assert.equal(forecastText(1300, 2800, resolvePreset('month', '2026-10-31')), null);
});

test('FC-6 незаконченный период: дельта оценок третьим серым при росте и спаде; законченный — прежний смысл', () => {
  const tone = (node) => classes(node.querySelector('.metric__count-delta')).find((name) => name.startsWith('tone--'));
  assert.equal(tone(countGroupNode(1300, 2800, NOVEMBER)), 'tone--faint', 'спад части месяца к целому — не тревога');
  assert.equal(tone(countGroupNode(3000, 2800, NOVEMBER)), 'tone--faint');
  const october = resolvePreset('month', '2026-10-31');
  assert.equal(tone(countGroupNode(1300, 2800, october)), 'tone--negative');
  assert.equal(tone(countGroupNode(3000, 2800, october)), 'tone--quiet');
  /* Карточки метрик главной: в незаконченном периоде дельты оценок нет (решение после созвона 17.11), в законченном — есть */
  assert.equal(countGroupNode(1300, 2800, NOVEMBER, { unfinishedDelta: false }).querySelector('.metric__count-delta'), null);
  assert.ok(countGroupNode(1300, 2800, october, { unfinishedDelta: false }).querySelector('.metric__count-delta'));
  const css = readFileSync(new URL('../site/css/components/indicators.css', import.meta.url), 'utf8');
  assert.match(css, /\.tone--faint\s*\{[^}]*--tone:\s*var\(--color-text-tertiary\)/);
});

test('FC-7 «?» — имя и подсказка с прогнозом; фокус — только вне кнопки карточки', () => {
  const hint = forecastNode(1300, 2800, NOVEMBER, { focusable: true });
  assert.ok(hint.querySelector('.metric__forecast-icon'), '«?» — иконка того же стиля, что «!», а не знак текстом');
  assert.equal(hint.getAttribute('aria-label'), 'Период не закончен');
  assert.equal(hint.getAttribute('aria-description'), 'Период не закончен\nЕсли темп сохранится, к концу месяца\nбудет ≈3\u00a0000 оценок (+200 к октябрю)', 'подсказка не переносит строки — прогноз двумя строками');
  assert.equal(hint.getAttribute('tabindex'), '0');
  assert.equal(forecastNode(1300, 2800, NOVEMBER).getAttribute('tabindex'), null);
  assert.equal(forecastNode(1300, 2800, resolvePreset('month', '2026-10-31')), null);
});

test('FC-8 карточки: «?» рядом с дельтой VOC у большой и сегментной (редизайн); у сегмента прогноз — в имени кнопки', () => {
  let content;
  const block = { setHead() {}, setState() {}, setTitle() {}, setContent: (node) => { content = node; } };
  const now = ratingsWithMarks([5, 4, 5]);
  const before = ratingsWithMarks([5, 5, 4, 4, 5, 5, 5]);
  renderVocChannel(block, { slice: now, previousSlice: before, state: { channel: 'АБМ', filters: {} }, period: NOVEMBER, reference: null, label: (_d, code) => code, dimensions: [] });
  assert.ok(content.querySelector('.metric__pair')?.querySelector('.metric__lead-row')?.querySelector('.metric__forecast'), '«?» — рядом с дельтой VOC');
  assert.equal(content.querySelectorAll('.metric__caption').at(-1)?.querySelector('.metric__forecast') ?? null, null, 'в строке объёма «?» нет');
  vocSegment(0)(block, { segments: ['ММБ'], state: { channel: 'АБМ', filters: {} }, period: NOVEMBER, reference: null, label: (_d, code) => code,
    select: () => ({ rows: now, previous: before }), setState() {} });
  assert.ok(content.querySelector('.metric__pair')?.querySelector('.metric__lead-row')?.querySelector('.metric__forecast'), '«?» — рядом с дельтой VOC');
  assert.equal(content.querySelectorAll('.metric__caption').at(-1)?.querySelector('.metric__forecast') ?? null, null, 'в строке объёма «?» нет');
  assert.match(content.getAttribute('aria-label'), /Период не закончен: если темп сохранится, к концу месяца будет ≈7 оценок \(0 к октябрю\)/);
  vocSegment(0)(block, { segments: ['ММБ'], state: { channel: 'АБМ', filters: {} }, period: resolvePreset('month', '2026-10-31'), reference: null, label: (_d, code) => code,
    select: () => ({ rows: now, previous: before }), setState() {} });
  assert.equal(content.querySelector('.metric__forecast'), null, 'законченный месяц — без прогноза');
  assert.doesNotMatch(readableText(content), /\?/);
});

test('FC-9 коридор плана — первым в большой карточке, справа сверху; на его месте пустая строка — число не сдвигается', async () => {
  let content;
  const block = { setHead() {}, setState() {}, setTitle() {}, setContent: (node) => { content = node; } };
  const plan = { channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4.88, max: 4.95 };
  renderVocChannel(block, { slice: ratingsWithMarks([5, 4]), previousSlice: ratingsWithMarks([5]), state: { channel: 'АБМ', filters: {} },
    period: { from: '2026-05-01', to: '2026-05-31' }, reference: { plan: [plan] }, label: (_d, code) => code, dimensions: [] });
  const order = [...content.children].map((child) => classes(child).filter((name) => name.startsWith('metric__') && name !== 'metric__meta').join(' '));
  assert.deepEqual(order, ['metric__plan', 'metric__pair', 'metric__caption metric__caption--empty', 'metric__caption'], 'на прежнем месте коридора — пустая строка той же высоты');
  assert.equal(readableText(content.children[0]), 'План: 4,88–4,95');
  assert.equal(content.children[2].getAttribute('aria-hidden'), 'true');
  assert.doesNotMatch(readableText(content.children[3]), /План/, 'внизу — только объём с дельтой');
  const { planCaptionNode } = await import('../site/js/blocks/metric-card.js');
  assert.ok(!classes(planCaptionNode(plan)).includes('metric__plan'), 'в строке подписи дайджеста коридор — без угла');
  const css = readFileSync(new URL('../site/css/blocks/metrics.css', import.meta.url), 'utf8');
  assert.match(css, /\.metric__plan\s*\{[^}]*align-self:\s*flex-end;[^}]*margin-block-end:\s*auto/);
  renderVocChannel(block, { slice: ratingsWithMarks([5, 4]), previousSlice: ratingsWithMarks([5]), state: { channel: 'НИБ', filters: {} },
    period: { from: '2026-05-01', to: '2026-05-31' }, reference: { plan: [plan] }, label: (_d, code) => code, dimensions: [] });
  const withoutPlan = [...content.children].map((child) => classes(child).filter((name) => name.startsWith('metric__') && name !== 'metric__meta').join(' '));
  assert.equal(withoutPlan.length, order.length, 'без плана строк столько же — карточка не меняет высоту при смене канала');
  assert.deepEqual(withoutPlan[0], 'metric__plan metric__caption--empty');
  assert.equal(content.children[0].getAttribute('aria-hidden'), 'true');
  assert.doesNotMatch(readableText(content), /План/);
});

test('FC-10 без прошлого периода слот дельты пуст: «?» встаёт к числу, а не за невидимым местом', async () => {
  const { pairNode, leadNode } = await import('../site/js/blocks/metric-card.js');
  const hint = forecastNode(1300, null, NOVEMBER);
  const pair = pairNode('4,90', leadNode(null), undefined, { hint });
  const row = pair.querySelector('.metric__lead-row');
  assert.deepEqual([...row.children].map((child) => classes(child)[0]), ['metric__forecast'], 'в группе только «?»');
  const full = pairNode('4,90', leadNode(0.04), undefined, { hint: forecastNode(1300, 2800, NOVEMBER) }).querySelector('.metric__lead-row');
  assert.deepEqual([...full.children].map((child) => classes(child).includes('metric__lead')), [true, false], 'с дельтой — дельта, затем «?»');
});
