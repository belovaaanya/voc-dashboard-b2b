/** J-181: пункты бокового меню — ссылки со срезом, фокус переживает перерисовку, без обработчика ссылка переходит сама. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';

const document = installFakeDocument();
const { pageHref, renderSideNav, setNavCollapsed } = await import('../site/js/shell/side-nav.js');

const manifest = { generated_at: '2026-05-31T10:00:00Z', period: { from: '2026-01-01', to: '2026-05-31' } };
const link = (host, page) => host.querySelectorAll('.side-nav__link').find((node) => node.dataset.page === page);

test('J-181 ссылка страницы сохраняет срез из адреса и меняет только page', () => {
  assert.equal(pageHref('?channel=НИБ&from=2026-05-01&page=roles', 'digest'), `?${new URLSearchParams({ channel: 'НИБ', from: '2026-05-01', page: 'digest' })}`);
  assert.equal(pageHref('?channel=НИБ&page=roles', 'voc'), `?${new URLSearchParams({ channel: 'НИБ' })}`, 'главная — без page');
  assert.equal(pageHref('', 'voc'), '?');
});

test('J-181 без обработчика переход не отменяется; с обработчиком — отменяется и вызывает его', () => {
  const host = document.createElement('nav');
  renderSideNav(host, null);
  assert.equal(link(host, 'digest').dispatch('click', { button: 0 }).defaultPrevented, false, 'меню до загрузки данных — обычная ссылка');
  const pages = [];
  renderSideNav(host, { manifest, source: 'export', rowsInSlice: 1, page: 'voc', onNavigate: (page) => pages.push(page) });
  assert.equal(link(host, 'digest').dispatch('click', { button: 0 }).defaultPrevented, true, 'positive control');
  assert.deepEqual(pages, ['digest']);
});

test('J-181 фокус на пункте страницы переживает перерисовку меню', () => {
  const host = document.createElement('nav');
  document.body.append(host);
  const context = { manifest, source: 'export', rowsInSlice: 1, page: 'voc', onNavigate() {} };
  renderSideNav(host, context);
  link(host, 'digest').focus();
  renderSideNav(host, { ...context, page: 'digest' });
  assert.equal(document.activeElement, link(host, 'digest'));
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

test('«Главная» — обычный пункт со значком-домиком; «Для аналитика» поясняет отличие подсказкой в обоих состояниях', () => {
  document.documentElement ??= document.createElement('html');
  const host = document.createElement('nav');
  renderSideNav(host, { manifest, source: 'export', rowsInSlice: 1, page: 'voc', onNavigate() {} });
  const home = link(host, 'voc');
  assert.equal(home.querySelector('.side-nav__label').textContent, 'Главная');
  assert.equal(home.querySelector('.side-nav__version'), null, 'значка «1.0» больше нет');
  assert.ok(home.querySelector('svg.side-nav__icon'), 'positive control: значок — иконка, как у остальных пунктов');
  const titleIn = (collapsed) => {
    setNavCollapsed(collapsed);
    renderSideNav(host, { manifest, source: 'export', rowsInSlice: 1, page: 'voc', onNavigate() {} });
    return link(host, 'analyst').title;
  };
  const expanded = titleIn(false);
  const collapsed = titleIn(true);
  assert.match(expanded, /продвинутыми режимами/);
  assert.match(collapsed, /^Для аналитика — .*продвинутыми режимами/);
  assert.notEqual(expanded, collapsed, 'positive control: подсказка следует за состоянием меню');
});
