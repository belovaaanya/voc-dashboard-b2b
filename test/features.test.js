/** J-?: статусы «в проде» / «в разработке» и режим разработчика — меню, прямые ссылки, карточки, вид продакта. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';

const document = installFakeDocument();
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
let reloads = 0;
globalThis.location = { hostname: 'localhost', search: '', reload: () => { reloads += 1; } };

const { BETA, BLOCK_STATUS, DEV, PAGE_STATUS, PROD, blockShown, pageShown } = await import('../site/js/core/features.js');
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

test('FT-1 у каждой страницы меню — явный статус; «Роли 2», «Раскатки» и «Путь до оценки» — бета, в разработке «Фичи АБМ», дайджест, «Подбор инцидентов», «Эмоции», «Статистика обзвона» и «Сдвиг триггеров за квартал»', () => {
  assert.deepEqual(PAGES.filter((page) => ![PROD, BETA, DEV].includes(PAGE_STATUS[page])), []);
  assert.deepEqual(SECTIONS.map(({ id }) => id).filter((id) => !(id in PAGE_STATUS)), []);
  assert.deepEqual(Object.keys(PAGE_STATUS).filter((page) => PAGE_STATUS[page] === DEV), ['features', 'digest', 'incidents']);
  assert.deepEqual(Object.keys(PAGE_STATUS).filter((page) => PAGE_STATUS[page] === BETA), ['roles2', 'rollout']);
  assert.deepEqual(Object.keys(BLOCK_STATUS).filter((id) => BLOCK_STATUS[id] === DEV).sort(), ['call-stats', 'emotions', 'trigger-drift']);
  assert.deepEqual(Object.keys(BLOCK_STATUS).filter((id) => BLOCK_STATUS[id] === BETA), ['rating-path']);
  assert.equal(blockShown('rating-path', false), true, 'блок-бета виден продакту');
  assert.equal(pageShown('voc', false), true, 'positive control: главная в проде');
  assert.equal(pageShown('digest', false), false);
  assert.equal(pageShown('digest', true), true);
  assert.equal(blockShown('emotions', false), false);
  assert.equal(blockShown('dynamics', false), true, 'блок без строки — в проде');
});

test('FT-2 обычный режим: страницы «в разработке» нет в меню, прямая ссылка открывает главную', () => {
  reset();
  assert.equal(mode.isDeveloperMode(), false, 'по умолчанию — режим продакта');
  const { host, pages } = navPages();
  assert.deepEqual(pages, ['voc', 'analyst', 'roles', 'roles2', 'rollout']);
  assert.equal(host.querySelector('[data-action="view-mode"]'), null, 'у продакта нет переключателя вида');
  const marks = host.querySelectorAll('.side-nav__dev');
  assert.deepEqual(marks.map((node) => node.textContent), ['Бета', 'Бета'], 'метка только у беты');
  const rollout = host.querySelectorAll('.side-nav__link').find((node) => node.dataset.page === 'rollout');
  assert.ok(rollout.classList.contains('side-nav__link--beta'));
  assert.match(rollout.dataset.navHint, /^Сравнение клиентов раскатки.+\. Бета: раздел в разработке/);
  assert.equal(resolvePage('rollout'), 'rollout', 'прямая ссылка на бету открывается у продакта');
  assert.equal(resolvePage('roles2'), 'roles2');
  assert.equal(resolvePage('digest'), 'voc', 'прямая ссылка ?page=digest — главная');
  assert.equal(resolvePage('roles'), 'roles', 'positive control: страница в проде открывается');
});

test('FT-3 режим разработчика: видно всё, у страницы «в разработке» — метка', () => {
  reset();
  mode.setDeveloperAllowed(true);
  const { host, pages } = navPages();
  assert.deepEqual(pages, ['voc', 'analyst', 'roles', 'roles2', 'rollout', 'features', 'digest', 'incidents']);
  const digest = host.querySelectorAll('.side-nav__link').find((node) => node.dataset.page === 'digest');
  assert.ok(digest.classList.contains('side-nav__link--dev'));
  assert.equal(digest.querySelector('.tag').textContent, 'В разработке');
  assert.equal(host.querySelectorAll('.side-nav__dev').length, 5, 'метка только у непроверенного');
  assert.equal(resolvePage('digest'), 'digest', 'прямая ссылка открывает страницу');
  assert.equal(host.querySelector('[data-action="view-mode"]').textContent, 'Смотреть как продакт');
});

test('FT-4 «Смотреть как продакт» показывает версию продакта и возвращает режим; выбор помнится', () => {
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
  assert.deepEqual(pages, ['voc', 'analyst', 'roles', 'roles2', 'rollout'], 'как у продакта');
  assert.equal(resolvePage('digest'), 'voc');
  const back = host.querySelector('[data-action="view-mode"]');
  assert.equal(back.querySelector('.side-nav__label').textContent, 'Режим разработчика');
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
