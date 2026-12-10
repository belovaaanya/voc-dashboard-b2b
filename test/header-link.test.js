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

test('заголовок страницы — h1 под фильтрами: виден у вида главной, у остальных страниц только для screen reader', () => {
  const render = (pageTitle, comparedTo = { from: '2026-04-01', to: '2026-04-30' }) => {
    const host = new FakeElement('div');
    renderHeader(host, {
      channels: ['АБМ'], dimensions: [], state: { channel: 'АБМ', filters: {} }, period, label: (_d, k) => k, reference: {},
      manifest, source: 'data', rowsInSlice: 2, comparedTo, pageTitle,
      onChannelChange() {}, onPeriodChange() {}, onFilterChange() {},
    });
    return host;
  };
  const titleOf = (host) => [...(host.querySelector('.shell-head__meta')?.children ?? [])].find((node) => node.tagName?.toLowerCase() === 'h1') ?? null;
  const home = render({ text: 'Главная', visible: true });
  const h1 = titleOf(home);
  assert.equal(h1?.textContent, 'Главная');
  assert.ok(h1.classList.contains('shell-head__title'));
  assert.ok(home.querySelector('.shell-head__meta').contains(home.querySelector('.shell-head__compared')), 'заголовок и база дельт — одна строка');
  assert.equal(titleOf(render({ text: 'Для аналитика', visible: true })).textContent, 'Для аналитика');
  const digest = render({ text: 'VOC-дайджест', visible: false }, null);
  assert.ok(titleOf(digest).classList.contains('visually-hidden'), 'первая карточка уже называет страницу');
  assert.ok(digest.querySelector('.shell-head__meta--hidden'), 'строка только со скрытым h1 места не занимает');
  assert.equal(titleOf(render(null)), null, 'positive control: без заголовка h1 нет');
});

test('J-? видимая строка заголовка — в слоте вне закреплённой шапки; скрытый h1 остаётся в шапке', () => {
  const render = (pageTitle, comparedTo = { from: '2026-04-01', to: '2026-04-30' }) => {
    const host = new FakeElement('div');
    const metaHost = new FakeElement('div');
    renderHeader(host, {
      channels: ['АБМ'], dimensions: [], state: { channel: 'АБМ', filters: {} }, period, label: (_d, k) => k, reference: {},
      manifest, source: 'data', rowsInSlice: 2, comparedTo, pageTitle, metaHost,
      onChannelChange() {}, onPeriodChange() {}, onFilterChange() {},
    });
    return { host, metaHost };
  };
  const product = render({ text: 'Для продакта', visible: true });
  assert.equal(product.host.querySelector('.shell-head__meta'), null, 'в закреплённой шапке строки нет');
  assert.ok(product.metaHost.querySelector('.shell-head__title'), 'заголовок — в слоте, прокручивается со страницей');
  assert.equal(product.metaHost.hidden, false);
  const digest = render({ text: 'VOC-дайджест', visible: false }, null);
  assert.ok(digest.host.querySelector('.shell-head__meta--hidden'), 'скрытый h1 — в шапке, для screen reader');
  assert.equal(digest.metaHost.hidden, true, 'пустой слот не занимает места');
});
