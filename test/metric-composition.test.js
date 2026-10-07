/**
 * Композиция сегментной карточки (E-03): слот дельты есть и без сравнения, пометка выборки
 * стоит под дельтой, значение и объём — последней строкой, на общей нижней линии.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument, readableText } from './fake-dom.js';
import { ratingsWithMarks } from './helpers/ratings.js';

installFakeDocument();
const { leadNode } = await import('../site/js/blocks/metric-card.js');
const { vocSegment } = await import('../site/js/blocks/voc-segment.js');

const classes = (node) => node.attributes.class.split(' ');

test('слот дельты без сравнения пуст и скрыт от screen reader, но остаётся в композиции (B-07)', () => {
  const empty = leadNode(null);
  assert.ok(classes(empty).includes('metric__lead') && classes(empty).includes('metric__lead--empty'));
  assert.deepEqual([empty.attributes['aria-hidden'], readableText(empty).trim()], ['true', '']);
  const shown = leadNode(0.09);
  assert.ok(classes(shown).includes('metric__lead') && !classes(shown).includes('metric__lead--empty'));
  assert.equal(shown.attributes['aria-hidden'], undefined);
});

function renderSegment(rows, previous) {
  let content = null;
  const block = { setHead() {}, setState() {}, setTitle() {}, setContent: (node) => { content = node; } };
  const context = { segments: ['КИБ'], state: { filters: {} }, label: (key, code) => code, select: () => ({ rows, previous }), setState() {} };
  vocSegment(0)(block, context);
  return content.children.map((child) => classes(child).find((name) => name.startsWith('metric__')));
}

test('малая выборка: дельта, под ней пометка, значение и объём — последней строкой (B-08)', () => {
  assert.deepEqual(renderSegment(ratingsWithMarks([5, 4, 5]), ratingsWithMarks([5, 5])), ['metric__lead', 'metric__warning', 'metric__row']);
});

test('без предыдущего периода слот дельты остаётся, строка значения — та же последняя', () => {
  assert.deepEqual(renderSegment(ratingsWithMarks(Array(200).fill(5)), []), ['metric__lead', 'metric__row']);
});

test('большая карточка: правая колонка сверху — дельта, пометка, коридор и объём; значение последним, слева внизу', async () => {
  const { renderVocChannel } = await import('../site/js/blocks/voc-channel.js');
  const render = (slice, previousSlice) => {
    let content = null;
    const block = { setHead() {}, setState() {}, setTitle() {}, setContent: (node) => { content = node; } };
    renderVocChannel(block, { slice, previousSlice, state: { channel: 'АБМ', filters: {} }, period: { from: '2026-05-01', to: '2026-05-31' }, reference: null, label: (key, code) => code, dimensions: [] });
    return content.children.map((child) => classes(child).find((name) => name.startsWith('metric__')));
  };
  assert.deepEqual(render(ratingsWithMarks([5, 4]), ratingsWithMarks([5])), ['metric__lead', 'metric__warning', 'metric__aside', 'metric__value']);
  assert.deepEqual(render(ratingsWithMarks(Array(200).fill(5)), []), ['metric__lead', 'metric__aside', 'metric__value']);
});

test('вторая строка: точка тренда — сплошная, перед заголовком, а не справа в шапке (E-04)', async () => {
  const { tally } = await import('../site/js/blocks/tally.js');
  const heads = [];
  const block = { setHead: (head = {}) => heads.push(head), setState() {}, setContent() {} };
  tally('share5')(block, { slice: ratingsWithMarks([5, 5, 4]), previousSlice: ratingsWithMarks([5, 4]) });
  const { marker, note } = heads.at(-1);
  assert.equal(note, undefined);
  assert.ok(classes(marker).includes('status-dot--row') && classes(marker).includes('tone--positive'), marker.attributes.class);
});

test('слот marker шапки: точка перед заголовком, вызов setHead без аргументов её гасит', async () => {
  const { createBlock } = await import('../site/js/block.js');
  const { statusDot } = await import('../site/js/components/status-dot.js');
  const block = createBlock({ title: 'Доля 5' });
  const [marker, heading] = block.element.querySelector('.card__head').children;
  block.setHead({ marker: statusDot('positive', 'row') });
  assert.deepEqual([classes(marker), classes(heading)], [['card__marker'], ['card__title']]);
  assert.equal(marker.children.length, 1);
  block.setHead();
  assert.equal(marker.children.length, 0);
});
