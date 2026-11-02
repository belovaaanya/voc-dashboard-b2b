/** R-49: разрезы «Топ проблем» — проблематика, ФО, ДКО; тег — значение разреза, доля — треугольником, у цитаты — сегмент. */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { createBlock } = await import('../site/js/block.js');
const { renderVerbatimCards, shareTrend } = await import('../site/js/blocks/verbatim-cards.js');
const { delta } = await import('../site/js/components/delta.js');
const { buildProblemCards, buildVerbatimRows, PROBLEM_CUTS } = await import('../site/js/verbatim.js');

const PERIOD = { from: '2026-05-01', to: '2026-05-31', preset: 'month', complete: true };
const MULTI = [
  { domain: 'ФО 1', problem: 'Проблема 1' },
  { domain: 'ФО 2', problem: 'Проблема 2' },
  { domain: 'ФО 2', problem: 'Проблема 3' },
];
const CURRENT = [
  rating({ voc_ccode: 'M', mark: 1, segment: 'КИБ', domain: 'ФО 1', problem: 'Проблема 1', category: 'Категория А', annotations: MULTI }),
  rating({ voc_ccode: 'A', mark: 2, segment: 'ММБ', domain: 'ФО 1', problem: 'Проблема 1', category: 'Категория А' }),
  rating({ voc_ccode: 'B', mark: 3, segment: 'СКБ', domain: 'ФО 3', problem: null, category: null }),
  rating({ voc_ccode: 'C', mark: 5, segment: 'ММБ', domain: 'ФО 3', problem: null, category: '  ' }),
];
const PREVIOUS = [
  rating({ voc_ccode: 'P1', appeal_date: '2026-04-02', domain: 'ФО 1', problem: 'Проблема 1', category: 'Категория А' }),
  rating({ voc_ccode: 'P2', appeal_date: '2026-04-03', domain: 'ФО 3', category: 'Категория А' }),
];
const VERBATIM = { items: Object.fromEntries([...CURRENT, ...PREVIOUS].map(({ voc_ccode: id }) => [id, { client_comment: `Комментарий ${id}` }])) };

const projection = (cut) => buildProblemCards(PREVIOUS, CURRENT, PERIOD, VERBATIM, 'frequent', { cut })
  .map(({ key, count, currentShare }) => [key, count, currentShare]);

test('J-27 top cards omit undefined problem/category only in their own cut, retaining all ratings in the denominator', () => {
  const rows = [
    rating({ voc_ccode: 'empty', problem: '  ПРОБЛЕМА   НЕ ОПРЕДЕЛЕНА ', category: 'Нет категории' }),
    rating({ voc_ccode: 'mixed', annotations: [{ problem: 'Проблема не определена' }, { problem: 'Проблема 1' }], category: 'Категория А' }),
    rating({ voc_ccode: 'coded', problem: 'P0', category: 'C0' }),
    rating({ voc_ccode: 'valid', problem: 'Проблема не определена приложением', category: 'Нет категории клиента' }),
  ];
  const reference = { labels: { problem: { P0: 'Проблема не определена' }, category: { C0: 'нет категории' } } };
  const verbatim = { items: Object.fromEntries(rows.map(row => [row.voc_ccode, { client_comment: 'Тестовая цитата' }])) };
  for (const mode of ['frequent', 'emerging']) {
    const cards = cut => buildProblemCards(rows, rows, PERIOD, verbatim, mode, { cut, reference, limit: 20 });
    assert.deepEqual(cards('problem').map(card => card.key).sort(), ['Проблема 1', 'Проблема не определена приложением']);
    assert.deepEqual(cards('category').map(card => card.key).sort(), ['Категория А', 'Нет категории клиента']);
    assert.ok([...cards('problem'), ...cards('category')].every(card => card.currentShare === 25 && card.previousShare === 25));
    assert.ok(cards('domain').some(card => card.key === 'Платежи'), 'ФО сохраняется: исключение относится только к указанным разрезам');
  }
});

test('J-32 DLP block is hidden in all top cuts without removing facts or other labels', () => {
  const blocked = { problem: 'DLP-блок', domain: 'DLP-блок' };
  const rows = [
    rating({ voc_ccode: 'direct', annotations: [blocked], category: ' DLP-БЛОК ' }),
    rating({ voc_ccode: 'mixed', annotations: [blocked, { problem: 'Обычная проблема', domain: 'Обычный ФО' }], category: 'Обычная категория' }),
    rating({ voc_ccode: 'coded', annotations: [{ problem: 'D0', domain: 'D0' }], category: 'D0' }),
    rating({ voc_ccode: 'near', annotations: [{ problem: 'Ошибка dlp-блок', domain: 'ФО dlp-блок' }], category: 'Категория dlp-блок' }),
  ];
  const reference = { labels: Object.fromEntries(['problem', 'domain', 'category'].map(cut => [cut, { D0: 'dlp‑блок' }])) };
  const verbatim = { items: Object.fromEntries(rows.map(r => [r.voc_ccode, { client_comment: 'Синтетический отзыв' }])) };
  for (const mode of ['frequent', 'emerging']) for (const cut of ['problem', 'domain', 'category']) {
    const cards = buildProblemCards(rows, rows, PERIOD, verbatim, mode, { cut, reference, limit: 20 });
    assert.equal(cards.length, 2, `${mode}/${cut}`);
    assert.ok(cards.every(card => !['D0', 'DLP-блок', ' DLP-БЛОК '].includes(card.key)));
    assert.ok(cards.every(card => card.currentShare === 25 && card.previousShare === 25));
  }
  assert.equal(buildVerbatimRows(rows, verbatim, reference).length, 4);
  assert.ok(buildVerbatimRows(rows, verbatim, reference).find(r => r.vocCcode === 'direct').problems.includes('DLP-блок'));
});

test('R-49 разрез «Проблематика»: каждая проблема меток D-58 получает оценку один раз, доля — от всех оценок среза', () => {
  assert.deepEqual(projection('problem'), [['Проблема 1', 2, 50], ['Проблема 2', 1, 25], ['Проблема 3', 1, 25]]);
});

test('R-49 разрез «ФО»: две метки одной ФО у оценки считаются один раз', () => {
  assert.deepEqual(projection('domain'), [['ФО 1', 2, 50], ['ФО 2', 1, 25]], 'ФО 3 — только у оценок без проблемы');
  const doubled = { ...PROBLEM_CUTS, domain: (row) => (row.annotations ?? [row]).map(({ domain }) => domain) };
  assert.deepEqual(doubled.domain(CURRENT[0]), ['ФО 1', 'ФО 2', 'ФО 2'], 'positive control: без дедупликации ФО 2 попала бы дважды');
});

test('R-49 разрез «ДКО»: оценки без категории негатива не входят, но остаются в знаменателе доли', () => {
  assert.deepEqual(projection('category'), [['Категория А', 2, 50]]);
  const [card] = buildProblemCards(PREVIOUS, CURRENT, PERIOD, VERBATIM, 'frequent', { cut: 'category' });
  assert.equal(card.previousShare, 100, 'прошлый период — тоже от всех его оценок');
  assert.throws(() => buildProblemCards(PREVIOUS, CURRENT, PERIOD, VERBATIM, 'frequent', { cut: 'role' }), /разрез/);
});

test('R-49 цитата несёт сегмент своей оценки', () => {
  const cards = buildProblemCards(PREVIOUS, CURRENT, PERIOD, VERBATIM, 'frequent', { cut: 'domain' });
  assert.deepEqual(cards.map(({ key, quote, quoteSegment }) => [key, quote, quoteSegment]), [
    ['ФО 1', 'Комментарий M', 'КИБ'], ['ФО 2', 'Комментарий M', 'КИБ'],
  ]);
});

function contextFor() {
  const labels = { segment: { КИБ: 'Крупный бизнес', ММБ: 'Малый бизнес' } };
  return {
    rows: [...PREVIOUS, ...CURRENT],
    slice: CURRENT,
    previousSlice: PREVIOUS,
    state: { channel: 'АБМ', filters: {}, focus: null },
    period: PERIOD,
    previousPeriod: { from: '2026-04-01', to: '2026-04-30' },
    label: (dimension, code) => labels[dimension]?.[code] ?? code,
    verbatim: { status: 'ready', data: VERBATIM, error: null },
    requestVerbatim() {},
  };
}

const cutTab = (block, label) => block.element.querySelectorAll('.segmented__tab').find((tab) => tab.dataset.label === label);
const tagNodes = (block) => block.element.querySelectorAll('.verbatim-card').flatMap((card) => card.querySelectorAll('.tag'));
const tags = (block) => tagNodes(block).map(readableText);

test('R-49 тег карточки — значение выбранного разреза, переключатель разреза в шапке рядом с видами', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const groups = block.element.querySelectorAll('.segmented').map((group) => group.attributes['aria-label']);
  assert.deepEqual(groups, ['Разрез топа проблем', 'Вид прямой речи']);
  assert.deepEqual(tags(block), ['Проблема 1', 'Проблема 2', 'Проблема 3']);
  assert.ok(tagNodes(block).every((node) => !node.classList.contains('tag--truncate')), 'J-23: название переносится целиком');

  try {
    cutTab(block, 'ФО').dispatch('click');
    assert.deepEqual(tags(block), ['ФО 1', 'ФО 2']);
    cutTab(block, 'ДКО').dispatch('click');
    assert.deepEqual(tags(block), ['Категория А']);
    assert.match(block.element.querySelector('.verbatim-card').attributes['aria-label'], /^Категория А\. 50,0\s%, доля снизилась\./);
  } finally {
    cutTab(block, 'Проблематика').dispatch('click');
  }
  assert.deepEqual(tags(block), ['Проблема 1', 'Проблема 2', 'Проблема 3'], 'positive control: возврат разреза возвращает теги');
});

test('R-49 под цитатой — код сегмента её оценки, полная подпись в подсказке и в имени (D-53)', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const [first] = block.element.querySelectorAll('.verbatim-card');
  const source = first.querySelector('.verbatim-card__source');
  const shown = source.querySelectorAll('span').find((node) => node.title);
  assert.deepEqual([source.textContent.startsWith('01.05.26 · КИБ'), shown.title, readableText(source).startsWith('01.05.26 · КИБ — Крупный бизнес')], [true, 'Крупный бизнес', true]);
  assert.match(first.attributes['aria-label'], /Цитата: Комментарий M — сегмент КИБ — Крупный бизнес\./);
});

test('R-49 тренд доли — треугольник тона: рост доли — плохо, снижение — хорошо, без изменения — нейтральная черта', () => {
  const shape = (shareDelta) => {
    const trend = shareTrend(shareDelta);
    const node = delta({ text: '1 %', direction: trend.direction, tone: trend.tone, caption: trend.label, plain: true, triangle: true });
    const svg = node.children.find((child) => child.tag === 'svg');
    return [node.attributes.class.match(/tone--\w+/)[0], svg.children[0].attributes.fill, svg.children[0].attributes.d, readableText(node)];
  };
  assert.deepEqual(shape(2), ['tone--negative', 'currentColor', 'M8 4.5 12 11H4Z', '1 %, доля выросла']);
  assert.deepEqual(shape(-2), ['tone--positive', 'currentColor', 'M8 11.5 4 5h8Z', '1 %, доля снизилась']);
  assert.deepEqual(shape(0).slice(0, 1), ['tone--neutral']);
  assert.deepEqual(shape(null).slice(0, 1), ['tone--neutral']);
  const arrow = delta({ text: '1 %', direction: 'up', plain: true }).children.find((child) => child.tag === 'svg');
  assert.equal(arrow.children[0].attributes.fill, 'none', 'positive control: без triangle — контурная стрелка');
});

test('J-29 near-zero share changes use neutral gray inclusively, preserving direction', () => {
  for (const value of [-0.1, -0.01, 0, 0.01, 0.1, 20.1 - 20, 20 - 20.1]) {
    const trend = shareTrend(value);
    assert.equal(trend.tone, 'neutral', `gray for ${value}`);
    assert.equal(trend.direction, value > 0 ? 'up' : value < 0 ? 'down' : 'flat');
  }
  assert.equal(shareTrend(0.100001).tone, 'negative');
  assert.equal(shareTrend(-0.100001).tone, 'positive');
  assert.equal(shareTrend(null).tone, 'neutral');
  assert.equal(shareTrend(-0.05).label, 'доля снизилась');
});

test('R-49 карточка рисует долю треугольником с подписью направления', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const share = block.element.querySelector('.verbatim-card__share').querySelector('.delta');
  const svg = share.children.find((child) => child.tag === 'svg');
  assert.equal(svg.children[0].attributes.fill, 'currentColor');
  assert.match(readableText(share), /, доля (выросла|снизилась|без изменения)/);
});

test('R-49 разрез «ФО»: метка без проблемы (похвала с ФО) в карточки не входит', () => {
  assert.deepEqual(PROBLEM_CUTS.domain({ mark: 5, domain: 'ФО 1', problem: null }), []);
  assert.deepEqual(PROBLEM_CUTS.domain({ annotations: [{ domain: 'ФО 1', problem: null }, { domain: 'ФО 2', problem: 'П' }] }), ['ФО 2']);
});
