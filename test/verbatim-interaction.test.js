import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import * as verbatim from '../site/js/verbatim.js';

installFakeDocument();
const { createBlock } = await import('../site/js/block.js');
const { renderVerbatimCards } = await import('../site/js/blocks/verbatim-cards.js');
const period = { from: '2026-05-01', to: '2026-05-31' };
const rows = Array.from({ length: 12 }, (_, index) => rating({ voc_ccode: `P${index}`, mark: 1, problem: `Тема ${String(index).padStart(2, '0')}`, domain: `ФО ${index}`, category: `ДКО ${index}` }));
rows.push(rating({ voc_ccode: 'other', problem: 'Тема 00', domain: 'ФО 0', category: 'ДКО 0', segment: 'КИБ', mark: 3 }));
const data = { items: Object.fromEntries(rows.map((row) => [row.voc_ccode, { client_comment: `Синтетическая цитата ${row.voc_ccode}` }])) };
function context() {
  return { rows, slice: rows, previousSlice: [], period, state: { channel: 'АБМ', filters: {}, focus: null },
    verbatim: { status: 'ready', data }, label: (_, code) => code, requestVerbatim() {},
    select: ({ from, to }) => ({ rows: rows.filter((row) => row.appeal_date >= from && row.appeal_date <= to), period: { from, to } }) };
}
const cards = (block) => block.element.querySelectorAll('.verbatim-card');
const more = (block) => block.element.querySelector('.verbatim-problems__more');
const tab = (block, label) => block.element.querySelectorAll('.segmented__tab').find((node) => node.dataset.label === label);

test('random quote excludes repeated text, keeps the cut pool and segment, and handles singleton', () => {
  assert.equal(typeof verbatim.nextProblemQuote, 'function');
  const current = [rows[0], rows.at(-1), rating({ voc_ccode: 'dup', mark: 2, problem: 'Тема 00' }), rows[1]];
  const texts = { items: { ...data.items, dup: { client_comment: data.items.P0.client_comment } } };
  const [card] = verbatim.buildProblemCards([], current, period, texts);
  assert.equal(card.quote, 'Синтетическая цитата P0');
  assert.deepEqual(verbatim.nextProblemQuote(card, card.quote, () => 0), { quote: 'Синтетическая цитата other', quoteSegment: 'КИБ', quoteDate: '2026-05-01', quoteRating: 3 });
  assert.deepEqual(verbatim.nextProblemQuote(card, 'Синтетическая цитата other', () => 0.99), { quote: 'Синтетическая цитата P0', quoteSegment: 'ММБ', quoteDate: '2026-05-01', quoteRating: 1 });
  const [singleton] = verbatim.buildProblemCards([], [rows[1]], period, data);
  assert.equal(verbatim.nextProblemQuote(singleton, singleton.quote).quote, singleton.quote);
  for (const cut of ['domain', 'category']) {
    const [scoped] = verbatim.buildProblemCards([], [rows[0], rows.at(-1)], period, data, 'frequent', { cut });
    assert.equal(verbatim.nextProblemQuote(scoped, scoped.quote, () => 0).quote, 'Синтетическая цитата other');
  }
});

test('card click and Enter/Space rotate quote in place without changing statistics or losing focus', () => {
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, context());
  const card = cards(block)[0];
  const count = readableText(card.querySelector('.verbatim-card__count'));
  card.focus();
  assert.equal(card.getAttribute('role'), 'button');
  card.dispatch('click');
  assert.equal(card.title, 'Синтетическая цитата other');
  assert.equal(card.dispatch('keydown', { key: ' ', repeat: true }).defaultPrevented, true, 'held Space must not scroll the page');
  assert.equal(card.title, 'Синтетическая цитата other', 'held key must not rotate again');
  assert.match(readableText(card.querySelector('.verbatim-card__source')), /КИБ/);
  assert.match(card.getAttribute('aria-label'), /Синтетическая цитата other.*КИБ/);
  assert.equal(document.activeElement, card);
  assert.equal(card.dispatch('keydown', { key: 'Enter' }).defaultPrevented, true);
  assert.equal(card.title, 'Синтетическая цитата P0');
  assert.equal(card.dispatch('keydown', { key: ' ' }).defaultPrevented, true);
  assert.equal(card.title, 'Синтетическая цитата other');
  assert.equal(readableText(card.querySelector('.verbatim-card__count')), count);
  assert.notEqual(cards(block)[1].getAttribute('role'), 'button', 'one text is not a dead interactive button');
});

test('random selection reaches either remaining unique text and excludes comments outside the passed slice', () => {
  const current = [rows[0], rows.at(-1), rating({ voc_ccode: 'third', mark: 4, problem: 'Тема 00', segment: 'СКБ' })];
  const texts = { items: { ...data.items, third: { client_comment: 'Третья синтетическая цитата' }, hidden: { client_comment: 'Вне среза' } } };
  const [card] = verbatim.buildProblemCards([], current, period, texts);
  assert.deepEqual(verbatim.nextProblemQuote(card, card.quote, () => 0), { quote: 'Синтетическая цитата other', quoteSegment: 'КИБ', quoteDate: '2026-05-01', quoteRating: 3 });
  assert.deepEqual(verbatim.nextProblemQuote(card, card.quote, () => 0.99), { quote: 'Третья синтетическая цитата', quoteSegment: 'СКБ', quoteDate: '2026-05-01', quoteRating: 4 });
  const [filtered] = verbatim.buildProblemCards([], [rows[0]], period, texts);
  assert.equal(verbatim.nextProblemQuote(filtered, filtered.quote, () => 0.99).quote, 'Синтетическая цитата P0');
});

test('J-23 show more adds four then remainder, preserves rotated quote, and focuses new cards', () => {
  const block = createBlock({ title: 'Топ проблем' });
  const ctx = context();
  renderVerbatimCards(block, ctx);
  assert.equal(cards(block).length, 4);
  cards(block)[0].dispatch('click');
  more(block).dispatch('click');
  assert.equal(cards(block).length, 8);
  assert.equal(cards(block)[0].title, 'Синтетическая цитата other');
  assert.equal(document.activeElement, cards(block)[4]);
  more(block).dispatch('click');
  assert.equal(cards(block).length, 12);
  assert.equal(more(block), null);
  renderVerbatimCards(block, ctx);
  assert.equal(cards(block).length, 12, 'same slice render preserves expansion');
});

test('same scope refresh cannot retain a quote whose source left the current pool', () => {
  const block = createBlock({ title: 'Топ проблем' });
  const ctx = context();
  renderVerbatimCards(block, ctx);
  cards(block)[0].dispatch('click');
  assert.equal(cards(block)[0].title, 'Синтетическая цитата other');
  renderVerbatimCards(block, { ...ctx, rows: [rows[0]], slice: [rows[0]] });
  assert.equal(cards(block)[0].title, 'Синтетическая цитата P0');
  assert.match(readableText(cards(block)[0].querySelector('.verbatim-card__source')), /ММБ/);
  renderVerbatimCards(block, ctx);
  assert.equal(cards(block)[0].title, 'Синтетическая цитата P0', 'invalidated choice is not resurrected');
});

test('slice, cut and mode changes reset expansion and quote choice including empty transitions', () => {
  const block = createBlock({ title: 'Топ проблем' });
  let ctx = context();
  const expanded = () => { more(block).dispatch('click'); assert.equal(cards(block).length, 8); };
  renderVerbatimCards(block, ctx);
  expanded();
  tab(block, 'ФО').dispatch('click');
  assert.equal(cards(block).length, 4);
  expanded();
  tab(block, 'Новые').dispatch('click');
  assert.equal(cards(block).length, 4);
  tab(block, 'Проблематика').dispatch('click');
  tab(block, 'Частотные').dispatch('click');
  for (const state of [{ channel: 'НИБ' }, { filters: { segment: ['ММБ'] } }]) {
    expanded();
    ctx = { ...ctx, state: { ...ctx.state, ...state } };
    renderVerbatimCards(block, ctx);
    assert.equal(cards(block).length, 4);
  }
  expanded();
  renderVerbatimCards(block, { ...ctx, state: { ...ctx.state, focus: '2026-05-01' } });
  assert.equal(cards(block).length, 8, 'J-49: день графика блок не меняет и раскрытие не сбрасывает');
  ctx = context();
  renderVerbatimCards(block, ctx);
  cards(block)[0].dispatch('click');
  expanded();
  renderVerbatimCards(block, { ...ctx, slice: [], period: { from: '2026-06-01', to: '2026-06-30' } });
  renderVerbatimCards(block, ctx);
  assert.equal(cards(block).length, 4);
  assert.equal(cards(block)[0].title, 'Синтетическая цитата P0');
});

test('J-19 collapse restores the initial row of four cards after partial or full expansion, retains quote and resets button focus',()=>{
 const block=createBlock({title:'Топ проблем'});renderVerbatimCards(block,context());
 const hide=()=>block.element.querySelector('.verbatim-problems__collapse');
 assert.equal(hide(),null);
 cards(block)[0].dispatch('click');const quote=cards(block)[0].title;
 more(block).dispatch('click');assert.ok(hide());
 hide().dispatch('click');assert.equal(cards(block).length,4);assert.equal(hide(),null);
 assert.equal(cards(block)[0].title,quote);assert.equal(document.activeElement,more(block));
 more(block).dispatch('click');more(block).dispatch('click');
 assert.equal(more(block),null);assert.ok(hide());
 hide().dispatch('click');assert.equal(cards(block).length,4);assert.ok(more(block));
});
