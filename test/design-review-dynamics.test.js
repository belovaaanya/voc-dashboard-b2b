/** Ревью дизайнера 13.11: шапка «Динамики VOC» без дублей и одна структура строк ленты событий. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { createLabels } from '../site/js/core/labels.js';
import { customPeriod } from '../site/js/core/period.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { createSelector } from '../site/js/state/selection.js';

installFakeDocument();
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
globalThis.requestAnimationFrame ??= () => 0;
globalThis.cancelAnimationFrame ??= () => {};
const { createBlock } = await import('../site/js/shell/block.js');
const { renderDynamics } = await import('../site/js/blocks/dynamics.js');
const { renderInsights, eventText } = await import('../site/js/blocks/insights.js');

const reference = { operations: { АБМ: { A: { kp: 'D1' } } } };
const rows = Array.from({ length: 60 }, (_, day) => rating({ appeal_date: `2026-${day < 31 ? '04' : '05'}-${String((day % 31) + 1).padStart(2, '0')}`, operations: ['A'] }));

function context(periodControl = null) {
  const period = customPeriod('2026-05-01', '2026-05-20');
  const state = { channel: 'АБМ', filters: {} };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  return { rows, state, period, reference, select, label: createLabels(reference), slice: select().rows,
    previousSlice: select().previous, previousPeriod: select().previousPeriod, setState() {}, plans: null, periodControl };
}

test('неделя 16–22.11: название графика видно, как у соседних карточек; режим и число оценок — в шапке рядом с масштабом', () => {
  const block = createBlock({ id: 'dynamics', title: 'Динамика VOC', level: 3 });
  renderDynamics(block, context());
  const title = block.element.querySelector('.card__title');
  assert.doesNotMatch(title.attributes.class ?? '', /visually-hidden/, 'карточки группы аналитики — со своими видимыми заголовками');
  assert.equal(readableText(title), 'Динамика VOC');
  const tools = block.element.querySelector('.card__tools');
  assert.ok(tools.querySelector('.chart-legend__lead'), 'переключатель «Средний VOC / Урон» — в шапке');
  assert.match(readableText(tools.querySelector('.chart-legend__count')), /^Оценки: /);
  assert.equal(block.element.querySelector('.chart-legend .chart-legend__lead'), null, 'в строке легенды его больше нет');
  assert.equal(readableText(block.element.querySelector('.chart-timeline__caption')), 'Вся история', 'даты — в периоде шапки группы, не над полосой');
  assert.equal(block.element.querySelector('.chart-timeline__reset').disabled, true, 'общий период — возвращать нечего');

  /* Развёрнутая карточка — слой поверх страницы; слой в fake DOM не нужен, проверяется только шапка */
  const expanded = { ...block, isExpanded: () => true, setExpanded() {} };
  const own = { local: true, shared: true, pill: true, manifestPeriod: { from: '2026-04-01', to: '2026-05-30' }, onChange() {}, onReset() {} };
  renderDynamics(expanded, context(own));
  assert.doesNotMatch(block.element.querySelector('.card__title').attributes.class, /visually-hidden/, 'развёрнутая карточка называет себя');
  assert.equal(block.element.querySelector('.chart-timeline__reset').disabled, false);
  assert.ok(block.element.querySelector('.card__tools').querySelector('.card__period--pill'), 'развёрнутая — выбор периода в своей шапке');
  /* J-?: период карточки выбирается в шапке графика и в обычном виде — не в строке группы */
  const inline = createBlock({ id: 'dynamics', title: 'Динамика VOC', level: 3 });
  renderDynamics(inline, context(own));
  const trigger = inline.element.querySelector('.card__tools').querySelector('.card__period--pill');
  assert.ok(trigger, 'выбор периода — в шапке «Динамики VOC»');
  assert.match(trigger.getAttribute('aria-label'), /^Период блока «Динамика, события и ключевые срезы»/, 'подпись называет всю карточку');
});

test('ревью 13.11: строка ленты — имя разреза отдельно, части после него не рвутся, разрез ОС без «ОС:»', () => {
  const event = { kind: 'anomaly', calendar: true, metric: 'voc', dimension: 'os', key: 'iOS', date: '2026-05-21', ratings: 171,
    value: 4.71, dayVoc: 4.71, delta: -0.2, windowValues: 10, planStatus: 'below', severity: 'critical', streak: 1, direction: 'below' };
  const text = eventText(event, { label: (dimension, key) => key, state: { filters: {} } });
  assert.match(text.detail, /^iOS · 171 оценка$/);
  assert.doesNotMatch(text.sentence, /ОС:/);
  const trigger = eventText({ ...event, dimension: 'trigger', key: 'Экспорт выписки из раздела', ratings: 103 }, { label: (dimension, key) => key, state: { filters: {} } });
  assert.match(trigger.detail, /^Триггер: Экспорт выписки из раздела · 103 оценки$/, 'positive control: у других разрезов подпись остаётся');
});

test('в ленте VOC — в строке даты, «· N оценок» — неразрывная часть деталей', () => {
  const day = (appeal_date, count, mark) => Array.from({ length: count }, () => rating({ appeal_date, mark, operations: ['Экспорт выписки из раздела'] }));
  const source = [...['2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30', '2026-05-01', '2026-05-04'].flatMap((date) => day(date, 41, 5)), ...day('2026-05-05', 20, 2)];
  const period = { from: '2026-05-01', to: '2026-05-05' };
  const state = { channel: 'АБМ', filters: {}, days: [], focus: null };
  const select = createSelector({ rows: source, state, period, dimensions: DIMENSIONS, reference: {} });
  const block = createBlock({ id: 'insights', title: 'Календарь событий' });
  renderInsights(block, { rows: source, state, period, reference: {}, select, slice: select().rows, label: (dimension, key) => key, minimumEventRatings: 0, setState() {} });
  const row = block.element.querySelectorAll('.insight-row').find((node) => node.querySelector('.insight-row__value'));
  assert.ok(row, 'есть строка снижения с VOC');
  const classesOf = (selector) => [...row.querySelector(selector).children].map((node) => node.attributes.class);
  assert.deepEqual(classesOf('.insight-row__headline'), ['insight-row__date', 'insight-row__value', 'insight-row__type']);
  assert.deepEqual(classesOf('.insight-row__detail'), ['insight-row__slice']);
  const parts = row.querySelectorAll('.insight-row__part').map(readableText);
  assert.ok(parts.some((part) => /^· \d+\s(оценк|оценок)/.test(part)), parts.join(' / '));
});

test('ревью 13.11: раскатка пишет ОС без «ОС:»; длинное описание аварии — своим абзацем, а не неразрывной частью строки', () => {
  const rollout = eventText({ kind: 'rollout', date: '2026-05-08', users: 40, channel: 'АБМ', feature: 'Новый экран', os: 'and' }, {});
  assert.equal(rollout.detail, 'Новый экран · 40\u00a0пинов · Android');
  const description = 'Сбой отправки платежей в мобильном приложении у части клиентов малого бизнеса';
  const source = [rating({ appeal_date: '2026-05-05' })];
  const period = { from: '2026-05-01', to: '2026-05-05' };
  const state = { channel: 'АБМ', filters: {}, days: [], focus: null };
  const select = createSelector({ rows: source, state, period, dimensions: DIMENSIONS, reference: {} });
  const block = createBlock({ id: 'insights', title: 'Календарь событий' });
  const incidents = [{ channel: 'АБМ', date: '2026-05-04', effect: 0.1, description }];
  renderInsights(block, { rows: source, state, period, reference: { incidents }, select, slice: select().rows, label: (dimension, key) => key, minimumEventRatings: 0, setState() {} });
  /* ПД-252: поля аварии — своими строками, описание — отдельным абзацем, который переносится */
  assert.equal(block.element.querySelectorAll('.insight-row__part').length, 0, 'у аварии нет неразрывных частей через « · »');
  assert.equal(readableText(block.element.querySelector('.insight-row__note')), description);
});

test('неделя 16–22.11: у графика нет системной подсказки title — описание в desc; наведённая точка крупнее, без ореола', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync('site/js/blocks/dynamics.js', 'utf8');
  assert.doesNotMatch(source, /svgNode\('title'/, 'title всплывал поверх подсказки точки');
  assert.match(source, /svgNode\('desc'/);
  const css = readFileSync('site/css/blocks/dynamics.css', 'utf8');
  const hovered = css.match(/\.chart-point\.is-hovered:not\(\.is-selected\)\s*\{([^}]*)\}/)[1];
  assert.match(css.match(/\.chart-point:focus-visible\s*\{([^}]*)\}/)[1], /stroke:\s*var\(--color-text-strong\)/, 'фокус с клавиатуры — сплошное контрастное кольцо');
  assert.match(hovered, /r:\s*calc\(var\(--chart-dot-active\) \/ 2\)/, 'наведённая — 6×6 по макету');
  assert.doesNotMatch(hovered, /stroke|filter/, 'ореола и свечения нет');
});

test('неделя 16–22.11: полоса событий под графиком — только из готовых событий календаря', async () => {
  const { calendarEventsOf } = await import('../site/js/state/event-analysis.js');
  const withRollout = { ...reference, rollouts: [{ channel: 'АБМ', date: '2026-05-10', users: 10, feature: 'Новый экран' }] };
  const stripHeight = (block) => block.element.querySelector('.chart-stage').style.getPropertyValue('--chart-events-height');
  const analyst = createBlock({ id: 'dynamics', title: 'Динамика VOC', level: 3 });
  const ctx = { ...context(), reference: withRollout, analyst: true };
  renderDynamics(analyst, ctx);
  assert.equal(stripHeight(analyst), '', 'события ещё не посчитаны — график без полосы, сам их не считает');
  calendarEventsOf(ctx);
  renderDynamics(analyst, ctx);
  assert.match(stripHeight(analyst), /^\d+px$/, 'positive control: события готовы — место под полосу есть');
});

test('08.12: на главной («Для продакта») в полосе только крит. снижение, авария и релиз; в «Для аналитика» — все типы', async () => {
  const { calendarEventsOf } = await import('../site/js/state/event-analysis.js');
  const events = { ...reference,
    rollouts: [{ channel: 'АБМ', date: '2026-05-10', users: 10, feature: 'Новый экран' }],
    incidents: [{ channel: 'АБМ', date: '2026-05-07', effect: 0.12, product: 'Платежи', description: 'Сбой отправки' }] };
  const legendOf = (analyst) => {
    const ctx = { ...context(), reference: events, analyst };
    calendarEventsOf(ctx);
    const block = createBlock({ id: 'dynamics', title: 'Динамика VOC', level: 3 });
    renderDynamics(block, ctx);
    return block.element.querySelector('.chart-events-legend')?.querySelectorAll('.legend-item').map(readableText) ?? [];
  };
  assert.deepEqual(legendOf(false), ['Авария'], 'раскатки на главной нет, авария есть');
  assert.deepEqual(legendOf(true), ['Авария', 'Раскатка АБМ'], 'positive control: в «Для аналитика» раскатка остаётся');
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync('site/js/blocks/dynamics.js', 'utf8'),
    /PRODUCT_LANE_KINDS = new Set\(\[ANOMALY_EVENT, INCIDENT_EVENT, RELEASE_EVENT\]\)/, 'три типа главной — снижение, авария, релиз');
});

test('правка к 1.4.20: прошлого периода нет ни на главной, ни в «Для аналитика» — ни пунктира, ни подписи', () => {
  const legend = (analyst) => {
    const block = createBlock({ id: 'dynamics', title: 'Динамика VOC', level: 3 });
    renderDynamics(block, { ...context(), analyst });
    return readableText(block.element.querySelector('.chart-legend'));
  };
  assert.match(legend(false), /VOC/, 'positive control: легенда есть');
  assert.doesNotMatch(legend(true), /Прошлый период/);
  assert.doesNotMatch(legend(false), /Прошлый период/);
});

test('неделя 16–22.11: урон — красная линия с заливкой; точки 3×3, метки 6×6 цвета точки, без свечения (макет пользователя)', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync('site/js/blocks/dynamics.js', 'utf8');
  assert.match(source, /if \(damagePoints\) appendDamageLine\(/, 'в режиме урона — линия, а не столбики');
  assert.match(source, /markPoint\(circle, prefix, POINT_MARK_TONES\[pointTone\(bucket\.voc, plan\)\]\)/, 'тон метки — тон точки по плану');
  const css = readFileSync('site/css/blocks/dynamics.css', 'utf8');
  assert.match(css, /\.chart-line--damage\s*\{\s*stroke:\s*var\(--color-negative\)/);
  assert.match(css, /\.chart-point\.is-mark\.is-selected\s*\{[^}]*r:\s*calc\(var\(--chart-dot-active\) \/ 2\)/, 'выбранная — 6×6');
  assert.doesNotMatch(css.match(/\.chart-point\.is-mark\s*\{([^}]*)\}/)[1], /r:/, 'последняя — 3×3, как остальные');
  assert.doesNotMatch(css, /drop-shadow|chart-line--glow|chart-mark__core/, 'свечения и градиента меток нет');
  assert.doesNotMatch(source, /chart-line--glow|appendMarkGradients/, 'положительный контроль: в разметке тоже нет');
  assert.match(source, /const POINT_RADIUS = 1\.5;/, 'радиус точки — половина --chart-dot');
  assert.match(readFileSync('site/css/tokens.css', 'utf8'), /--chart-dot:\s*3px;/, 'общий токен точки графиков');
});

test('правка к 1.4.20: подписи значений — как в 1.4.19, у каждой точки, которой хватило места; сокращения нет', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync('site/js/blocks/dynamics.js', 'utf8');
  assert.doesNotMatch(source, /keyLabelIndices/, 'сокращение подписей до опорных точек отменено');
  assert.match(source, /placePointLabels\(labels, current, currentPoints, plan, plot\);/);
  assert.match(source, /const order = labelOrder\(values\);/, 'порядок — экстремумы, затем пики и впадины');
});

test('неделя 16–22.11: под полосой событий — легенда типов, наведение на тип объясняет его', async () => {
  const { calendarEventsOf } = await import('../site/js/state/event-analysis.js');
  const withRollout = { ...reference, rollouts: [{ channel: 'АБМ', date: '2026-05-10', users: 10, feature: 'Новый экран' }] };
  const analyst = createBlock({ id: 'dynamics', title: 'Динамика VOC', level: 3 });
  const ctx = { ...context(), reference: withRollout, analyst: true };
  calendarEventsOf(ctx);
  renderDynamics(analyst, ctx);
  const items = analyst.element.querySelector('.chart-events-legend').querySelectorAll('.legend-item');
  assert.ok(items.some((item) => readableText(item) === 'Раскатка АБМ'), items.map(readableText).join(' / '));
  assert.ok(items.every((item) => item.title.length > 20), 'у каждого типа — фраза «что это и зачем»');
});

test('неделя 16–22.11: карточки крупных событий временно скрыты флагом; отбор остаётся', async () => {
  const { SHOW_EVENT_CARDS } = await import('../site/js/blocks/dynamics.js');
  assert.equal(SHOW_EVENT_CARDS, false);
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync('site/js/blocks/dynamics.js', 'utf8'), /cards: SHOW_EVENT_CARDS \? majorEvents\(/, 'вернуть — одним флагом');
});

test('неделя 16–22.11: «Нет оценок за выбранный период графика» — только когда оценок нет, а не когда нет полосы событий', () => {
  const block = createBlock({ id: 'dynamics', title: 'Динамика VOC', level: 3 });
  renderDynamics(block, context());
  assert.doesNotMatch(readableText(block.element), /Нет\sоценок\sза\sвыбранный\sпериод\sграфика/, 'есть оценки, полосы нет — пояснения нет');
  const empty = createBlock({ id: 'dynamics', title: 'Динамика VOC', level: 3 });
  renderDynamics(empty, { ...context(), slice: [] });
  assert.match(readableText(empty.element), /Нет\sоценок\sза\sвыбранный\sпериод\sграфика/, 'positive control: оценок нет — пояснение есть');
});
