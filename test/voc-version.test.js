/** Переключатель VOC 2.1: меню, плитки ролей и страницы ролей (docs/blocks-digest.md#voc-10-и-voc-21). */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';

const document = installFakeDocument();
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { hostname: 'localhost', search: '', reload() {} };

const { buildRoles } = await import('../site/js/core/digest.js');
const { digestRole, renderRoles, rolePointTitle } = await import('../site/js/blocks/digest.js');
const { createBlock } = await import('../site/js/shell/block.js');
const { readState, toSearch } = await import('../site/js/state/url-state.js');
const { resolveState } = await import('../site/js/state/resolve-state.js');
const { setDeveloperAllowed } = await import('../site/js/state/developer-mode.js');
const { renderSideNav } = await import('../site/js/shell/side-nav.js');
const { renderVocChannel } = await import('../site/js/blocks/voc-channel.js');
const { dynamicsSheets } = await import('../site/js/core/export.js');
const { currentSeries } = await import('../site/js/blocks/dynamics.js');
const { weightedMeasure } = await import('../site/js/core/voc-weighted.js');
const { normalizeReference } = await import('../site/js/io/loader.js');

const MAY = { preset: 'month', from: '2026-05-01', to: '2026-05-31', complete: true };
const PAYMENT = 'Отправка платежа';
const STATEMENT = 'Выписка PDF';
const CASHBACK = 'Подтверждение категорий кэшбека';
const operations = { НИБ: {
  [PAYMENT]: { product: 'Платежи', scenario: 'Платёж' },
  [STATEMENT]: { product: 'Выписка', scenario: 'Выписка' },
  [CASHBACK]: { product: 'Кэшбек', scenario: 'Кэшбек' },
} };
const plan = [{ channel: 'НИБ', segment: null, period_from: '2026-04-01', period_to: '2026-05-31', min: 4, max: 4.5 }];
let next = 0;
const rated = (date, mark, trigger, role = 'Бухгалтер', segment = 'ММБ') => ({
  voc_ccode: `R${next += 1}`, channel: 'НИБ', appeal_date: date, mark, role, segment, operations: [trigger],
});
const fired = (date, trigger, count, role = 'Бухгалтер') => ({ channel: 'НИБ', date, role, trigger, os: null, count });
/* Май: сценарии 5 и 1; апрель: 5 и 3. Оценок поровну, а срабатываний платежа втрое больше */
const rows = [
  rated('2026-05-12', 5, PAYMENT), rated('2026-05-13', 1, STATEMENT),
  rated('2026-04-14', 5, PAYMENT), rated('2026-04-15', 3, STATEMENT),
  rated('2026-05-14', 4, PAYMENT, null, 'СБ'),
];
const firings = [
  fired('2026-05-12', PAYMENT, 300), fired('2026-05-13', STATEMENT, 100),
  fired('2026-04-14', PAYMENT, 100), fired('2026-04-15', STATEMENT, 100),
];
const reference = { operations, plan, firings };
const roles = (options = {}) => buildRoles({ rows, period: MAY, reference, channel: 'НИБ', version: '2.1', ...options });
const roleNamed = (data, name) => data.roles.find(({ role }) => role === name);
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} вместо ${expected}`);

beforeEach(() => setDeveloperAllowed(true));

test('VOC 2.1 плитки — по весу срабатываний: число, дельта и линия считаются одинаково', () => {
  const role = roleNamed(roles(), 'Бухгалтер');
  close(role.voc, 4);
  close(role.delta, 0);
  close(role.monthly.at(-1).voc, 4);
  close(role.monthly.at(-2).voc, 4);
  close(role.weekly.find(({ count }) => count === 2).voc, 4);
  assert.equal(role.covered, 1);
  const old = roleNamed(roles({ version: null }), 'Бухгалтер');
  assert.deepEqual([old.voc, old.delta, old.missing], [3, -1, null], 'VOC 1.0 прежний');
});

test('роль VOC 2.1 — по разметке, без правила сегментов; плана VOC 1.0 у неё нет', () => {
  const role = roleNamed(roles(), 'Фин.эксперт');
  assert.equal(role.count, 0, 'оценка СБ без роли не входит');
  assert.equal(role.special, false);
  assert.equal(roleNamed(roles({ version: null }), 'Фин.эксперт').count, 1, 'VOC 1.0 — договорённость как была');
  assert.equal(roles().plan, null);
  assert.equal(roles({ reference: { ...reference, plan: [...plan, weightedPlan] } }).plan.min, 3.5, 'у VOC 2.1 план свой');
  assert.equal(roles({ version: null }).plan.min, 4);
});

test('кэшбек в VOC 2.1 не исключается и при выключенном «С кэшбеком»', () => {
  const withCashback = [...rows, rated('2026-05-12', 5, CASHBACK)];
  const count = (version) => roleNamed(roles({ rows: withCashback, version, includeCashback: false }), 'Бухгалтер').count;
  assert.equal(count('2.1'), 3);
  assert.equal(count(null), 2);
});

test('без данных VOC 2.1 пуст и называет причину, а не показывает VOC 1.0', () => {
  const missing = (patch) => roleNamed(roles({ reference: { ...reference, ...patch } }), 'Бухгалтер');
  const noFirings = missing({ firings: undefined });
  assert.deepEqual([noFirings.voc, noFirings.missing], [null, 'Не загружены срабатывания триггеров за период']);
  const plain = { НИБ: { [PAYMENT]: { product: 'Платежи' } } };
  assert.equal(missing({ operations: plain }).missing, 'В справочнике канала нет сценариев');
  assert.equal(missing({ firings: [fired('2026-05-12', CASHBACK, 5)] }).missing, 'Срабатывания не сопоставились с оценками по сценариям');
  close(missing({ firings: [...firings, fired('2026-05-12', CASHBACK, 400)] }).covered, 0.5);
});

const contextOf = (patch = {}) => ({
  channelRows: rows, dimensions: [], developer: true, period: MAY, reference, setState() {},
  label: (key, code) => code, ...patch, state: { channel: 'НИБ', filters: {}, vocVersion: '2.1', ...patch.state },
});
const draw = (render, patch) => {
  const block = createBlock({ title: 'Роль' });
  render(block, contextOf(patch));
  return block.element;
};

test('плитка VOC 2.1: число по весам, без данных — причина вместо числа', () => {
  const tile = draw(digestRole(2));
  assert.match(tile.querySelector('.metric__value').textContent, /^4\.00/);
  assert.equal(tile.querySelector('.role-card__factors'), null, 'влияние продуктов — мера VOC 1.0');
  const empty = draw(digestRole(2), { reference: { operations, plan } });
  assert.equal(empty.querySelector('.metric__value'), null);
  assert.match(empty.textContent, /Нет данных для VOC 2\.1/);
  const noApril = draw(digestRole(2), { reference: { operations, firings: firings.slice(0, 2) } });
  assert.ok(noApril.querySelectorAll('.metric__lead').some(({ title }) => title?.startsWith('За прошлый период нет данных для VOC 2.1')));
});

const toggleOf = (state, patch = {}) => {
  const host = document.createElement('nav');
  renderSideNav(host, { manifest: { generated_at: '2026-05-31T10:00:00Z' }, rows, source: 'export', page: 'roles', vocVersion: state.vocVersion ?? null, ...patch });
  return host.querySelectorAll('[role="switch"]').find(({ dataset }) => dataset.action === 'voc-version');
};

test('переключатель VOC 2.1 один на дашборд — в боковом меню; в обычном режиме его нет', () => {
  const changes = [];
  const flip = (state, checked) => {
    const input = toggleOf(state, { onVersionChange: (version) => changes.push(version) });
    assert.equal(input.checked, !checked);
    input.checked = checked;
    input.dispatch('change');
  };
  flip({}, true);
  flip({ vocVersion: '2.1' }, false);
  assert.deepEqual(changes, ['2.1', null]);
  for (const page of ['role-owner', 'voc', 'features']) assert.ok(toggleOf({}, { page }), page);
  assert.deepEqual(draw(renderRoles).querySelectorAll('[role="tab"]').map((tab) => tab.dataset.label), ['Недели', 'Месяцы'], 'в карточке ролей его больше нет');
  setDeveloperAllowed(false);
  assert.equal(toggleOf({}), undefined);
});

const resolvedOn = (query) => resolveState(readState(query), { rows: [...rows, rated('2026-05-12', 5, CASHBACK)], reference, channels: ['НИБ'],
  fallbackPeriod: null, manifestPeriod: { from: '2026-04-01', to: '2026-05-31', current: '2026-05' } });

test('VOC 2.1 действует на «Главной» и страницах ролей, на остальных выбор только хранится', () => {
  const on = (page) => resolvedOn(`?voc=2.1&page=${page}&from=2026-05-01&to=2026-05-31`).state;
  for (const page of ['roles', 'role-owner', 'role-accountant', 'role-finexpert', 'role-boss']) assert.equal(on(page).weighted, true, page);
  for (const page of ['voc', 'analyst', 'incidents', 'rollout']) assert.deepEqual([on(page).vocVersion, on(page).weighted], ['2.1', undefined], page);
  assert.equal(resolvedOn('?page=roles&from=2026-05-01&to=2026-05-31').state.weighted, undefined);
});

test('страница роли в VOC 2.1: роль по разметке и с кэшбеком, выбор «С кэшбеком» сохранён', () => {
  const count = (query) => resolvedOn(`?from=2026-05-01&to=2026-05-31&${query}`).eligible.filter(({ appeal_date: date }) => date >= may.from).length;
  assert.equal(count('page=role-finexpert'), 1, 'VOC 1.0 — по правилу сегментов');
  assert.equal(count('page=role-finexpert&voc=2.1'), 0);
  assert.equal(count('page=role-accountant&cashback=0&voc=2.1') - count('page=role-accountant&cashback=0'), 1);
  assert.equal(resolvedOn('?page=role-accountant&cashback=0&voc=2.1&from=2026-05-01&to=2026-05-31').state.includeCashback, false);
});

const may = { from: '2026-05-01', to: '2026-05-31' };
const april = { from: '2026-04-01', to: '2026-04-30' };
const within = ({ from, to }) => rows.filter((row) => row.role === 'Бухгалтер' && row.appeal_date >= from && row.appeal_date <= to);
const roleContext = (used) => contextOf({ rows, allRoles: rows, slice: within(may), previousSlice: within(april), period: may, previousPeriod: april,
  dimensions: [], reference: used, weighted: weightedMeasure({ reference: used, channel: 'НИБ', role: 'Бухгалтер' }) });
const weightedPlan = { ...plan[0], voc: '2.1', min: 3.5, max: 4.2 };

test('карточка VOC роли: значение по весам и план VOC 2.1, без срабатываний — причина', () => {
  const card = (used) => {
    const block = createBlock({ title: 'VOC' });
    renderVocChannel(block, roleContext(used));
    return block.element.textContent;
  };
  const shown = card({ ...reference, plan: [...plan, weightedPlan] });
  assert.match(shown, /VOC 2\.1/);
  assert.match(shown, /4,00/);
  assert.match(shown, /3,50/);
  assert.doesNotMatch(card(reference), /4,50/, 'план VOC 1.0 к VOC 2.1 не подставляется');
  assert.match(card({ ...reference, firings: [] }), /Не\sзагружены\sсрабатывания/);
});

test('нет VOC 2.1 за прошлый период — тире с причиной; выгрузка графика называет версию', () => {
  const block = createBlock({ title: 'VOC' });
  renderVocChannel(block, roleContext({ ...reference, firings: firings.slice(0, 2) }));
  assert.match(block.element.querySelector('.metric__lead').title, /^За прошлый период нет VOC 2\.1/);
  const name = (patch) => dynamicsSheets({ ...roleContext(reference), ...patch }, { current: [], previous: [], plan: null }, 'day')[1].name;
  assert.deepEqual([name({}), name({ weighted: null })], ['Динамика VOC 2.1', 'Динамика VOC']);
});

test('линия «Динамики» роли — те же веса, что у карточки', () => {
  const point = currentSeries(roleContext(reference), 'month').find(({ count }) => count === 2);
  assert.deepEqual([point.voc, point.damage], [4, null]);
});

test('ссылка хранит VOC 2.1, неизвестная версия и скрытый тумблер дают VOC 1.0', () => {
  assert.match(toSearch({ filters: {}, vocVersion: '2.1' }), /voc=2\.1/);
  assert.equal(readState('?voc=2.1').vocVersion, '2.1');
  assert.equal(readState('?voc=2.0').vocVersion, undefined);
  const manifestPeriod = { from: '2026-04-01', to: '2026-05-31', current: '2026-05' };
  const resolved = () => resolveState(readState('?voc=2.1&from=2026-05-01&to=2026-05-31'),
    { rows, reference, channels: ['НИБ'], fallbackPeriod: null, manifestPeriod }).state.vocVersion;
  assert.equal(resolved(), '2.1');
  setDeveloperAllowed(false);
  assert.equal(resolved(), undefined);
});

test('лист срабатываний в справочнике необязателен, но обязан быть массивом', () => {
  assert.deepEqual(normalizeReference({}).firings, []);
  assert.throws(() => normalizeReference({ firings: {} }), /firings не является массивом/);
});

test('неделя с оценками без VOC 2.1 называет причину в подсказке линии', () => {
  const point = { from: '2026-05-11', to: '2026-05-17', voc: null, count: 2 };
  assert.match(rolePointTitle(point, false), /нет данных для VOC 2\.1/);
  assert.match(rolePointTitle({ ...point, voc: 4 }, false), /VOC 4,00/);
});

test('Альфа-Босс АБМ с оценками в другом месяце — пустой месяц, а не «Данные — в Кубе»', () => {
  const boss = [rated('2026-04-14', 5, PAYMENT, 'Альфа-Босс'), rated('2026-05-14', 5, PAYMENT)].map((row) => ({ ...row, channel: 'АБМ' }));
  const external = (list) => roleNamed(roles({ rows: list, channel: 'АБМ' }), 'Альфа-Босс').external;
  assert.equal(external(boss), false);
  assert.equal(external(boss.slice(1)), true, 'оценок роли в выгрузке нет совсем');
});
