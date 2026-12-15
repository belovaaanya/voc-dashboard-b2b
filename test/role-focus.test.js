/** «Роли 2»: какие оценки у роли, что снимается из состояния и что видят блоки (docs/blocks-role-focus.md). */
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
/* «Роли 2» отложена (`OFF` в core/features.js): тест включает её, чтобы код страницы оставался рабочим */
const { DEV, PAGE_STATUS } = await import('../site/js/core/features.js');
PAGE_STATUS.roles2 = DEV;
const { NO_ROLE, focusedRole, rowsOfRole } = await import('../site/js/core/role-focus.js');
const { resolveState } = await import('../site/js/state/resolve-state.js');
const { readState, toSearch } = await import('../site/js/state/url-state.js');
const { setDeveloperAllowed } = await import('../site/js/state/developer-mode.js');
const { calendarEventsOf, isNarrowed } = await import('../site/js/state/event-analysis.js');
const { createSelector } = await import('../site/js/state/selection.js');
const { sameInputs, watchInputs } = await import('../site/js/shell/inputs.js');
const { currentSeries } = await import('../site/js/blocks/dynamics.js');
const { RELEASE_EVENT } = await import('../site/js/core/calendar.js');

const row = (id, role, segment = 'ММБ', channel = 'НИБ', extra = {}) =>
  ({ voc_ccode: id, role, segment, channel, mark: 5, appeal_date: '2026-05-10', operations: [], ...extra });
const ROWS = [
  row('e', 'Предприниматель'), row('a', 'Бухгалтер'), row('f', 'Фин.эксперт', 'СБ'), row('n', null, 'КИБ'),
  row('small', null, 'ММБ'), row('abm', 'Предприниматель', 'ММБ', 'АБМ'),
  row('cash', 'Предприниматель', 'ММБ', 'НИБ', { operations: ['Подтверждение категорий кэшбека'] }),
];
const manifestPeriod = { from: '2026-05-01', to: '2026-05-31' };
const resolve = (requested, rows = ROWS) => resolveState({ filters: {}, ...requested },
  { rows, reference: {}, channels: ['АБМ', 'НИБ'], fallbackPeriod: { preset: 'month', ...manifestPeriod, complete: true }, manifestPeriod });
const ids = (rows) => rows.map(({ voc_ccode: id }) => id);

test('оценки роли — по договорённости канала, а не по колонке роли', () => {
  assert.deepEqual(ids(rowsOfRole(ROWS, 'НИБ', 'Предприниматель')), ['e', 'cash']);
  assert.deepEqual(ids(rowsOfRole(ROWS, 'НИБ', 'Фин.эксперт')), ['f', 'n']);
  assert.equal(rowsOfRole(ROWS, 'НИБ', 'Бухгалтер'), rowsOfRole(ROWS, 'НИБ', 'Бухгалтер'), 'та же роль — тот же массив');
});

test('по умолчанию Предприниматель; роль без данных в канале и неизвестная — тоже он', () => {
  assert.equal(focusedRole(undefined, 'НИБ'), 'Предприниматель');
  assert.equal(focusedRole('Альфа-Босс', 'НИБ'), 'Альфа-Босс');
  assert.equal(focusedRole('Альфа-Босс', 'АБМ'), 'Предприниматель');
  assert.equal(focusedRole('Кто-то', 'НИБ'), 'Предприниматель');
});

test('страница сужает срез ролью и снимает невидимые фильтры; кэшбек — по переключателю шапки', () => {
  setDeveloperAllowed(true);
  const { state, eligible, allRoles } = resolve({ page: 'roles2', channel: 'НИБ', filters: { segment: ['КИБ'] } });
  assert.equal(state.roleFocus, 'Предприниматель');
  assert.deepEqual(state.filters, {});
  assert.deepEqual(ids(eligible), ['e', 'cash'], 'по умолчанию — с кэшбеком, как на главной');
  assert.ok(ids(allRoles).includes('a'), 'плитки видят все роли');
  const off = resolve({ page: 'roles2', channel: 'НИБ', filters: {}, includeCashback: false });
  assert.deepEqual(ids(off.eligible), ['e']);
  assert.ok(!ids(off.allRoles).includes('cash'));
});

test('ОС остаётся на странице: она видна в шапке; у НИБ снимается', () => {
  setDeveloperAllowed(true);
  const rows = [...ROWS, row('ios', 'Предприниматель', 'ММБ', 'АБМ', { device_os: 'ios' }), row('and', 'Предприниматель', 'ММБ', 'АБМ', { device_os: 'and' })];
  const filters = { os: ['iOS'], segment: ['ММБ'] };
  assert.deepEqual(resolve({ page: 'roles2', channel: 'АБМ', filters }, rows).state.filters, { os: ['iOS'] });
  assert.deepEqual(resolve({ page: 'roles2', channel: 'НИБ', filters }, rows).state.filters, {});
  const both = { os: ['Android', 'iOS'] };
  assert.deepEqual(resolve({ page: 'roles2', channel: 'АБМ', filters: both }, rows).state.filters, {}, 'две ОС табами не выбрать и не снять');
  assert.deepEqual(resolve({ page: 'voc', channel: 'АБМ', filters: both }, rows).state.filters, both);
  assert.deepEqual(resolve({ page: 'roles2', channel: 'АБМ', filters: { os: ['iOS'] } }, rows.slice(0, -1)).state.filters, {}, 'одна ОС в выгрузке — табов нет');
});

test('выключенный кэшбек пишется в адрес и на «Роли 2», как на главной', () => {
  const search = (page, includeCashback) => toSearch({ page, channel: 'НИБ', filters: {}, includeCashback });
  assert.match(search('roles2', false), /cashback=0/);
  assert.match(search('voc', false), /cashback=0/);
  assert.doesNotMatch(search('roles2', true), /cashback/);
});

test('у роли без оценок в календаре остаются раскатки канала', () => {
  const allRoles = [row('a', 'Бухгалтер', 'ММБ', 'АБМ')];
  const own = rowsOfRole(allRoles, 'АБМ', 'Предприниматель');
  const state = { channel: 'АБМ', filters: {}, roleFocus: 'Предприниматель' };
  const period = { preset: 'month', ...manifestPeriod, complete: true };
  const reference = { rollouts: [{ date: '2026-05-05', channel: 'АБМ', feature: 'Новая главная', app_version: null, os: null, users: null }] };
  const context = { rows: own, allRoles, state, period, reference, select: createSelector({ rows: own, state, period, dimensions: [], reference }) };
  assert.equal(own.length, 0);
  assert.equal(calendarEventsOf(context).length, 1);
});

test('на других страницах роли нет, фильтры действуют', () => {
  setDeveloperAllowed(true);
  const { state, eligible, allRoles } = resolve({ page: 'voc', channel: 'НИБ', roleFocus: 'Бухгалтер', filters: { segment: ['КИБ'] } });
  assert.ok(!('roleFocus' in state));
  assert.deepEqual(state.filters, { segment: ['КИБ'] });
  assert.equal(eligible, allRoles);
  assert.equal(isNarrowed({ filters: {} }), false);
  assert.equal(isNarrowed({ filters: {}, roleFocus: 'Бухгалтер' }), true);
});

test('у продакта страница роли открывается со своей ролью, а страница «в разработке» — «Главная» без следов роли', () => {
  setDeveloperAllowed(false);
  const { state } = resolve({ page: 'role-accountant', channel: 'НИБ', roleFocus: 'Предприниматель', filters: { role: ['Бухгалтер'], segment: ['КИБ'] } });
  assert.deepEqual([state.page, state.roleFocus], ['role-accountant', 'Бухгалтер'], 'роль — страницы, а не из ссылки');
  assert.deepEqual(state.filters, { segment: ['КИБ'] }, 'фильтр «Роли» снят, остальные — как были');
  for (const page of ['roles2', 'incidents']) {
    const hidden = resolve({ page, channel: 'НИБ', roleFocus: 'Бухгалтер' }).state;
    assert.equal(hidden.page, 'roles', page);
    assert.ok(!('roleFocus' in hidden), page);
  }
});

test('страница роли сужает оценки до роли, как «Роли 2»', () => {
  setDeveloperAllowed(false);
  const { state, eligible, allRoles } = resolve({ page: 'role-accountant', channel: 'НИБ' });
  assert.equal(state.roleFocus, 'Бухгалтер');
  assert.ok(allRoles.length > eligible.length, 'positive control: до сужения оценок больше');
  assert.deepEqual(ids(eligible), ['a']);
});

test('роль живёт в URL', () => {
  const search = toSearch({ page: 'roles2', channel: 'НИБ', roleFocus: 'Бухгалтер', filters: {} });
  assert.equal(readState(search).roleFocus, 'Бухгалтер');
});

test('смена роли перерисовывает блок, который читает срез', () => {
  const context = (roleFocus) => ({ state: { channel: 'НИБ', filters: {}, roleFocus }, slice: [], rows: [] });
  for (const field of ['slice', 'rows']) {
    const before = context('Предприниматель');
    const watch = watchInputs(before);
    void watch.context[field];
    const inputs = watch.seal();
    assert.equal(sameInputs(inputs, before), true, `positive control: ${field}`);
    assert.equal(sameInputs(inputs, context('Бухгалтер')), false, field);
  }
});

test('релиз сверяется с оценками всего канала: версия без оценок роли — не «релиз без оценок»', () => {
  const day = (index) => `2026-05-${String(index).padStart(2, '0')}`;
  const rows = Array.from({ length: 30 }, (_, index) =>
    row(`r${index}`, index % 2 ? 'Бухгалтер' : 'Предприниматель', 'ММБ', 'АБМ', { appeal_date: day(index + 1), app_version: index % 2 && index > 9 ? '2.0' : '1.0', device_os: 'ios' }));
  const reference = { rollouts: [{ date: day(10), channel: 'АБМ', feature: null, app_version: '2.0', os: 'iOS', users: null }] };
  const period = { preset: 'month', ...manifestPeriod, complete: true };
  const releases = (allRoles) => {
    const own = [...rowsOfRole(rows, 'АБМ', 'Предприниматель')];
    const state = { channel: 'АБМ', filters: {}, roleFocus: 'Предприниматель' };
    const context = { rows: own, allRoles, state, period, reference, select: createSelector({ rows: own, state, period, dimensions: [], reference }) };
    return calendarEventsOf(context).filter(({ kind }) => kind === RELEASE_EVENT);
  };
  assert.deepEqual(releases(rows).map(({ key, status }) => [key, status]), [['iOS 2.0', 'ok']]);
  assert.deepEqual(releases(undefined).map(({ key, status }) => [key, status]), [['iOS 2.0', 'missing']], 'positive control: по оценкам одной роли релиз выглядел бы потерянным');
});

test('неделя графика целая, если выгрузка её накрывает, даже когда последняя оценка роли раньше', () => {
  const own = [row('a', 'Бухгалтер', 'ММБ', 'НИБ', { appeal_date: '2026-05-27' })];
  const allRoles = [...own, row('b', 'Предприниматель', 'ММБ', 'НИБ', { appeal_date: '2026-05-31' })];
  const context = { rows: own, slice: own, period: { from: '2026-05-25', to: '2026-05-31' } };
  const partial = (extra) => currentSeries({ ...context, ...extra }, 'week').map((point) => Boolean(point.partial));
  assert.deepEqual(partial({ allRoles }), [false]);
  assert.deepEqual(partial({}), [true], 'positive control: по оценкам одной роли неделя казалась бы неполной');
});

/* «Сравнение выборок»: фильтр «Роли» по договорённости, а не по колонке выгрузки (docs/blocks-rollout.md) */
const CHOICE_ROWS = [...ROWS, row('lpr', 'ЛПР'), row('fMmb', 'Фин.эксперт'), row('boss', 'Альфа-Босс'),
  row('abmF', 'Фин.эксперт', 'СБ', 'АБМ'), row('abmN', null, 'СБ', 'АБМ'), row('abmBoss', 'Альфа-Босс', 'СБ', 'АБМ')];
const picked = (channel, role, page = 'rollout') => {
  setDeveloperAllowed(true);
  const { state, period, eligible, dimensions } = resolve({ page, channel, filters: { role } }, CHOICE_ROWS);
  return { roles: state.filters.role ?? [], dimension: dimensions.find(({ key }) => key === 'role'),
    ids: ids(createSelector({ rows: eligible, state, period, dimensions, reference: {} })().rows) };
};

test('«Сравнение выборок»: в фильтре «Роли» четыре роли и «Без роли», считаются как на «Главной»', () => {
  const all = ['Альфа-Босс', 'Бухгалтер', 'Предприниматель', 'Фин.эксперт', NO_ROLE];
  assert.deepEqual(picked('НИБ', []).dimension.options, all);
  assert.deepEqual(picked('НИБ', ['Фин.эксперт']).ids, ids(rowsOfRole(CHOICE_ROWS, 'НИБ', 'Фин.эксперт')));
  assert.deepEqual(picked('НИБ', ['Фин.эксперт']).ids, ['f', 'n'], 'СБ и КИБ: своя роль и без роли; ММБ не входит');
  assert.deepEqual(picked('НИБ', [NO_ROLE]).ids, ['n', 'small']);
  assert.deepEqual(picked('НИБ', ['Фин.эксперт', NO_ROLE]).ids, ['f', 'n', 'small'], 'оценка обоих пунктов — один раз');
  assert.deepEqual(picked('АБМ', ['Фин.эксперт']).ids, ['abmN'], 'АБМ: только оценки без роли');
  assert.deepEqual(picked('НИБ', ['ЛПР']).roles, [], 'ЛПР из ссылки снимается');
});

test('Альфа-Босс АБМ в списке есть, но недоступен: данные в Кубе', () => {
  const { dimension, roles } = picked('АБМ', ['Альфа-Босс']);
  assert.ok(dimension.listed.includes('Альфа-Босс'));
  assert.equal(dimension.unavailable.get('Альфа-Босс'), 'данные — в Кубе');
  assert.deepEqual(roles, [], 'выбор из НИБ снимается, а не даёт пустую страницу');
  assert.deepEqual(picked('НИБ', ['Альфа-Босс']).ids, ['boss'], 'positive control');
});

test('на других страницах фильтр «Роли» — роли выгрузки, «Без роли» с собой не переносится', () => {
  assert.deepEqual(picked('НИБ', ['ЛПР'], 'voc').ids, ['lpr']);
  assert.deepEqual(picked('НИБ', ['Фин.эксперт'], 'voc').ids, ['f', 'fMmb']);
  assert.deepEqual(picked('НИБ', [NO_ROLE], 'voc').roles, []);
});

const SHARED_REFERENCE = {};
test('срез по правилу роли кэшируется и не смешивается со срезом по роли выгрузки', () => {
  const sliceOn = (page) => {
    const { state, period, eligible, dimensions } = resolve({ page, channel: 'НИБ', filters: { role: ['Фин.эксперт'] } }, CHOICE_ROWS);
    return createSelector({ rows: eligible, state, period, dimensions, reference: SHARED_REFERENCE })().rows;
  };
  const ruled = sliceOn('rollout');
  assert.deepEqual(ids(sliceOn('voc')), ['f', 'fMmb']);
  assert.equal(sliceOn('rollout'), ruled, 'тот же срез — тот же массив');
  assert.deepEqual(ids(ruled), ['f', 'n']);
});
