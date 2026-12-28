/**
 * J-37: с чем сравниваем — видно на экране (docs/ui-texts.md §2, §9):
 * даты прошлого периода в легенде графика, кнопка возврата периода называет действие (§5).
 * J-65: база дельт карточек метрик — одна строка шапки, а не подпись под каждой дельтой.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { FakeElement, installFakeDocument, readableText } from './fake-dom.js';
import { startDashboard } from './helpers/dashboard-harness.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { tally } = await import('../site/js/blocks/tally.js');
const { chartTimeline } = await import('../site/js/components/chart-timeline.js');
const { comparedPeriod, metricsBase } = await import('../site/js/core/period.js');
const { renderHeader } = await import('../site/js/shell/header.js');
const { renderVocChannel } = await import('../site/js/blocks/voc-channel.js');
const { vocSegment } = await import('../site/js/blocks/voc-segment.js');
const { DIMENSIONS } = await import('../site/js/core/dimensions.js');

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const classes = (node) => node.attributes.class.split(' ');
const text = (node) => readableText(node).replace(/\s/g, ' ').trim();
const APRIL = { from: '2026-04-01', to: '2026-04-30' };

function renderHeaderMeta(comparedTo) {
  const host = new FakeElement('div');
  const period = { from: '2026-05-01', to: '2026-05-31' };
  renderHeader(host, {
    channels: ['АБМ'], dimensions: [], state: { channel: 'АБМ', filters: {} }, period, label: (_d, k) => k, reference: {},
    manifest: { period, generated_at: '2026-06-01T00:00:00Z' }, source: 'data', rowsInSlice: 2, comparedTo,
    onChannelChange() {}, onPeriodChange() {}, onFilterChange() {},
  });
  return host.querySelector('.shell-head__compared');
}

test('CMP-1 J-65: база дельт — одна строка шапки, предлог не висит', () => {
  const line = renderHeaderMeta(APRIL);
  assert.ok(line, 'positive control: база передана — строка есть');
  assert.equal(line.textContent.replace(/\s/g, ' '), 'Дельта в карточках метрик — от 01.04–30.04.26 к 01.05–31.05.26', 'обе даты: «к …» без текущего периода читали как «на …»');
  assert.match(line.textContent, /от\u00a001\.04/, '«от» не отрывается от дат при переносе');
  assert.match(line.textContent, /к\u00a001\.05/, '«к» не отрывается от дат при переносе');
  assert.equal(renderHeaderMeta(null), null, 'нет базы — нет строки');
});

test('CMP-2 J-65: база — по оценкам канала за прошлый период, а не по срезу сегмента (D-43)', () => {
  const channelRows = [rating({ appeal_date: '2026-04-10', segment: 'ММБ' }), rating({ appeal_date: '2026-05-10', segment: 'КИБ' })];
  assert.deepEqual(metricsBase(APRIL, channelRows), { ...APRIL, from: '2026-04-10' }, 'КИБ без прошлых оценок, но у канала они есть — база остаётся, не шире данных');
  assert.equal(metricsBase(APRIL, [rating({ appeal_date: '2026-05-10' })]), null, 'у канала нет прошлых оценок — нет и дельт, нет и базы');
  assert.equal(metricsBase(null, channelRows), null);
  /* Оценки канала из `allRoles` — до сужения ролью: база одна на все плитки */
  /* Строка базы — только у вида главной (главная и «Для аналитика»): на других страницах карточек метрик нет */
  assert.match(read('site/js/main.js'), /comparedTo: viewOf\(state\.page\) === DEFAULT_PAGE \? metricsBase\(context\.previousPeriod, channelRowsOf\(context\.allRoles, state\.channel\)\) : null/);
});

test('CMP-2 J-65: карточки не подписывают базу сами, дельта при этом есть', () => {
  const rows = [rating({ appeal_date: '2026-04-15' }), rating({ appeal_date: '2026-05-10' })];
  let content;
  const block = { setTitle() {}, setHead() {}, setState() {}, setContent(value) { content = value; } };
  const cards = [];
  renderVocChannel(block, {
    slice: [rating(), rating()], previousSlice: [rating({ mark: 4 })], state: { channel: 'АБМ', filters: {} },
    period: { from: '2026-05-01', to: '2026-05-31' }, previousPeriod: APRIL, reference: {}, label: (_d, k) => k, dimensions: DIMENSIONS, rows,
  });
  cards.push(content);
  vocSegment(0)(block, {
    segments: ['ММБ'], state: { channel: 'АБМ', filters: {} }, period: { from: '2026-05-01', to: '2026-05-31' },
    previousPeriod: APRIL, rows, reference: {}, label: (_d, k) => k, setState() {},
    select: () => ({ rows: [rating(), rating()], previous: [rating({ mark: 4 })] }),
  });
  cards.push(content);
  tally('shareLow')(block, { slice: [rating(), rating()], previousSlice: [rating()], previousPeriod: APRIL, rows, state: {} });
  cards.push(content);
  for (const card of cards) {
    assert.ok(card.querySelector('.metric__lead:not(.metric__lead--empty)') ?? card.querySelector('.metric__lead'), 'positive control: дельта есть');
    assert.doesNotMatch(text(card), /к 01\.04/, 'базы в карточке нет');
    assert.equal(card.querySelector('.metric__base'), null);
  }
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
  assert.match(source, /legendItem\(`Прошлый период \(\$\{formatDayRange\(compared\.from, shownTo\)\}\)`/);
});

test('CMP-4 кнопка таймлайна называет действие: «Вернуть общий период» — иконка с именем, без своего окна её нет', () => {
  const timeline = chartTimeline({ rows: [], periodControl: { local: true }, select() { throw new Error('select must not run'); } });
  const button = timeline.node.querySelector('.chart-timeline__reset');
  assert.equal(button.getAttribute('aria-label'), 'Вернуть общий период');
  assert.equal(button.title, 'Вернуть общий период');
  assert.equal(button.disabled, false);
  const shared = chartTimeline({ rows: [], periodControl: { local: false }, select() { throw new Error('select must not run'); } });
  assert.equal(shared.node.querySelector('.chart-timeline__reset').disabled, true, 'общий период — возвращать нечего');
});

/* Последним в файле: startDashboard заменяет document и остальные globals */
test('CMP-2 J-65: каналы начинаются в разные даты — база в шапке по оценкам выбранного канала, а не роли', async () => {
  const on = (channel, date, role) => rating({ channel, appeal_date: date, role });
  const rows = [
    on('АБМ', '2026-03-10', 'Предприниматель'), on('АБМ', '2026-04-01', 'Бухгалтер'), on('АБМ', '2026-05-10', 'Бухгалтер'),
    on('НИБ', '2026-04-20', 'Предприниматель'), on('НИБ', '2026-04-25', 'Бухгалтер'), on('НИБ', '2026-05-10', 'Бухгалтер'),
  ];
  /* «Роли 2» отложена (`OFF` в core/features.js): тест включает её */
  const { DEV, PAGE_STATUS } = await import('../site/js/core/features.js');
  PAGE_STATUS.roles2 = DEV;
  const { document, go, search, settle } = await startDashboard({ hostname: 'localhost', ratings: () => rows });
  const lineOn = async (page, channel, month, last) => {
    go(`?page=${page}&channel=${channel}&preset=custom&from=2026-${month}-01&to=2026-${month}-${last}`);
    await settle();
    assert.equal(document.body.querySelectorAll('.state--error').length, 0);
    assert.equal(new URLSearchParams(search()).get('page'), page, 'positive control: открыта эта страница');
    assert.ok(document.getElementById('header').textContent.includes(channel), 'positive control: шапка нарисована');
    const line = document.getElementById('page-meta').querySelector('.shell-head__compared');
    return line && line.textContent.replace(/\s/g, ' ');
  };
  for (const [page, where] of [['voc', 'карточках метрик'], ['role-accountant', 'карточках метрик'], ['roles2', 'плитках ролей']]) {
    const base = (from, to) => `Дельта в ${where} — от ${from} к ${to}`;
    assert.equal(await lineOn(page, 'АБМ', '05', 31), base('31.03–30.04.26', '01.05–31.05.26'), page);
    assert.equal(await lineOn(page, 'НИБ', '05', 31), base('20.04–30.04.26', '01.05–31.05.26'), `${page}: с первой оценки канала, не роли и не соседнего канала`);
    assert.equal(await lineOn(page, 'АБМ', '04', 30), base('10.03–31.03.26', '01.04–30.04.26'), page);
    assert.equal(await lineOn(page, 'НИБ', '04', 30), null, `${page}: у канала нет оценок за прошлый период — нет строки`);
  }
});
