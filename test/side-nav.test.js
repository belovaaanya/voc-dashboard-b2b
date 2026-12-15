/** J-181: пункты бокового меню — ссылки со срезом, фокус переживает перерисовку, без обработчика ссылка переходит сама. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './fake-dom.js';

const document = installFakeDocument();
const { pageHref, renderSideNav, setNavCollapsed } = await import('../site/js/shell/side-nav.js');
/* «Для продакта» и «Для аналитика» — в разработке: пункты видны в режиме разработчика */
(await import('../site/js/state/developer-mode.js')).setDeveloperAllowed(true);

const manifest = { generated_at: '2026-05-31T10:00:00Z', period: { from: '2026-01-01', to: '2026-05-31' } };
const link = (host, page) => host.querySelectorAll('.side-nav__link').find((node) => node.dataset.page === page);

test('J-181 ссылка страницы сохраняет срез из адреса и меняет только page', () => {
  assert.equal(pageHref('?channel=НИБ&from=2026-05-01&page=roles', 'digest'), `?${new URLSearchParams({ channel: 'НИБ', from: '2026-05-01', page: 'digest' })}`);
  assert.equal(pageHref('?channel=НИБ&page=voc', 'roles'), `?${new URLSearchParams({ channel: 'НИБ' })}`, '«Главная» — без page');
  assert.equal(pageHref('', 'roles'), '?');
  assert.equal(pageHref('?channel=НИБ', 'voc'), `?${new URLSearchParams({ channel: 'НИБ', page: 'voc' })}`, 'прежняя главная — со своим page');
});

test('J-181 без обработчика переход не отменяется; с обработчиком — отменяется и вызывает его', () => {
  const host = document.createElement('nav');
  renderSideNav(host, null);
  assert.equal(link(host, 'roles').dispatch('click', { button: 0 }).defaultPrevented, false, 'меню до загрузки данных — обычная ссылка');
  const pages = [];
  renderSideNav(host, { manifest, source: 'export', rowsInSlice: 1, page: 'voc', onNavigate: (page) => pages.push(page) });
  assert.equal(link(host, 'roles').dispatch('click', { button: 0 }).defaultPrevented, true, 'positive control');
  assert.deepEqual(pages, ['roles']);
});

test('J-181 фокус на пункте страницы переживает перерисовку меню', () => {
  const host = document.createElement('nav');
  document.body.append(host);
  const context = { manifest, source: 'export', rowsInSlice: 1, page: 'voc', onNavigate() {} };
  renderSideNav(host, context);
  link(host, 'roles').focus();
  renderSideNav(host, { ...context, page: 'roles' });
  assert.equal(document.activeElement, link(host, 'roles'));
});

test('J-192 кнопка сворачивания — последний пункт низа меню в обоих состояниях, подпись меняется по состоянию', () => {
  /* Состояние меню живёт в data-nav корня документа: у фейкового документа корня нет — подставляем */
  document.documentElement ??= document.createElement('html');
  const host = document.createElement('nav');
  document.body.append(host);
  const context = { manifest, source: 'export', rowsInSlice: 1, page: 'voc', onNavigate() {} };
  renderSideNav(host, context);
  const toggle = () => host.querySelector('[data-action="nav-toggle"]');
  const foot = () => host.querySelector('.side-nav__foot');
  const state = () => ({ last: foot().lastElementChild === toggle(), inBrand: host.querySelector('.side-nav__brand').contains(toggle()), label: toggle().getAttribute('aria-label') });
  const first = state();
  toggle().dispatch('click', { button: 0 });
  const second = state();
  assert.deepEqual([first.last, first.inBrand, second.last, second.inBrand], [true, false, true, false]);
  assert.notEqual(first.label, second.label, 'positive control: клик меняет состояние');
  assert.deepEqual(new Set([first.label, second.label]), new Set(['Свернуть меню', 'Развернуть меню']));
  renderSideNav(host, null);
  assert.equal(foot().lastElementChild, toggle(), 'до загрузки данных кнопка тоже внизу');
});

test('пункт «Для аналитика» — ссылка на ту же главную в режиме аналитика, срез сохраняется', async () => {
  const { readFileSync } = await import('node:fs');
  const host = document.createElement('nav');
  renderSideNav(host, { manifest, source: 'export', rowsInSlice: 1, page: 'analyst', onNavigate() {} });
  const analyst = link(host, 'analyst');
  assert.ok(analyst, 'positive control: пункт есть');
  assert.equal(analyst.getAttribute('aria-current'), 'page');
  assert.equal(link(host, 'voc').getAttribute('aria-current'), null, 'главная не отмечена в режиме аналитика');
  assert.equal(pageHref('?channel=НИБ&segment=ММБ', 'analyst'), `?${new URLSearchParams({ channel: 'НИБ', segment: 'ММБ', page: 'analyst' })}`);
  const main = readFileSync(new URL('../site/js/main.js', import.meta.url), 'utf8');
  assert.match(main, /analyst: state\.page === ANALYST_PAGE/, 'блоки получают флаг режима в контексте');
  assert.match(main, /const view = viewOf\(state\.page\);/, 'вид и блоки — главной');
});

test('«Главная» — обычный пункт со значком-домиком, у страницы роли — портрет; пояснение пункта — подсказкой в обоих состояниях', () => {
  document.documentElement ??= document.createElement('html');
  const host = document.createElement('nav');
  renderSideNav(host, { manifest, source: 'export', rowsInSlice: 1, page: 'voc', onNavigate() {} });
  const home = link(host, 'roles');
  assert.equal(home.querySelector('.side-nav__label').textContent, 'Главная');
  assert.equal(link(host, 'voc').querySelector('.side-nav__label').textContent, 'Для продакта', 'прежняя главная названа своим заголовком');
  assert.equal(home.querySelector('.side-nav__version'), null, 'значка «1.0» больше нет');
  assert.ok(home.querySelector('svg.side-nav__icon'), 'positive control: значок — иконка, как у остальных пунктов');
  const role = link(host, 'role-accountant');
  assert.match(role.querySelector('.side-nav__icon').querySelector('img').src, /buhgalter/, 'на месте иконки — портрет роли');
  const titleIn = (collapsed) => {
    setNavCollapsed(collapsed);
    renderSideNav(host, { manifest, source: 'export', rowsInSlice: 1, page: 'voc', onNavigate() {} });
    return ['role-accountant', 'roles'].map((page) => link(host, page).title);
  };
  const [roleOpen, homeOpen] = titleIn(false);
  const [roleCollapsed, homeCollapsed] = titleIn(true);
  assert.ok(!roleOpen, 'имя роли видно — подсказка его не повторяет');
  assert.equal(roleCollapsed, 'Бухгалтер', 'в свёрнутом меню подписи нет — имя подсказкой');
  assert.match(homeOpen, /^VOC ролей канала/, 'positive control: пояснение с новым — в обоих состояниях');
  assert.match(homeCollapsed, /^Главная — VOC ролей канала/);
});

test('подписи низа меню короткие: «Поделиться» с подтверждением «Скопировано», «Справка» с полным заголовком popover', async () => {
  const host = document.createElement('nav');
  renderSideNav(host, { manifest, source: 'export', rowsInSlice: 1, page: 'roles', onNavigate() {} });
  const share = host.querySelector('[data-action="copy-link"]');
  assert.equal(share.querySelector('.side-nav__label').textContent, 'Поделиться');
  assert.ok(share.getAttribute('aria-label').startsWith('Поделиться'), 'подпись — начало доступного имени');
  const help = host.querySelector('[data-action="methodology"]');
  assert.equal(help.querySelector('.side-nav__label').textContent, 'Справка');
  assert.match(host.querySelector('#method-popover').textContent, /^Как считаются данные/);
});

test('меню по умолчанию свёрнуто; браузер помнит только раскрытое (решение 10.12, отменяет встречу 9.12)', () => {
  const html = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
  const early = html.match(/<script>try \{ if \(localStorage\.getItem\('voc\.nav'\)[^<]*<\/script>/)?.[0];
  assert.ok(early, 'positive control: ранний скрипт меню на месте');
  assert.match(early, /!== 'expanded'\) document\.documentElement\.dataset\.nav = 'collapsed'/);
  assert.match(early, /catch \(error\) \{ document\.documentElement\.dataset\.nav = 'collapsed'/, 'без хранилища меню свёрнуто');
  const stored = new Map();
  globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) };
  document.documentElement ??= document.createElement('html');
  setNavCollapsed(false);
  assert.equal(stored.get('voc.nav'), 'expanded');
  setNavCollapsed(true);
  assert.equal(stored.has('voc.nav'), false, 'свёрнутое — состояние по умолчанию, его не запоминаем');
  delete globalThis.localStorage;
});

test('прокрутка списка пунктов переживает перерисовку меню: смена среза не отбрасывает его к началу', () => {
  const host = document.createElement('nav');
  const context = { manifest, source: 'export', rowsInSlice: 1, page: 'voc', onNavigate() {} };
  renderSideNav(host, context);
  host.querySelector('.side-nav__list').scrollTop = 120;
  renderSideNav(host, { ...context, rowsInSlice: 2 });
  assert.equal(host.querySelector('.side-nav__list').scrollTop, 120);
});
