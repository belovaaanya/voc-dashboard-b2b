/** Ссылка на срез — пункт бокового меню на каждой странице: строка действий над панелью сдвигала панель вниз. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeElement, installFakeDocument } from './fake-dom.js';

installFakeDocument();
const { renderHeader } = await import('../site/js/shell/header.js');
const { copyLinkControl, renderSideNav } = await import('../site/js/shell/side-nav.js');

const period = { from: '2026-05-01', to: '2026-05-31' };
const manifest = { period, generated_at: '2026-06-01T00:00:00Z' };

function header(comparedTo, slim = false) {
  const host = new FakeElement('div');
  renderHeader(host, {
    channels: ['АБМ'], dimensions: [], state: { channel: 'АБМ', filters: {} }, period, label: (_d, k) => k, reference: {},
    manifest, source: 'data', rowsInSlice: 2, comparedTo, slim,
    onChannelChange() {}, onPeriodChange() {}, onFilterChange() {},
  });
  return host;
}

test('ссылка на срез — в меню на каждой странице со срезом (у дайджеста среза нет), в шапке её нет', () => {
  for (const page of ['voc', 'analyst', 'roles']) {
    const nav = new FakeElement('nav');
    renderSideNav(nav, { manifest, source: 'data', rowsInSlice: 2, page });
    const link = nav.querySelector('[data-action="copy-link"]');
    assert.ok(link, `${page}: ссылка в меню`);
    assert.ok(nav.querySelector('.side-nav__foot').contains(link), `${page}: внизу меню, рядом с данными и методикой`);
  }
  assert.ok(header({ from: '2026-04-01', to: '2026-04-30' }).querySelector('.shell-head__bar'), 'positive control: шапка отрисована');
  assert.equal(header({ from: '2026-04-01', to: '2026-04-30' }).querySelector('[data-action="copy-link"]'), null);
  assert.equal(header(null, true).querySelector('[data-action="copy-link"]'), null);
});

test('J-200 без базы дельт строки под шапкой нет; на странице ролей нет базы (J-168)', () => {
  assert.equal(header(null).querySelector('.shell-head__meta'), null);
  assert.ok(header({ from: '2026-04-01', to: '2026-04-30' }).querySelector('.shell-head__meta'), 'positive control: с базой строка есть');
  assert.equal(header({ from: '2026-04-01', to: '2026-04-30' }, true).querySelector('.shell-head__meta'), null);
});

test('пункт «Поделиться»: видимая подпись — начало имени, итог — в подписи, имени и смене иконки', async () => {
  const copied = [];
  globalThis.location ??= { href: 'https://example.test/?channel=АБМ' };
  const item = copyLinkControl(async (value) => { copied.push(value); });
  const button = item.querySelector('[data-action="copy-link"]');
  const caption = () => button.querySelector('.side-nav__label');
  assert.equal(button.getAttribute('aria-label'), 'Поделиться: скопировать ссылку на срез');
  assert.equal(caption().textContent, 'Поделиться');
  assert.ok(button.getAttribute('aria-label').startsWith(caption().textContent), 'видимая подпись — начало доступного имени');
  assert.equal(button.dataset.navTitle, 'Поделиться: скопировать ссылку на срез', 'в свёрнутом меню — подсказкой');
  assert.ok(!button.title, 'подсказку ставит только свёрнутое меню: подпись видна');
  /* У фейкового DOM SVG без селекторов: иконка — первый ребёнок кнопки, её контур — первый ребёнок иконки */
  const pathOf = () => button.firstElementChild?.firstElementChild?.getAttribute('d');
  const before = pathOf();
  assert.ok(before, 'positive control: контур иконки читается');
  button.dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(copied.length, 1, 'positive control: копирование вызвано');
  assert.notEqual(pathOf(), before, 'после копирования иконка другая');
  assert.equal(button.getAttribute('aria-label'), 'Скопировано');
  assert.equal(caption().textContent, 'Скопировано');
});

test('заголовок страницы — h1 над фильтрами на каждой странице, база дельт — под ними (просьба 10.12)', () => {
  const render = (pageTitle, comparedTo = { from: '2026-04-01', to: '2026-04-30' }) => {
    const host = new FakeElement('div');
    renderHeader(host, {
      channels: ['АБМ'], dimensions: [], state: { channel: 'АБМ', filters: {} }, period, label: (_d, k) => k, reference: {},
      manifest, source: 'data', rowsInSlice: 2, comparedTo, pageTitle,
      onChannelChange() {}, onPeriodChange() {}, onFilterChange() {},
    });
    return host;
  };
  const rows = (host) => [...host.querySelector('.shell-head').children].map((node) => node.attributes.class);
  const home = render({ text: 'Главная' });
  assert.deepEqual(rows(home), ['shell-head__top', 'shell-head__row', 'shell-head__meta'], 'заголовок, фильтры, база дельт');
  const h1 = home.querySelector('.shell-head__top').querySelector('.shell-head__title');
  assert.equal(h1?.textContent, 'Главная');
  assert.equal(h1.tagName.toLowerCase(), 'h1');
  assert.ok(home.querySelector('.shell-head__meta').querySelector('.shell-head__compared'), 'positive control: база дельт есть');
  const digest = render({ text: 'VOC-дайджест' }, null);
  assert.deepEqual(rows(digest), ['shell-head__top', 'shell-head__row'], 'без базы строки под фильтрами нет');
  assert.equal(digest.querySelector('.shell-head__title').textContent, 'VOC-дайджест', 'заголовок виден на любой странице');
  assert.equal(digest.querySelector('.shell-head__top').querySelector('.visually-hidden'), null);
  assert.equal(render(null).querySelector('.shell-head__title'), null, 'positive control: без заголовка h1 нет');
});

test('строка заголовка — в слоте над закреплённой шапкой, база дельт — в слоте под ней; в шапке только фильтры', () => {
  const render = (pageTitle, comparedTo = { from: '2026-04-01', to: '2026-04-30' }) => {
    const host = new FakeElement('div');
    const titleHost = new FakeElement('div');
    const metaHost = new FakeElement('div');
    renderHeader(host, {
      channels: ['АБМ'], dimensions: [], state: { channel: 'АБМ', filters: {} }, period, label: (_d, k) => k, reference: {},
      manifest, source: 'data', rowsInSlice: 2, comparedTo, pageTitle, titleHost, metaHost,
      onChannelChange() {}, onPeriodChange() {}, onFilterChange() {},
    });
    return { host, titleHost, metaHost };
  };
  const product = render({ text: 'Для продакта' });
  assert.deepEqual([...product.host.querySelector('.shell-head').children].map((node) => node.attributes.class), ['shell-head__row'], 'закреплена только строка фильтров');
  assert.equal(product.titleHost.querySelector('.shell-head__title').textContent, 'Для продакта');
  assert.ok(product.titleHost.querySelector('.theme-toggle'), 'тема — в строке заголовка');
  assert.ok(product.metaHost.querySelector('.shell-head__compared'));
  assert.equal(product.metaHost.hidden, false);
  const digest = render({ text: 'VOC-дайджест' }, null);
  assert.equal(digest.titleHost.querySelector('.shell-head__title').textContent, 'VOC-дайджест', 'заголовок — и без базы дельт');
  assert.equal(digest.metaHost.hidden, true, 'пустой слот не занимает места');
});
