/** Страница «Фичи АБМ»: ступени охвата, группы по версиям, шкала и отрисовка — docs/blocks-feature-rollouts.md. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';

installFakeDocument();
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
const { compareVersions, featureTimeline, groupByVersion, matchFeatures, position, rangeDomain, rolloutLoad, rowNames, shortenName, timeDomain, withinRange, NAME_CHARS } = await import('../site/js/core/feature-rollouts.js');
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

test('FR-9 блок: все версии раскрыты, полоска без подписей, вехи — точками по ступени с днём над точкой; свёрнутая версия — одной строкой', () => {
  const root = render([
    feature({ name: 'Новая', version: '12.4', rollout_10k: '2026-04-01', rollout_100k: '2026-05-01', rollout_all: '2026-05-20' }),
    feature({ name: 'Идёт', version: '12.4', rollout_10k: '2026-04-03', rollout_100k: '2026-05-02' }),
    feature({ name: 'Старая', version: '12.3', rollout_all: '2026-03-01' }),
  ]);
  assert.deepEqual(texts(root, '.feature-gantt__version'), ['Версия 12.4', 'Версия 12.3']);
  assert.deepEqual(root.querySelectorAll('.feature-gantt__toggle').map((node) => node.getAttribute('aria-expanded')), ['true', 'true']);
  assert.deepEqual(texts(root, '.feature-gantt__name'), ['Новая', 'Идёт', 'Старая']);
  const bars = root.querySelectorAll('.feature-gantt__bar');
  assert.equal(bars.length, 2, 'сразу на всех — без полоски, только веха');
  assert.deepEqual(bars.map((bar) => bar.querySelectorAll('.feature-gantt__fill').length), [2, 2], 'ступени — градиентами внутри полоски');
  assert.deepEqual(bars.map((bar) => bar.textContent), ['', ''], 'подписи не внутри полоски: её длину задают только даты');
  const lanes = root.querySelectorAll('.feature-gantt__lane');
  const stageOf = (node) => node.attributes.class.match(/milestone--(\w+)/)[1];
  assert.deepEqual(lanes.map((lane) => lane.querySelectorAll('.feature-gantt__milestone').map(stageOf)), [['10k', '100k', 'all'], ['10k', '100k'], ['all']]);
  const lookOf = (point) => point.getAttribute('class').match(/\b(?:ring|halo|tone--\w+)/g).join(' ');
  assert.deepEqual(lanes[0].querySelectorAll('.glass-bar-point').map(lookOf), ['ring tone--quiet', 'tone--quiet', 'halo tone--positive'], 'форма точки — ступень');
  assert.deepEqual(lanes.map((lane) => texts(lane, '.feature-gantt__date')), [['01.04', '01.05', '20.05'], ['03.04', '02.05'], ['01.03']]);
  assert.deepEqual(texts(root, '.feature-gantt__date--all'), ['20.05', '01.03'], '«на всех» — зелёным днём');
  assert.deepEqual(lanes.map((lane) => lane.getAttribute('aria-label')), ['Новая', 'Идёт', 'Старая'], 'имя дорожки — без видимых дат, скрытых от screen reader');
  assert.equal(root.querySelectorAll('.feature-gantt__lane--done').length, 2);
  assert.equal(root.querySelectorAll('.glass-bar__fill--open').length, 1, 'идёт только одна ступень — последняя у «Идёт»');
  assert.deepEqual(texts(root, '.legend-item'), ['10 тыс. клиентов', '100 тыс.', 'на всех', 'план на всех'], 'форма вехи названа в легенде');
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
  assert.deepEqual(texts(plain, '.feature-gantt__date--plan'), ['план 01.07']);
  assert.deepEqual(texts(plain, '.feature-gantt__planned'), [''], 'подпись плана — над пунктиром, не внутри: длину задаёт только дата');
  assert.ok(!plain.textContent.includes('сдвиг плана'), 'без сдвига ключа нет');
  const root = expandAll(render([feature({ name: 'Сдвиг', rollout_10k: '2026-05-01', planned_all: '2026-09-01', planned_was: ['2026-07-01'] })]));
  assert.equal(root.querySelectorAll('.feature-gantt__planned').length, 2);
  assert.equal(root.querySelectorAll('.feature-gantt__planned--moved').length, 1);
  assert.deepEqual(texts(root, '.feature-gantt__date--moved'), ['перенесли с 01.07 на 01.09']);
  const missed = expandAll(render([feature({ name: 'Просрочен', rollout_10k: '2026-05-01', planned_all: '2026-09-01', planned_was: ['2026-06-01'] })]));
  assert.equal(missed.querySelectorAll('.feature-gantt__planned--moved').length, 1, 'прежний план позади — весь пунктир сдвиг');
  assert.deepEqual(texts(missed, '.feature-gantt__date--moved'), ['перенесли с 01.06 на 01.09']);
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

test('FR-19 подписи по месту: название перед полоской, после конца или над ней; близкие даты раздвигаются', () => {
  let observed = null;
  let disconnected = 0;
  const previous = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { constructor(callback) { this.callback = callback; } observe() { observed = this.callback; } disconnect() { disconnected += 1; } };
  try {
    const root = expandAll(render([
      feature({ name: 'Влезает', version: '12.4', rollout_10k: '2026-04-01' }),
      feature({ name: 'После', version: '12.4', rollout_10k: '2026-04-02', rollout_all: '2026-04-04' }),
      feature({ name: 'Над', version: '12.4', rollout_10k: '2026-04-03', rollout_100k: '2026-04-05' }),
    ]));
    globalThis.document.body.append(root);
    const chart = root.querySelector('.feature-gantt__chart');
    chart.clientHeight = 400;
    /* Перекладка — только при новой ширине диаграммы (observeStage) */
    const relayout = () => { chart.clientWidth = (chart.clientWidth ?? 0) + 1; observed(); };
    const lanes = root.querySelectorAll('.feature-gantt__lane');
    const name = (lane) => lane.querySelector('.feature-gantt__name');
    const width = 1000;
    for (const lane of lanes) {
      lane.clientWidth = width;
      const start = Number(name(lane).style.getPropertyValue('--gantt-from')) * width;
      Object.assign(name(lane), { offsetWidth: 100, offsetLeft: start - 112 });
    }
    name(lanes[0]).offsetLeft = 20;
    name(lanes[1]).offsetLeft = -30;
    name(lanes[2]).style.setProperty('--gantt-from', '0.05');
    name(lanes[2]).offsetLeft = 50 - 112;
    lanes[2].style.setProperty('--gantt-after', '0.95');
    const dates = lanes[2].querySelectorAll('.feature-gantt__date');
    Object.assign(dates[0], { offsetLeft: 200, offsetWidth: 30 });
    Object.assign(dates[1], { offsetLeft: 210, offsetWidth: 30 });
    relayout();
    assert.deepEqual(lanes.map((lane) => name(lane).attributes.class), [
      'feature-gantt__name', 'feature-gantt__name feature-gantt__name--after', 'feature-gantt__name feature-gantt__name--above',
    ]);
    assert.equal(dates[1].style.getPropertyValue('--date-shift'), '26px', 'вторая дата встала через просвет после первой: 185 + 30 + 6 − 195');
    assert.equal(dates[0].style.getPropertyValue('--date-shift'), '0px');
    assert.equal(name(lanes[2]).style.getPropertyValue('--name-left'), '263px', 'над полоской — после последней даты: 221 + 30 + просвет 12');
    name(lanes[1]).offsetLeft = 50;
    relayout();
    assert.equal(name(lanes[1]).attributes.class, 'feature-gantt__name', 'место слева появилось — название вернулось перед полоской');
    root.remove();
    name(lanes[1]).offsetLeft = -30;
    relayout();
    assert.equal(name(lanes[1]).attributes.class, 'feature-gantt__name', 'снятая со страницы диаграмма не перекладывается');
    assert.equal(disconnected, 1, 'и отключает наблюдатель');
  } finally {
    globalThis.ResizeObserver = previous;
  }
});

test('FR-20 длинное название обрезается по границе слова и не длиннее лимита; короткое — как есть', () => {
  const exact = 'а'.repeat(NAME_CHARS);
  assert.equal(shortenName(exact), exact, 'ровно лимит — без многоточия');
  assert.equal(shortenName('Общая страница процентов на остатки'), 'Общая страница процентов на остатки');
  assert.equal(shortenName('Общая страница процентов на остатки по всем счетам'), 'Общая страница процентов на остатки…');
  assert.equal(shortenName('Раз два три', 8), 'Раз два…', 'слово, которое кончается на лимите, остаётся целым');
  assert.equal(shortenName('Раз два, три', 10), 'Раз два…', 'знак перед многоточием снимается');
  assert.equal(shortenName('Вход в 1С и выгрузка', 12), 'Вход в 1С…', 'код из двух знаков — не предлог');
  const solid = shortenName('б'.repeat(NAME_CHARS + 5));
  assert.equal(solid, `${'б'.repeat(NAME_CHARS - 1)}…`, 'без пробелов — по символам');
});

test('FR-21 блок: подпись — русское описание, английское имя — в подсказке; без русского — имя из выгрузки', () => {
  const long = 'Общая страница процентов на остатки по всем счетам компании';
  const root = expandAll(render([
    feature({ name: 'offers-hub (iOS)', title: 'offers-hub', os: 'iOS', description: long, rollout_all: '2026-04-01' }),
    feature({ name: 'no-description', rollout_10k: '2026-04-02' }),
    feature({ name: 'english-only', description: 'English text', rollout_10k: '2026-04-03' }),
    feature({ name: 'Тёмная тема', description: 'Оформление ночью', rollout_10k: '2026-04-04' }),
  ]));
  assert.deepEqual(texts(root, '.feature-gantt__name'), ['Общая страница процентов на остатки…', 'no-description', 'english-only', 'Тёмная тема']);
  const lanes = root.querySelectorAll('.feature-gantt__lane');
  assert.equal(lanes[0].getAttribute('aria-label'), `${long} · iOS`, 'полное название — без мыши');
  assert.equal(lanes[0].tabIndex, 0);
  const lines = (lane) => lane.getAttribute('aria-description').split('\n');
  assert.deepEqual(lines(lanes[0]), [`${long} · iOS`, 'offers-hub', 'Все клиенты — 01.04.26']);
  assert.deepEqual(lines(lanes[1]), ['no-description', '10 тыс. клиентов — 02.04.26']);
  assert.deepEqual(lines(lanes[2]), ['english-only', '10 тыс. клиентов — 03.04.26', 'English text']);
  assert.deepEqual(lines(lanes[3]), ['Тёмная тема', '10 тыс. клиентов — 04.04.26', 'Оформление ночью']);
});

test('FR-22 одинаковые после обрезки подписи одной версии заменяет имя из выгрузки; порядок и ключ фич — по имени', () => {
  const text = 'Общая страница процентов на остатки по всем счетам';
  const groups = groupByVersion([
    feature({ name: 'b-hub', description: `${text}: вторая`, rollout_10k: '2026-04-01' }),
    feature({ name: 'a-hub', description: `${text}: первая`, rollout_10k: '2026-04-01' }),
    feature({ name: 'c-hub', description: 'Другая', rollout_10k: '2026-04-01' }),
    feature({ name: 'd-hub', description: text, version: '12.2', rollout_10k: '2026-04-01' }),
  ], TODAY);
  assert.deepEqual(groups[0].items.map(({ title }) => title), ['a-hub', 'b-hub', 'c-hub']);
  assert.deepEqual(groups.map(({ items }) => rowNames(items)), [['a-hub', 'b-hub', 'Другая'], ['Общая страница процентов на остатки…']]);
});
