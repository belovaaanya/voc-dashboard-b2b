/**
 * J-37: с чем сравниваем — видно на экране (docs/ui-texts.md §2, §9):
 * база сравнения под дельтой карточки, даты прошлого периода в легенде графика,
 * кнопка возврата периода называет действие (§5).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { leadNode } = await import('../site/js/blocks/metric-card.js');
const { tally } = await import('../site/js/blocks/tally.js');
const { chartTimeline } = await import('../site/js/components/chart-timeline.js');
const { renderVocChannel } = await import('../site/js/blocks/voc-channel.js');
const { vocSegment } = await import('../site/js/blocks/voc-segment.js');
const { comparedPeriod } = await import('../site/js/period.js');
const { DIMENSIONS } = await import('../site/js/dimensions.js');

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const classes = (node) => node.attributes.class.split(' ');
const text = (node) => readableText(node).replace(/\s/g, ' ').trim();
const APRIL = { from: '2026-04-01', to: '2026-04-30' };

test('CMP-1 дельта с базой: под числом — «к 01.04–30.04.26», слот один', () => {
  const lead = leadNode(0.09, { base: APRIL });
  assert.ok(classes(lead).includes('metric__lead') && classes(lead).includes('metric__lead--based'));
  assert.equal(lead.querySelector('.metric__base').textContent.replace(/^, /, ''), 'к 01.04–30.04.26');
  assert.match(text(lead), /^\+0,09, рост к предыдущему периоду, к 01\.04–30\.04\.26$/, 'screen reader не склеивает подпись дельты и базу');
});

test('CMP-1 без сравнения слот с базой пуст, скрыт от screen reader и держит строку базы (B-07)', () => {
  const empty = leadNode(null, { base: APRIL });
  assert.ok(classes(empty).includes('metric__lead--empty'));
  assert.equal(empty.attributes['aria-hidden'], 'true');
  assert.equal(text(empty), '');
  assert.ok(empty.querySelector('.metric__base'), 'строка базы занимает место и в пустом слоте');
});

test('CMP-1 positive control: без базы прежняя дельта без подписи', () => {
  const lead = leadNode(0.09);
  assert.equal(lead.querySelector('.metric__base'), null);
  assert.ok(classes(lead).includes('metric__lead'));
});

test('CMP-2 плитка второй строки подписывает базу прошлым периодом из контекста', () => {
  let content;
  tally('count')({ setHead() {}, setState() {}, setContent(value) { content = value; } }, {
    slice: [rating(), rating()], previousSlice: [rating()], previousPeriod: APRIL, state: {}, verbatim: { status: 'idle' },
  });
  assert.match(text(content.querySelector('.metric__base')), /к 01\.04–30\.04\.26$/);
});

test('CMP-2 VOC канала и сегменты подписывают базу прошлого периода', () => {
  const rows = [rating({ appeal_date: '2026-03-15' }), rating({ appeal_date: '2026-05-10' })];
  let content;
  const block = { setTitle() {}, setHead() {}, setState() {}, setContent(value) { content = value; } };
  renderVocChannel(block, {
    slice: [rating(), rating()], previousSlice: [rating({ mark: 4 })], state: { channel: 'АБМ', filters: {} },
    period: { from: '2026-05-01', to: '2026-05-31' }, previousPeriod: APRIL, reference: {}, label: (_d, k) => k,
    dimensions: DIMENSIONS, rows,
  });
  assert.match(text(content.querySelector('.metric__base')), /к 01\.04–30\.04\.26$/);

  vocSegment(0)(block, {
    segments: ['ММБ'], state: { channel: 'АБМ', filters: {} }, period: { from: '2026-05-01', to: '2026-05-31' },
    previousPeriod: APRIL, rows, reference: {}, label: (_d, k) => k, setState() {},
    select: () => ({ rows: [rating(), rating()], previous: [rating({ mark: 4 })] }),
  });
  assert.match(text(content.querySelector('.metric__base')), /к 01\.04–30\.04\.26$/);
});

test('CMP-3 база не шире данных: прошлый период начат до первой оценки — подпись с первой оценки', () => {
  const rows = [rating({ appeal_date: '2026-04-20' }), rating({ appeal_date: '2026-05-10' })];
  assert.deepEqual(comparedPeriod(APRIL, rows), { ...APRIL, from: '2026-04-20' });
  assert.equal(comparedPeriod(APRIL, [rating({ appeal_date: '2026-03-01' })]), APRIL, 'данные раньше периода — подпись целиком');
  assert.equal(comparedPeriod(APRIL, []), APRIL);
  assert.equal(comparedPeriod(APRIL, [rating({ appeal_date: '2026-06-01' })]), APRIL, 'данных в периоде нет — не выдумывать начало после конца');
  assert.equal(comparedPeriod(null, rows), null);
});

test('CMP-3 легенда графика называет даты прошлого периода, обрезанные по данным', () => {
  const source = read('site/js/blocks/dynamics.js');
  assert.match(source, /const compared = comparedPeriod\(context\.previousPeriod, context\.rows\);/);
  assert.match(source, /legendItem\(`Прошлый период \(\$\{formatDayRange\(compared\.from, compared\.to\)\}\)`/);
});

test('CMP-4 кнопка таймлайна называет действие: «Вернуть общий период»', () => {
  const timeline = chartTimeline({ rows: [], periodControl: null, select() { throw new Error('select must not run'); } });
  const button = timeline.node.querySelector('.chart-toggle');
  assert.equal(text(button), 'Вернуть общий период');
});
