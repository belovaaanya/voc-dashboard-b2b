/** J-?: статусы «в проде» / «в разработке» и режим разработчика — меню, прямые ссылки, карточки, вид продакта. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { readRepo } from './helpers/source-scan.js';

const document = installFakeDocument();
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
let reloads = 0;
globalThis.location = { hostname: 'localhost', search: '', reload: () => { reloads += 1; } };

const { BETA, BLOCK_STATUS, DEV, OFF, PAGE_STATUS, PROD, blockShown, pageShown } = await import('../site/js/core/features.js');
const mode = await import('../site/js/state/developer-mode.js');
const { PAGES } = await import('../site/js/state/url-state.js');
const { resolveState } = await import('../site/js/state/resolve-state.js');
const { SECTIONS, renderSideNav } = await import('../site/js/shell/side-nav.js');
const { createBlock } = await import('../site/js/shell/block.js');
const { tag } = await import('../site/js/components/tag.js');
const { defaultPeriod } = await import('../site/js/core/period.js');

const manifestPeriod = { from: '2026-01-01', to: '2026-05-31', current: '2026-05' };
const resolvePage = (page) => resolveState({ page }, { rows: [], reference: {}, channels: [], fallbackPeriod: defaultPeriod(manifestPeriod), manifestPeriod }).state.page;
const manifest = { generated_at: '2026-05-31T10:00:00Z', period: manifestPeriod };
const navPages = () => {
  const host = document.createElement('nav');
  renderSideNav(host, { manifest, source: 'export', rowsInSlice: 1, page: 'voc', onNavigate() {} });
  return { host, pages: host.querySelectorAll('.side-nav__link').map((node) => node.dataset.page).filter(Boolean) };
};
const reset = () => { storage.clear(); mode.setDeveloperAllowed(false); };

test('FT-1 у каждой страницы меню — явный статус; продакты видят «Главную», страницы ролей «Раскатки АБМ», «Сравнение выборок» (бета), остальные страницы, «VOC-дайджест», «Эмоции», «Статистика обзвона» и «Сдвиг триггеров за квартал» — в разработке, «Путь до оценки» — бета, «Роли 2» отложена', () => {
  assert.deepEqual(PAGES.filter((page) => ![PROD, BETA, DEV, OFF].includes(PAGE_STATUS[page])), []);
  assert.deepEqual(SECTIONS.map(({ id }) => id).filter((id) => !(id in PAGE_STATUS)), []);
  assert.deepEqual(Object.keys(PAGE_STATUS).filter((page) => PAGE_STATUS[page] === OFF), ['roles2']);
  assert.deepEqual(Object.keys(PAGE_STATUS).filter((page) => PAGE_STATUS[page] === BETA), ['features', 'rollout']);
  assert.deepEqual(Object.keys(BLOCK_STATUS).filter((id) => BLOCK_STATUS[id] === BETA), ['rating-path']);
  assert.equal(blockShown('rating-path', false), true, 'блок-бета виден продакту');
  assert.equal(pageShown('roles', false), true, 'positive control: «Главная» в проде');
  assert.equal(pageShown('voc', false), false, 'прежняя главная — только в режиме разработчика');
  assert.equal(pageShown('digest', false), false, 'дайджест — только в режиме разработчика');
  assert.equal(pageShown('digest', true), true);
  assert.equal(pageShown('incidents', false), false);
  assert.equal(pageShown('incidents', true), true);
  assert.equal(pageShown('roles2', true), false, 'отложенной страницы нет и в режиме разработчика');
  assert.equal(pageShown('roles2', false), false);
  assert.equal(blockShown('emotions', false), false);
  assert.equal(blockShown('dynamics', false), true, 'positive control: блок в проде');
  assert.equal(blockShown('unknown-block', false), false, 'блок без строки — в разработке');
  assert.equal(blockShown('unknown-block', true), true);
});

/* Согласованное: сюда добавляют только после ответа участника «открываем» (docs/ui-shell.md#в-проде-и-в-разработке) */
const APPROVED = {
  pages: ['roles', 'role-owner', 'role-accountant', 'role-finexpert', 'role-boss', 'features', 'rollout'],
  blocks: [
    'voc-channel', 'voc-segment-1', 'voc-segment-2', 'voc-segment-3', 'plan-days', 'distribution',
    'summary', 'dynamics', 'antidrivers', 'verbatim-cards', 'insights', 'rating-path',
    'verbatim-table', 'rollout', 'rollout-compare', 'rollout-dynamics', 'rollout-cuts', 'digest-summary',
    'digest-segment-1', 'digest-segment-2', 'digest-segment-3', 'digest-dko', 'digest-products', 'digest-stability',
    'roles', 'role-1', 'role-2', 'role-3', 'role-4', 'roles-other',
    'role-tile-1', 'role-tile-2', 'role-tile-3', 'role-tile-4', 'incident-rules', 'incident-plan',
    'incident-series', 'incident-drop', 'incident-decline', 'feature-rollouts',
  ],
};
const NEEDS_APPROVAL = 'состав видимого всем изменился: нужен ответ участника «открываем», затем правка APPROVED';

test('продакты видят только согласованные страницы и блоки', () => {
  assert.deepEqual(Object.keys(PAGE_STATUS).filter((page) => pageShown(page, false)).sort(), [...APPROVED.pages].sort(), NEEDS_APPROVAL);
  assert.deepEqual(Object.keys(BLOCK_STATUS).filter((id) => blockShown(id, false)).sort(), [...APPROVED.blocks].sort(), NEEDS_APPROVAL);
});

test('у каждого блока реестра — явный статус', () => {
  const main = readRepo('site/js/main.js');
  const registry = main.slice(main.indexOf('const BLOCKS = ['), main.indexOf('\n];\n', main.indexOf('const BLOCKS = [')));
  const ids = [...registry.matchAll(/\bid: (?:'([\w-]+)'|`([\w-]+)\$\{index \+ 1\}`)/g)].map(([, id, prefix]) => id ?? `${prefix}1`);
  assert.ok(ids.includes('dynamics') && ids.includes('role-1'), 'positive control: реестр прочитан');
  assert.deepEqual(ids.filter((id) => !(id in BLOCK_STATUS)), []);
});

test('FT-2 обычный режим: страницы «в разработке» нет в меню, прямая ссылка открывает главную', () => {
  reset();
  assert.equal(mode.isDeveloperMode(), false, 'по умолчанию — режим продакта');
  const { host, pages } = navPages();
  assert.deepEqual(pages, ['roles', 'role-owner', 'role-accountant', 'role-finexpert', 'role-boss', 'features', 'rollout']);
  assert.equal(host.querySelector('[data-action="view-mode"]'), null, 'у продакта нет переключателя вида');
  const marks = host.querySelectorAll('.side-nav__dev');
  assert.deepEqual(marks.map((node) => node.textContent), ['Бета', 'Бета'], 'метка только у беты');
  const features = host.querySelectorAll('.side-nav__link').find((node) => node.dataset.page === 'features');
  assert.ok(features.classList.contains('side-nav__link--beta'));
  assert.match(features.dataset.navHint, /^Раскатки фич по версиям АБМ.+\. Бета: раздел в разработке/);
  assert.equal(resolvePage('features'), 'features', 'прямая ссылка на бету открывается у продакта');
  assert.equal(resolvePage('role-boss'), 'role-boss');
  assert.equal(resolvePage('digest'), 'roles', 'дайджест — в разработке');
  assert.equal(resolvePage('incidents'), 'roles', 'прямая ссылка ?page=incidents — «Главная»');
  assert.equal(resolvePage('voc'), 'roles', 'прежняя главная — «Главная»');
  assert.equal(resolvePage('roles'), 'roles', 'positive control: страница в проде открывается');
});

test('FT-3 режим разработчика: видно всё, кроме отложенной «Роли 2»; у страницы «в разработке» — метка', () => {
  reset();
  mode.setDeveloperAllowed(true);
  const { host, pages } = navPages();
  assert.deepEqual(pages, ['roles', 'role-owner', 'role-accountant', 'role-finexpert', 'role-boss', 'features', 'rollout', 'digest', 'voc', 'analyst', 'incidents', 'voc-compare']);
  const incidents = host.querySelectorAll('.side-nav__link').find((node) => node.dataset.page === 'incidents');
  assert.ok(incidents.classList.contains('side-nav__link--dev'));
  assert.equal(incidents.querySelector('.tag').textContent, 'В разработке');
  assert.equal(host.querySelectorAll('.side-nav__dev').length, 7, 'метка только у непроверенного и беты');
  assert.equal(resolvePage('incidents'), 'incidents', 'прямая ссылка открывает страницу');
  assert.equal(resolvePage('roles2'), 'roles', 'прямая ссылка на отложенную страницу — «Главная»');
  assert.equal(host.querySelector('[data-action="view-mode"]').textContent, 'Вид продакта');
});

test('FT-4 «Вид продакта» показывает версию продакта и возвращает режим; выбор помнится', () => {
  reset();
  mode.setDeveloperAllowed(true);
  reloads = 0;
  navPages().host.querySelector('[data-action="view-mode"]').dispatch('click');
  assert.equal(reloads, 1, 'смена вида перезагружает страницу');
  assert.equal(mode.isViewingAsProduct(), true);
  assert.equal(mode.isDeveloperMode(), false);
  mode.setDeveloperAllowed(true);
  assert.equal(mode.isViewingAsProduct(), true, 'выбор пережил перезагрузку');
  const { host, pages } = navPages();
  assert.deepEqual(pages, ['roles', 'role-owner', 'role-accountant', 'role-finexpert', 'role-boss', 'features', 'rollout'], 'как у продакта');
  assert.equal(resolvePage('incidents'), 'roles');
  const back = host.querySelector('[data-action="view-mode"]');
  assert.equal(back.querySelector('.side-nav__label').textContent, 'Вид разработчика');
  assert.equal(back.querySelector('.tag').textContent, 'Вид продакта', 'видно, что на экране версия продакта');
  assert.ok(back.classList.contains('side-nav__view--product'));
  back.dispatch('click');
  assert.equal(mode.isDeveloperMode(), true);
  assert.equal(storage.size, 0);
  mode.setDeveloperAllowed(false);
  storage.set(mode.AS_PRODUCT_KEY, '1');
  mode.setViewAsProduct(false);
  assert.equal(storage.get(mode.AS_PRODUCT_KEY), '1', 'без разрешения переключатель ничего не меняет');
});

test('FT-5 метка статуса карточки переживает перерисовку шапки и снимается', () => {
  const block = createBlock({ id: 'emotions', title: 'Эмоции' });
  block.setStatusLabel(tag('В разработке', 'orange'));
  block.setHead({ actions: [{ id: 'x', label: 'Действие', icon: 'info', onClick() {} }] });
  const status = block.element.querySelector('.card__status');
  assert.equal(status.querySelector('.tag').textContent, 'В разработке');
  assert.equal(block.element.querySelector('.card__tools').querySelector('.tag'), null, 'не в инструментах шапки');
  assert.ok(block.element.classList.contains('card--dev'));
  block.setStatusLabel(null);
  block.setHead();
  assert.equal(status.querySelector('.tag'), null);
  assert.ok(!block.element.classList.contains('card--dev'));
});

test('FT-6 где режим разрешён: только явное «да» — приложение с флагом и start.sh; ошибка, задержка и Pages — нет', async () => {
  const routes = {};
  globalThis.fetch = async (url) => {
    const answer = routes[url];
    if (answer === 'hang') return new Promise(() => {});
    if (answer === 'boom') throw new Error('network');
    return { ok: Boolean(answer) && answer !== 500, status: answer === 500 ? 500 : answer ? 200 : 404, json: async () => (answer && answer !== 500 ? answer : {}) };
  };
  const allowed = async (where, wait) => (await import(`../site/js/io/desktop.js?${Math.random()}`)).developerAllowed(where, wait);
  const app = { hostname: '127.0.0.1', search: '' };
  const local = { hostname: 'localhost', search: '' };
  assert.equal(await allowed({ hostname: 'belovaaanya.github.io', search: '' }), false, 'Pages');
  Object.assign(routes, { 'api/app': { version: '1.4.24', developer: true } });
  assert.equal(await allowed(app), true, 'приложение с флагом');
  routes['api/app'] = { version: '1.4.24', developer: false };
  assert.equal(await allowed(app), false, 'приложение без флага');
  routes['api/app'] = 500;
  assert.equal(await allowed(app), false, 'ошибка приложения — обычный режим, а не режим разработчика');
  routes['api/app'] = 'boom';
  assert.equal(await allowed(app), false, 'нет связи — обычный режим');
  routes['api/app'] = 'hang';
  assert.equal(await allowed(app, 20), false, 'долгий ответ — обычный режим');
  delete routes['api/app'];
  assert.equal(await allowed(local), false, 'локальный хост без явного ответа — обычный режим');
  routes['api/developer'] = { developer: true };
  assert.equal(await allowed(local), true, 'start.sh отвечает явно');
  assert.equal(await allowed({ hostname: 'localhost', search: '?dev=0' }), false, 'start.sh с ?dev=0');
});
