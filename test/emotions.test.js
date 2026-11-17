/* Блок «Эмоции» (J-348): таблица эмоций по тону и накалу, выбор строки и ячейки, лента отзывов выбора */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { EMPTY } = await import('../site/js/shell/block.js');
const { createBlock } = await import('../site/js/shell/block.js');
const { renderEmotions, EMOTIONS_NOTE } = await import('../site/js/blocks/emotions.js');
const { emotionTable, inEmotionPick } = await import('../site/js/core/verbatim.js');

const labelled = (id, emotion, intensity, extra = {}) => rating({ voc_ccode: id, emotion, emotion_intensity: intensity, ...extra });
const ROWS = [
  labelled('A1', 'Злость', 3), labelled('A2', 'Злость', 2), labelled('B1', 'Тревога', 1),
  labelled('C1', 'Разочарование', 3), labelled('W1', 'Пожелание', 0), labelled('S1', 'Удовлетворение', 2, { mark: 5 }),
  /* Оценка без комментария — полей эмоции нет: не считается */
  rating({ voc_ccode: 'X1' }),
];
const VERBATIM = { items: Object.fromEntries(ROWS.map(({ voc_ccode: id }) => [id, { client_comment: `Синтетика ${id}` }])) };
const context = (slice = ROWS, verbatim = { status: 'ready', data: VERBATIM, error: null }) => ({
  rows: slice, slice, state: { channel: 'АБМ', filters: {} }, period: { from: '2026-05-01', to: '2026-05-31' },
  label: (dimension, code) => code, reference: null, verbatim, requestVerbatim() {},
});

test('ядро: эмоции по группам тона, всего и по накалу; без комментария не считается', () => {
  const table = emotionTable(ROWS);
  assert.equal(table.total, 6);
  const negative = table.groups.find(({ tone }) => tone === 'negative');
  assert.equal(negative.total, 4);
  assert.deepEqual(negative.byIntensity, [0, 1, 1, 2]);
  assert.deepEqual(negative.rows.find(({ emotion }) => emotion === 'Злость'), { emotion: 'Злость', total: 2, byIntensity: [0, 0, 1, 1] });
  assert.deepEqual(table.groups.map(({ label }) => label), ['Негатив', 'Нейтрально', 'Позитив']);
  assert.equal(inEmotionPick(ROWS[0], { tone: 'negative', intensities: [2, 3] }), true);
  assert.equal(inEmotionPick(ROWS[5], { tone: 'negative', intensities: [2, 3] }), false, 'удовлетворение — не негатив');
  assert.equal(inEmotionPick(ROWS[6], { tone: 'negative' }), false);
});

test('пустой срез — EMPTY; таблица — строки эмоций под группами, сноска о точности, лента по умолчанию — острые', () => {
  const empty = createBlock({ id: 'emotions', title: 'Эмоции' });
  const states = [];
  empty.setState = (state) => states.push(state);
  renderEmotions(empty, context([]));
  assert.deepEqual(states, [EMPTY]);

  const block = createBlock({ id: 'emotions', title: 'Эмоции' });
  renderEmotions(block, context());
  assert.equal(readableText(block.element.querySelector('.emotions__note')), EMOTIONS_NOTE);
  assert.deepEqual(block.element.querySelectorAll('.emotions-table__head').map(readableText), ['Эмоция', 'Всего', 'Нет', 'Слабый', 'Выраженный', 'Острый'], 'накал словами в шапке');
  const names = block.element.querySelectorAll('.emotions-table__name').map(readableText);
  assert.deepEqual(names.slice(0, 3), ['Негатив', 'Злость', 'Разочарование']);
  assert.ok(names.includes('Нейтрально') && names.includes('Позитив'));
  const feed = () => readableText(block.element.querySelector('.verbatim-problems__feed'));
  assert.match(feed(), /Негатив · накалённые/, 'по умолчанию — накалённые: выраженный и острый');
  assert.match(feed(), /Синтетика A1/);
  assert.match(feed(), /Синтетика A2/);
  assert.match(feed(), /Синтетика C1/);
  assert.doesNotMatch(feed(), /Синтетика B1|Синтетика S1|Синтетика W1|Синтетика X1/, 'только острые негативные');
});

test('клик по строке — все отзывы эмоции, по ячейке — эмоция × накал; повторный клик снимает выбор', () => {
  const block = createBlock({ id: 'emotions', title: 'Эмоции' });
  renderEmotions(block, context());
  const pick = (key) => block.element.querySelectorAll('.emotions-table__pick').find((node) => node.dataset.pick === key);
  const key = (tone, emotion, intensities) => JSON.stringify([tone ?? null, emotion ?? null, intensities ?? null]);
  const feed = () => readableText(block.element.querySelector('.verbatim-problems__feed'));
  pick(key(null, 'Злость')).dispatch('click');
  assert.equal(pick(key(null, 'Злость')).getAttribute('aria-pressed'), 'true');
  assert.match(feed(), /Злость/);
  assert.match(feed(), /Синтетика A1/);
  assert.match(feed(), /Синтетика A2/);
  assert.doesNotMatch(feed(), /Синтетика C1/);
  pick(key(null, 'Злость', [3])).dispatch('click');
  assert.match(feed(), /Злость · острый/, 'накал словами');
  assert.match(feed(), /Синтетика A1/);
  assert.doesNotMatch(feed(), /Синтетика A2/, 'ячейка — только этот накал');
  pick(key(null, 'Злость', [3])).dispatch('click');
  assert.equal(pick(key(null, 'Злость', [3])).getAttribute('aria-pressed'), 'false', 'повторный клик снимает выбор');
  assert.match(feed(), /Выберите эмоцию/);
  pick(key('positive')).dispatch('click');
  assert.match(feed(), /Синтетика S1/, 'заголовок группы — все отзывы тона');
});
