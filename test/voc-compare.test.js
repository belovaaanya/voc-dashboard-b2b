import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_RATINGS_21, NO_ROLE_FIRINGS, compareCategoryInfluence, compareRoles, compareTriggers } from '../site/js/core/voc-compare.js';
import { ALL_ROLES, NO_EXPORT, weightedVoc } from '../site/js/core/voc-weighted.js';
import { rating } from './helpers/ratings.js';

const OWNER = 'Предприниматель';
const BOSS = 'Альфа-Босс';
const MAY = { from: '2026-05-01', to: '2026-05-31' };
const operations = { АБМ: {
  Вход: { product: 'Вход', scenario: 'Вход' },
  'Выписка PDF': { product: 'Выписка', scenario: 'Экспорт' },
  'Выписка Excel': { product: 'Выписка', scenario: 'Экспорт' },
  Платёж: { product: 'Платежи', scenario: 'Платёж' },
} };
const fired = (trigger, count, role = OWNER) => ({ channel: 'АБМ', date: '2026-05-10', role, trigger, os: null, count });
const rated = (mark, triggers, extra = {}) => rating({ mark, operations: triggers, role: OWNER, appeal_date: '2026-05-10', ...extra });

const firings = [fired('Вход', 700), fired('Выписка PDF', 150), fired('Выписка Excel', 50), fired('Платёж', 100), fired('Вход', 300, BOSS)];
const reference = { operations, firings, labels: {} };
const rows = [
  rated(5, ['Вход']), rated(3, ['Вход'], { dko_category: 'Сбой' }), rated(2, ['Выписка PDF'], { dko_category: 'Сбой' }), rated(4, ['Выписка Excel']),
  rated(5, ['Платёж']), rated(1, ['Платёж', 'Вход'], { dko_category: 'Сервис' }), rated(5, ['Выписка PDF'], { dko_category: 'Сбой' }),
  rated(2, ['Вход'], { role: BOSS }), rated(4, ['Вход'], { role: null }),
  rated(1, ['Вход'], { appeal_date: '2026-06-01' }), rated(1, ['Вход'], { channel: 'НИБ' }),
];
/* Там, где выгрузки не различаются, обе стороны считают по `rows` */
const slice = (role = OWNER) => ({ rows, rows21: rows, reference, channel: 'АБМ', role, period: MAY });
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} вместо ${expected}`);

test('канал и роли: VOC 1.0 — среднее оценок, VOC 2.1 — по срабатываниям; роль без оценок остаётся строкой', () => {
  const { total, roles } = compareRoles(slice());

  assert.deepEqual(roles.map(({ role, ratings }) => [role, ratings]), [[OWNER, 7], [BOSS, 1], ['Бухгалтер', 0], ['Фин.эксперт', 0], [null, 1]]);
  const [owner] = roles;
  near(owner.voc10, 25 / 7, 'VOC 1.0');
  /* Вход (5 + 3 + 1) / 3 = 3, экспорт (2 + 4 + 5) / 3, платёж (5 + 1) / 2 = 3 */
  near(owner.voc21, (700 * 3 + 200 * (11 / 3) + 100 * 3) / 1000, 'VOC 2.1');
  near(owner.gap, owner.voc21 - owner.voc10, 'разница');
  assert.equal(owner.firings, 1000);
  assert.equal(roles.at(-1).voc21, null);
  assert.equal(roles.at(-1).missing, NO_ROLE_FIRINGS);
  assert.equal(total.ratings, 9, 'чужой канал и июнь не вошли');
  assert.equal(total.firings, 1300, 'срабатывания всех ролей');
  near(total.voc21, (1000 * (15 / 5) + 200 * (11 / 3) + 100 * 3) / 1300, 'VOC 2.1 канала');
});

test('у версий свои выгрузки: каждая сторона считает по своей, коды оценок не смешиваются', () => {
  const rows21 = [rated(1, ['Вход']), rated(1, ['Платёж'], { dko_category: 'Тариф' }), rated(3, ['Вход'], { role: 'ЛПР' })];
  const own = { ...slice(), rows21 };
  const { roles } = compareRoles(own);
  const [owner, boss] = roles;
  near(owner.voc10, 25 / 7, 'VOC 1.0 — по обычной выгрузке');
  assert.deepEqual([owner.voc21, owner.ratings, owner.ratings21, owner.firings], [1, 7, 2, 800]);
  assert.deepEqual([boss.voc10, boss.voc21, boss.missing], [2, null, NO_RATINGS_21], 'оценки VOC 1.0 не подставлены');
  const decider = roles.find(({ role }) => role === 'ЛПР');
  assert.deepEqual([decider.voc10, decider.ratings, decider.ratings21], [null, 0, 1], 'роль только из выгрузки VOC 2.1 — тоже строка');

  const entry = compareTriggers(own).items.find(({ key }) => key === 'Вход');
  assert.deepEqual([entry.ratings, entry.ratings21, entry.level21], [3, 1, 1]);
  const tariff = compareCategoryInfluence(own).items.find(({ key }) => key === 'Тариф');
  assert.deepEqual([tariff.ratings, tariff.influence10, tariff.ratings21], [0, 0, 1]);
});

test('без выгрузки VOC 2.1 её сторона пуста с причиной, VOC 1.0 на месте', () => {
  const missing = { ...slice(), rows21: null };
  const { total, roles } = compareRoles(missing);
  for (const item of [total, ...roles]) assert.deepEqual([item.voc21, item.gap, item.missing], [null, null, NO_EXPORT]);
  near(total.voc10, 31 / 9, 'VOC 1.0 канала');
  const triggers = compareTriggers(missing);
  assert.equal(triggers.missing, NO_EXPORT);
  assert.ok(triggers.items.length && triggers.items.every(({ influence10, influence21 }) => influence10 !== null && influence21 === null));
});

/* Независимый пересчёт: VOC без элемента целиком через weightedVoc */
const measured = (ratings, own, role) => weightedVoc({ ratings, reference, firings: own, period: MAY, channel: 'АБМ', role });

for (const role of [OWNER, ALL_ROLES]) {
  test(`влияние триггеров и категорий совпадает с пересчётом без них: ${role}`, () => {
    const rows21 = [...rows.slice(1), rated(4, ['Платёж']), rated(1, ['Вход'], { dko_category: 'Сбой' })];
    const own = { ...slice(role), rows21 };
    const base = measured(rows, firings, role);
    const base21 = measured(rows21, firings, role);
    const triggers = compareTriggers(own).items;
    assert.deepEqual(triggers.map(({ key }) => key).sort(), ['Вход', 'Выписка Excel', 'Выписка PDF', 'Платёж']);
    for (const { key, influence10, influence21, gap } of triggers) {
      const [rest, rest21] = [rows, rows21].map((list) => measured(list.filter((row) => !row.operations.includes(key)), firings.filter(({ trigger }) => trigger !== key), role));
      near(influence10, base.ratingsVoc - rest.ratingsVoc, `${key}, VOC 1.0`);
      near(influence21, base21.voc - rest21.voc, `${key}, VOC 2.1`);
      near(gap, influence21 - influence10, key);
    }
    const complaint = (row, key) => row.mark < 5 && row.dko_category === key;
    const categories = compareCategoryInfluence(own).items;
    assert.deepEqual(categories.map(({ key, ratings }) => [key, ratings]).sort(), [['Сбой', 2], ['Сервис', 1]], 'пятёрка с категорией — не жалоба');
    for (const { key, influence10, influence21 } of categories) {
      const [rest, rest21] = [rows, rows21].map((list) => measured(list.filter((row) => !complaint(row, key)), firings, role));
      near(influence10, base.ratingsVoc - rest.ratingsVoc, `${key}, VOC 1.0`);
      near(influence21, base21.voc - rest21.voc, `${key}, VOC 2.1`);
    }
  });
}

test('доли: у триггера — оценок и срабатываний, у категории — жалоб с весом сценариев; порядок — по разнице', () => {
  const { items } = compareTriggers(slice());
  const entry = items.find(({ key }) => key === 'Вход');
  near(entry.share10, 3 / 7, 'доля оценок');
  near(entry.share21, 0.7, 'доля срабатываний');
  const gaps = items.map(({ gap }) => Math.abs(gap));
  assert.deepEqual(gaps, [...gaps].sort((left, right) => right - left));
  const failure = compareCategoryInfluence(slice()).items.find(({ key }) => key === 'Сбой');
  near(failure.share10, 2 / 7, 'доля жалоб');
  near(failure.share21, 0.7 / 3 + 0.2 / 3, 'взвешенная доля жалоб');
});

test('нет срабатываний — VOC 2.1 пуст с причиной, VOC 1.0 его не подменяет', () => {
  const empty = { ...slice(), reference: { ...reference, firings: [] } };
  const [owner] = compareRoles(empty).roles;
  assert.deepEqual([owner.voc21, owner.gap, owner.missing], [null, null, 'Не загружены срабатывания триггеров за период']);
  const { items, missing } = compareTriggers(empty);
  assert.equal(missing, 'Не загружены срабатывания триггеров за период');
  assert.ok(items.length && items.every(({ influence21, influence10 }) => influence21 === null && influence10 !== null));
});

test('триггер со срабатываниями без оценок: на VOC 1.0 не влияет, на VOC 2.1 — весом своего сценария', () => {
  const withSilent = { ...slice(), rows: rows.filter((row) => !row.operations.includes('Выписка Excel')) };
  withSilent.rows21 = withSilent.rows;
  const silent = compareTriggers(withSilent).items.find(({ key }) => key === 'Выписка Excel');
  assert.deepEqual([silent.ratings, silent.voc, silent.influence10], [0, null, 0]);
  assert.ok(silent.influence21 !== 0);
});

/* Страница: блоки рисуются из контекста каркаса */
const { installFakeDocument } = await import('./fake-dom.js');
installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderCompareCategories, renderCompareRoles, renderCompareTriggers } = await import('../site/js/blocks/voc-compare.js');
const { resolveState } = await import('../site/js/state/resolve-state.js');
const { setDeveloperAllowed } = await import('../site/js/state/developer-mode.js');

const contextOf = (overrides = {}) => ({ rows, rows21: overrides.rows ?? rows, reference, period: MAY, exportPeriod: MAY, exportPeriod21: MAY, label: (_dimension, value) => value, state: { channel: 'АБМ' }, ...overrides });
const card = (id) => {
  const block = createBlock({ id, title: id });
  document.body.append(block.element);
  return block;
};
const lines = (block) => [...block.element.querySelector('.gap-table').children[2].children];

test('страница: слева VOC 1.0, справа VOC 2.1, разница сходится с показанными числами', () => {
  const block = card('compare-roles');
  renderCompareRoles(block, contextOf());
  const [channel, owner, , accountant] = lines(block);
  assert.match(channel.textContent, /^АБМ/);
  const values = owner.querySelectorAll('.gap-table__value').map((node) => node.textContent);
  assert.deepEqual(values, ['3,57', '3,13']);
  assert.match(owner.querySelector('.delta').textContent, /падение 0,44, VOC 2\.1 по сравнению с VOC 1\.0/);
  assert.equal(accountant.querySelectorAll('.value-empty').length, 3, 'роль без оценок — прочерки');
  assert.match(block.element.textContent, /расчёт для сверки: утверждённая формула есть только для роли/);
});

test('страница без выгрузки VOC 2.1 называет причину: не загружена или не получена', () => {
  const block = card('compare-triggers');
  renderCompareTriggers(block, contextOf({ rows21: null }));
  assert.match(block.element.textContent.replace(/\s/g, ' '), /Нет данных для VOC 2\.1\. Не загружены оценки для VOC 2\.1\./);
  renderCompareTriggers(block, contextOf({ rows21: null, failed21: true }));
  assert.match(block.element.textContent.replace(/\s/g, ' '), /Не удалось получить оценки для VOC 2\.1\./);
});

test('роль выбирают один раз: меняются и триггеры, и категории', () => {
  const triggers = card('compare-triggers');
  const categories = card('compare-categories');
  renderCompareTriggers(triggers, contextOf());
  renderCompareCategories(categories, contextOf());
  assert.equal(lines(triggers).length, 4);
  assert.equal(lines(categories).length, 2);

  triggers.element.querySelectorAll('[role="tab"]').find((tab) => tab.dataset.label === BOSS).dispatch('click');

  assert.equal(lines(triggers).length, 1);
  assert.equal(categories.element.querySelector('[aria-selected="true"]').dataset.label, BOSS);
  categories.element.querySelectorAll('[role="tab"]').find((tab) => tab.dataset.label === 'Все роли').dispatch('click');
  assert.equal(lines(triggers).length, 4);
});

test('страница только у разработчика; кэшбек входит в обе версии при любом выборе переключателя', () => {
  const cashback = rated(5, ['Клиент подтвердил категории кэшбека (АБМ)']);
  const period = { ...MAY, current: '2026-05' };
  const resolve = (page) => resolveState({ page, includeCashback: false, filters: {} }, { rows: [...rows, cashback], reference, channels: ['АБМ', 'НИБ'], fallbackPeriod: { preset: 'month', ...MAY }, manifestPeriod: period });
  setDeveloperAllowed(false);
  assert.equal(resolve('voc-compare').state.page, 'roles');
  setDeveloperAllowed(true);
  assert.equal(resolve('voc-compare').state.page, 'voc-compare');
  assert.ok(resolve('voc-compare').eligible.includes(cashback));
  assert.ok(!resolve('incidents').eligible.includes(cashback), 'positive control: на другой странице переключатель действует');
  setDeveloperAllowed(false);
});

test('оценки вне VOC 2.1 и триггер без веса названы, а не выданы за действие весов', () => {
  const extraRows = [...rows, rated(2, ['Триггер без сценария'])];
  const extra = { rows: extraRows, rows21: extraRows, reference: { ...reference, firings: [...firings, fired('Триггер без сценария', 500)] } };
  const [owner] = compareRoles({ ...slice(), ...extra }).roles;
  assert.deepEqual([owner.uncounted, owner.firings], [1, 1000]);
  const { items } = compareTriggers({ ...slice(), ...extra });
  assert.equal(items.find(({ key }) => key === 'Триггер без сценария').share21, 0);
  near(items.reduce((sum, { share21 }) => sum + share21, 0), 1, 'доли вошедших срабатываний');

  const roles = card('compare-roles');
  renderCompareRoles(roles, contextOf(extra));
  assert.match(lines(roles)[1].textContent, /без 1 оценки/);
  const triggers = card('compare-triggers');
  renderCompareTriggers(triggers, contextOf(extra));
  assert.match(lines(triggers).find((line) => line.textContent.startsWith('Триггер без сценария')).textContent, /Не вошёл в расчёт/);
});

test('роль выбирают и вне четырёх главных; у роли без оценок — пустое состояние, а не таблица прочерков', () => {
  const block = card('compare-triggers');
  const context = contextOf({ rows: [...rows.filter(({ role }) => role !== BOSS), rated(4, ['Вход'], { role: 'ЛПР' })] });
  const pick = (name) => block.element.querySelectorAll('[role="tab"]').find((tab) => tab.dataset.label === name).dispatch('click');
  renderCompareTriggers(block, context);
  pick('ЛПР');
  assert.equal(lines(block).length, 1);
  pick(BOSS);
  assert.equal(block.element.querySelector('.gap-table'), null, 'срабатывания есть, оценок нет');
  assert.match(block.element.textContent, /За\sпериод\sнет\sоценок/);
  pick('Все роли');
  assert.ok(block.element.querySelector('.gap-table'));
});

const plain = (block) => block.element.textContent.replace(/\s/g, ' ');

test('срабатывание без триггера весит в своём сценарии, но строкой триггера не становится', () => {
  const unnamed = { ...slice(), reference: { ...reference, firings: [...firings, { ...fired(null, 400), scenario: 'Платёж' }, { ...fired(null, 5), scenario: 'Чужой' }] } };
  assert.equal(compareRoles(unnamed).roles[0].firings, 1400);
  assert.ok(compareTriggers(unnamed).items.every(({ key }) => key));
});

test('выгрузка VOC 2.1 только другого канала: оценки не загружены, а не «нет за период»', () => {
  const nib = { ...slice(), rows21: rows.filter(({ channel }) => channel === 'НИБ') };
  assert.ok(nib.rows21.length);
  const { total, roles } = compareRoles(nib);
  assert.deepEqual([...new Set([total, ...roles].map(({ missing }) => missing))], [NO_EXPORT]);
  assert.equal(compareTriggers(nib).missing, NO_EXPORT);
});

test('период шире выгрузки VOC 2.1 подписан во всех карточках; совпадает — подписи нет', () => {
  for (const [id, render] of [['compare-roles', renderCompareRoles], ['compare-triggers', renderCompareTriggers], ['compare-categories', renderCompareCategories]]) {
    const block = card(id);
    render(block, contextOf({ exportPeriod21: { from: '2026-05-01', to: '2026-05-10' } }));
    assert.match(plain(block), /Период шире выгрузки VOC 2\.1: её оценки — с 01\.05\.26 по 10\.05\.26/, id);
    render(block, contextOf());
    assert.doesNotMatch(plain(block), /Период шире/, id);
  }
});

test('сторона без оценок называет причину, а не показывает нулевую долю', () => {
  const triggers = card('compare-triggers');
  renderCompareTriggers(triggers, contextOf({ rows: [], rows21: rows }));
  assert.match(plain(triggers), /За период нет оценок для VOC 1\.0\./);
  assert.doesNotMatch(plain(triggers), /0,0 % оценок/);

  const categories = card('compare-categories');
  renderCompareCategories(categories, contextOf({ rows: rows.filter(({ mark }) => mark === 5), rows21: null }));
  assert.match(plain(categories), /нет жалоб с категорией негатива.*Не загружены оценки для VOC 2\.1/);
});
