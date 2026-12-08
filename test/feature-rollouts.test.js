/** Страница «Фичи АБМ»: ступени охвата, группы по версиям, шкала и отрисовка — docs/blocks-feature-rollouts.md. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';

installFakeDocument();
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
const { compareVersions, featureTimeline, groupByVersion, matchFeatures, position, rangeDomain, rolloutLoad, timeDomain, withinRange } = await import('../site/js/core/feature-rollouts.js');
const { createBlock, EMPTY } = await import('../site/js/shell/block.js');
const { renderFeatureRollouts } = await import('../site/js/blocks/feature-rollouts.js');

const TODAY = '2026-06-15';
const feature = (overrides) => ({
  name: 'Фича', title: null, os: null, version: '12.3', status: null, platform: null, team: null, area: null, description: null,
  rollout_10k: null, rollout_100k: null, rollout_all: null, planned_all: null, not_planned_all: false, ...overrides,
});
const stagesOf = (timeline) => timeline.segments.map(({ stage, from, to, open }) => [stage.id, from, to, open]);

test('FR-1 все три вехи: ступени 10 тыс. → 100 тыс. закрыты, «на всех» — отметкой', () => {
  const timeline = featureTimeline(feature({ rollout_10k: '2026-03-01', rollout_100k: '2026-03-10', rollout_all: '2026-04-01' }), TODAY);
  assert.deepEqual(stagesOf(timeline), [['10k', '2026-03-01', '2026-03-10', false], ['100k', '2026-03-10', '2026-04-01', false]]);
  assert.equal(timeline.done, '2026-04-01');
  assert.equal(timeline.end, '2026-04-01');
  assert.equal(timeline.reached.id, 'all');
});

test('FR-2 раскатка идёт: последняя ступень тянется до сегодня, план «на всех» — пунктиром после неё', () => {
  const timeline = featureTimeline(feature({ rollout_10k: '2026-05-01', planned_all: '2026-07-01' }), TODAY);
  assert.deepEqual(stagesOf(timeline), [['10k', '2026-05-01', TODAY, true]]);
  assert.deepEqual(timeline.planned, { from: TODAY, to: '2026-07-01', parts: [{ from: TODAY, to: '2026-07-01', moved: false }] });
  assert.equal(timeline.done, null);
});

test('FR-3 пропуски вех: только 100 тыс. — ступень с неё; только «на всех» — одна отметка без полоски', () => {
  assert.deepEqual(stagesOf(featureTimeline(feature({ rollout_100k: '2026-05-01' }), TODAY)), [['100k', '2026-05-01', TODAY, true]]);
  const atOnce = featureTimeline(feature({ rollout_all: '2026-05-01' }), TODAY);
  assert.deepEqual(atOnce.segments, []);
  assert.equal(atOnce.done, '2026-05-01');
  assert.equal(featureTimeline(feature({}), TODAY), null, 'без вех полоски нет');
});

test('FR-4 план не рисуется, если на всех не планируется, уже прошёл или фича уже на всех', () => {
  assert.equal(featureTimeline(feature({ rollout_10k: '2026-05-01', planned_all: '2026-07-01', not_planned_all: true }), TODAY).planned, null);
  const overdue = featureTimeline(feature({ rollout_10k: '2026-05-01', planned_all: '2026-06-01' }), TODAY);
  assert.equal(overdue.planned, null);
  assert.equal(overdue.plannedDate, '2026-06-01', 'дата плана остаётся для подсказки');
  assert.equal(featureTimeline(feature({ rollout_all: '2026-05-01', planned_all: '2026-07-01' }), TODAY).planned, null);
});

test('FR-5 версии по числам, новые сверху: 12.10 новее 12.9, 12.3.1 новее 12.3, без версии — последней', () => {
  const versions = ['12.9', null, '12.3', '12.10', '12.3.1'];
  assert.deepEqual([...versions].sort(compareVersions), ['12.10', '12.9', '12.3.1', '12.3', null]);
});

test('FR-6 группы: версия → фича (iOS и Android вместе по title) → дорожки; только с вехами, по первой вехе', () => {
  const groups = groupByVersion([
    feature({ name: 'Б (Android)', title: 'Б', os: 'Android', version: '12.3', rollout_10k: '2026-04-05' }),
    feature({ name: 'Б (iOS)', title: 'Б', os: 'iOS', version: '12.3', rollout_10k: '2026-04-01' }),
    feature({ name: 'А', version: '12.3', rollout_10k: '2026-03-01', rollout_all: '2026-05-01' }),
    feature({ name: 'В', version: null, rollout_100k: '2026-02-01' }),
    feature({ name: 'Без вех', version: '12.4' }),
  ], TODAY);
  assert.deepEqual(groups.map(({ version, items }) => [version, items.map(({ title, lanes }) => [title, lanes.map(({ feature: lane }) => lane.os)])]),
    [['12.3', [['А', [null]], ['Б', ['iOS', 'Android']]]], [null, [['В', [null]]]]]);
  assert.deepEqual([groups[0].start, groups[0].end, groups[0].done], ['2026-03-01', TODAY, 1]);
  assert.equal(groups[0].items[1].done, false, 'фича на всех — только если на всех обе платформы');
});

test('FR-7 шкала — целыми месяцами до последней даты плана; позиция — доля шкалы', () => {
  const groups = groupByVersion([feature({ rollout_10k: '2026-03-20', planned_all: '2026-08-10' })], TODAY);
  const domain = timeDomain(groups, TODAY);
  assert.deepEqual([domain.from, domain.to], ['2026-03-01', '2026-09-01']);
  assert.deepEqual(domain.months, ['2026-03-01', '2026-04-01', '2026-05-01', '2026-06-01', '2026-07-01', '2026-08-01']);
  assert.equal(position(domain, domain.from), 0);
  assert.equal(position(domain, domain.to), 1);
  assert.ok(Math.abs(position(domain, '2026-06-01') - 92 / 184) < 1e-9);
  const december = timeDomain(groupByVersion([feature({ rollout_10k: '2026-12-05' })], '2026-12-05'), '2026-12-05');
  assert.deepEqual([december.from, december.to], ['2026-12-01', '2027-01-01'], 'декабрь переходит в январь следующего года');
});

test('FR-8 поиск — по названию, описанию и команде без учёта регистра', () => {
  const items = [feature({ name: 'Счета на главной' }), feature({ name: 'Платежи', team: 'Команда Лента' }), feature({ name: 'Профиль', description: 'Новый ЭКРАН' })];
  assert.deepEqual(matchFeatures(items, 'лента').map(({ name }) => name), ['Платежи']);
  assert.deepEqual(matchFeatures(items, 'экран').map(({ name }) => name), ['Профиль']);
  assert.equal(matchFeatures(items, '  ').length, 3);
});

const spec = { id: 'feature-rollouts', title: 'Раскатки фич по версиям' };
const render = (features) => {
  const block = createBlock(spec);
  renderFeatureRollouts(block, { reference: { features } }, { today: TODAY });
  return block.element;
};
const texts = (root, selector) => root.querySelectorAll(selector).map((node) => node.textContent);
/* Раскрытие версий помнится между отрисовками (до закрытия страницы) — тест, которому нужны все, раскрывает их сам */
const expandAll = (root) => {
  for (const toggle of root.querySelectorAll('.feature-gantt__toggle')) if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
  return root;
};

test('FR-9 блок: все версии раскрыты, полоска с названием и лейблами ступеней с датами внутри, «на всех» — зелёным лейблом; свёрнутая версия — одной строкой', () => {
  const root = render([
    feature({ name: 'Новая', version: '12.4', rollout_10k: '2026-04-01', rollout_100k: '2026-05-01', rollout_all: '2026-05-20' }),
    feature({ name: 'Идёт', version: '12.4', rollout_10k: '2026-04-03', rollout_100k: '2026-05-02' }),
    feature({ name: 'Старая', version: '12.3', rollout_all: '2026-03-01' }),
  ]);
  assert.deepEqual(texts(root, '.feature-gantt__version'), ['Версия 12.4', 'Версия 12.3']);
  assert.deepEqual(root.querySelectorAll('.feature-gantt__toggle').map((node) => node.getAttribute('aria-expanded')), ['true', 'true']);
  assert.deepEqual(texts(root, '.feature-gantt__name'), ['Новая', 'Идёт', 'Старая']);
  const bars = root.querySelectorAll('.feature-gantt__bar');
  assert.equal(bars.length, 3, 'одна полоска на дорожку');
  assert.deepEqual(bars.map((bar) => bar.querySelectorAll('.feature-gantt__fill').length), [2, 2, 0], 'ступени — градиентами внутри полоски');
  assert.deepEqual(bars.map((bar) => bar.querySelectorAll('.feature-gantt__name, .feature-gantt__reach, .feature-gantt__all').map((node) => node.textContent)),
    [['Новая', '10 тыс. · 01.04', '100 тыс. · 01.05', 'на всех · 20.05'], ['Идёт', '10 тыс. · 03.04', '100 тыс. · 02.05'], ['Старая', 'сразу на всех · 01.03']]);
  assert.equal(root.querySelectorAll('.feature-gantt__lane--done').length, 2);
  assert.equal(root.querySelectorAll('.feature-gantt__fill--open').length, 1, 'идёт только одна ступень — последняя у «Идёт»');
  assert.equal(root.querySelectorAll('.feature-gantt__bar--point').length, 1, 'сразу на всех — полоска без ступеней');
  assert.equal(root.querySelector('.feature-gantt__summary').textContent, '3 фичи в 2 версиях');
  assert.equal(root.querySelectorAll('[role="tab"]').length, 0, 'одна платформа — без переключателя');
  root.querySelectorAll('.feature-gantt__toggle')[1].click();
  assert.deepEqual(texts(root, '.feature-gantt__name'), ['Новая', 'Идёт'], 'сворачивание второй версии оставляет первую');
  assert.equal(root.querySelectorAll('.feature-gantt__group')[1].querySelector('.feature-gantt__lane'), null, 'у свёрнутой версии полоски нет');
});

test('FR-13 платформа: версии iOS и Android нумеруются отдельно — диаграмма по одной платформе, сначала iOS', () => {
  const root = render([
    feature({ name: 'Ф (iOS)', title: 'Ф', os: 'iOS', version: '5.2', rollout_10k: '2026-04-01' }),
    feature({ name: 'Ф (Android)', title: 'Ф', os: 'Android', version: '12.4', rollout_10k: '2026-04-03' }),
    feature({ name: 'Общая', version: '12.4', rollout_10k: '2026-04-05' }),
  ]);
  const tabs = root.querySelectorAll('[role="tab"]');
  assert.deepEqual(tabs.map((tab) => tab.textContent), ['iOS', 'Android']);
  assert.deepEqual(texts(root, '.feature-gantt__version'), ['Версия 12.4', 'Версия 5.2'], 'строка без платформы — в обеих');
  tabs[1].click();
  assert.deepEqual(texts(root, '.feature-gantt__version'), ['Версия 12.4']);
  assert.deepEqual(texts(root, '.feature-gantt__name'), ['Ф', 'Общая']);
  root.querySelectorAll('[role="tab"]')[0].click();
});

test('FR-10 нет раскаток — пустое состояние с подсказкой, какой файл загрузить', () => {
  const root = render([feature({ name: 'Без вех' })]);
  assert.match(root.textContent, /rollouts_data\.csv/);
  assert.equal(root.querySelector('.feature-gantt'), null);
  assert.ok(EMPTY);
});

test('FR-11 вехи не по порядку: полоска идёт по датам, начало шкалы — самая ранняя веха', () => {
  const timeline = featureTimeline(feature({ rollout_10k: '2026-03-10', rollout_100k: '2026-02-20' }), TODAY);
  assert.deepEqual(stagesOf(timeline), [['100k', '2026-02-20', '2026-03-10', false], ['10k', '2026-03-10', TODAY, true]]);
  assert.equal(timeline.start, '2026-02-20');
  assert.equal(timeDomain(groupByVersion([feature({ rollout_10k: '2026-03-10', rollout_100k: '2026-02-20' })], TODAY), TODAY).from, '2026-02-01');
});

test('FR-12 поиск: поле не пересоздаётся, над диаграммой — найденное, свёрнутая при поиске версия не сбрасывает запрос', () => {
  const root = render([
    feature({ name: 'Платежи А', version: '12.4', rollout_10k: '2026-04-01' }),
    feature({ name: 'Платежи Б', version: '12.3', rollout_10k: '2026-03-01' }),
    feature({ name: 'Профиль', version: '12.2', rollout_10k: '2026-03-01' }),
  ]);
  const input = root.querySelector('.search-field__input');
  input.value = 'платежи';
  input.dispatch('input');
  assert.equal(root.querySelector('.search-field__input'), input, 'тот же узел поля: курсор и фокус на месте');
  assert.equal(root.querySelector('.feature-gantt__summary').textContent, '2 фичи в 2 версиях');
  assert.deepEqual(texts(root, '.feature-gantt__name'), ['Платежи А', 'Платежи Б']);
  root.querySelectorAll('.feature-gantt__toggle')[0].click();
  assert.deepEqual(texts(root, '.feature-gantt__name'), ['Платежи Б']);
  assert.equal(input.value, 'платежи', 'запрос остался');
  input.value = 'нет такой';
  input.dispatch('input');
  assert.match(root.textContent, /Ничего\sне\sнашлось/);
  input.value = '';
  input.dispatch('input');
});

test('FR-14 план сдвигали: пунктир до прежней даты, следом — сдвиг; прежний план позади — весь пунктир сдвиг', () => {
  const moved = featureTimeline(feature({ rollout_10k: '2026-05-01', planned_all: '2026-09-01', planned_was: ['2026-07-01', '2026-08-01'] }), TODAY);
  assert.deepEqual(moved.planned.parts, [{ from: TODAY, to: '2026-07-01', moved: false }, { from: '2026-07-01', to: '2026-09-01', moved: true }],
    'делит первая прежняя дата — исходное обещание');
  const missed = featureTimeline(feature({ rollout_10k: '2026-05-01', planned_all: '2026-09-01', planned_was: ['2026-06-01'] }), TODAY);
  assert.deepEqual(missed.planned.parts, [{ from: TODAY, to: '2026-09-01', moved: true }]);
  const dueToday = featureTimeline(feature({ rollout_10k: '2026-05-01', planned_all: '2026-09-01', planned_was: [TODAY] }), TODAY);
  assert.deepEqual(dueToday.planned.parts, [{ from: TODAY, to: '2026-09-01', moved: true }], 'прежний срок — сегодня: уже сдвиг');
  const earlier = featureTimeline(feature({ rollout_10k: '2026-05-01', planned_all: '2026-07-01', planned_was: ['2026-09-01'] }), TODAY);
  assert.deepEqual(earlier.planned.parts, [{ from: TODAY, to: '2026-07-01', moved: false }], 'перенос раньше — обычный план');
  const unchanged = featureTimeline(feature({ rollout_10k: '2026-05-01', planned_all: '2026-07-01' }), TODAY);
  assert.deepEqual(unchanged.plannedWas, [], 'без истории — без сдвига');
});

test('FR-15 блок: сдвинутый план — две части пунктира, подпись «перенесли с … на …», ключ «сдвиг плана» и прежняя дата в подсказке', () => {
  const plain = expandAll(render([feature({ name: 'Ровно', rollout_10k: '2026-05-01', planned_all: '2026-07-01' })]));
  assert.deepEqual(texts(plain, '.feature-gantt__planned'), ['план 01.07']);
  assert.ok(!plain.textContent.includes('сдвиг плана'), 'без сдвига ключа нет');
  const root = expandAll(render([feature({ name: 'Сдвиг', rollout_10k: '2026-05-01', planned_all: '2026-09-01', planned_was: ['2026-07-01'] })]));
  assert.deepEqual(texts(root, '.feature-gantt__planned'), ['', 'перенесли с 01.07 на 01.09']);
  assert.equal(root.querySelectorAll('.feature-gantt__planned--moved').length, 1);
  const missed = expandAll(render([feature({ name: 'Просрочен', rollout_10k: '2026-05-01', planned_all: '2026-09-01', planned_was: ['2026-06-01'] })]));
  assert.deepEqual(texts(missed, '.feature-gantt__planned'), ['перенесли с 01.06 на 01.09'], 'прежний план позади — весь пунктир сдвиг');
  assert.ok(root.textContent.includes('сдвиг плана'));
  assert.match(root.querySelector('.feature-gantt__lane').getAttribute('aria-description'), /План переносили, прежде — /);
  const hidden = render([
    feature({ name: 'Новая', version: '13.1', rollout_10k: '2026-05-01' }),
    feature({ name: 'Сдвиг', version: '13.0', rollout_10k: '2026-05-01', planned_all: '2026-09-01', planned_was: ['2026-07-01'] }),
  ]);
  /* Раскрытие помнится между отрисовками: ставим явно — 13.1 раскрыта, 13.0 свёрнута */
  for (const [index, expanded] of [[0, 'true'], [1, 'false']]) {
    const toggle = hidden.querySelectorAll('.feature-gantt__toggle')[index];
    if (toggle.getAttribute('aria-expanded') !== expanded) toggle.click();
  }
  assert.deepEqual(texts(hidden, '.feature-gantt__name'), ['Новая'], 'positive control: версия со сдвигом свёрнута');
  assert.ok(!hidden.textContent.includes('сдвиг плана'), 'сдвиг в свёрнутой версии не виден — ключа нет');
});

test('FR-16 период: фичи, чья полоска или план пересекают период; шкала — с месяца начала периода', () => {
  const groups = groupByVersion([
    feature({ name: 'Весна', rollout_10k: '2026-03-01', rollout_all: '2026-03-20' }),
    feature({ name: 'Лето', rollout_10k: '2026-06-01' }),
    feature({ name: 'План', version: '12.2', rollout_10k: '2026-02-01', rollout_100k: '2026-02-10', planned_all: '2026-07-01' }),
  ], TODAY);
  const titles = (list) => list.flatMap((group) => group.items.map((item) => item.title));
  assert.deepEqual(titles(withinRange(groups, { from: '2026-05-01', to: '2026-05-31' })), ['План'], 'только план тянется через май');
  assert.deepEqual(titles(withinRange(groups, { from: '2026-03-10', to: '2026-03-10' })), ['Весна', 'План']);
  assert.deepEqual(titles(withinRange(groups, { from: '2025-01-01', to: '2025-12-31' })), [], 'до первой вехи — пусто');
  assert.deepEqual(withinRange(groups, { from: '2026-06-01', to: '2026-06-30' }).map((group) => group.version), ['12.3', '12.2']);
  assert.deepEqual(rangeDomain({ from: '2026-03-15', to: '2026-05-10' }), { from: '2026-03-15', to: '2026-05-11', months: ['2026-03-01', '2026-04-01', '2026-05-01'] });
});

test('FR-17 полоса таймлайна: сколько фич в работе по неделям шкалы', () => {
  const groups = groupByVersion([
    feature({ name: 'А', rollout_10k: '2026-06-01', rollout_all: '2026-06-03' }),
    feature({ name: 'Б', rollout_10k: '2026-06-09', rollout_all: '2026-06-10' }),
  ], TODAY);
  assert.deepEqual(rolloutLoad(groups, { from: '2026-06-01', to: '2026-06-22' }), [1, 1, 0]);
});

test('FR-18 блок: над диаграммой — таймлайн «Вся история», без своего периода кнопка возврата скрыта', () => {
  const root = render([feature({ name: 'А', rollout_10k: '2026-04-01' })]);
  const timeline = root.querySelector('.chart-timeline');
  assert.ok(timeline, 'таймлайн есть');
  assert.equal(timeline.querySelector('.chart-timeline__caption').textContent, 'Вся история');
  assert.ok(timeline.querySelector('.chart-timeline__reset').hasAttribute('data-idle'));
});
