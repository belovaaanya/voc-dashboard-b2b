/** Ссылка на срез — в строке управления шапки справа, а не под фильтрами у карточек метрик; строка базы дельт — без неё. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeElement, installFakeDocument } from './fake-dom.js';

installFakeDocument();
const { renderHeader } = await import('../site/js/shell/header.js');

function header(comparedTo, slim = false) {
  const host = new FakeElement('div');
  const period = { from: '2026-05-01', to: '2026-05-31' };
  renderHeader(host, {
    channels: ['АБМ'], dimensions: [], state: { channel: 'АБМ', filters: {} }, period, label: (_d, k) => k, reference: {},
    manifest: { period, generated_at: '2026-06-01T00:00:00Z' }, source: 'data', rowsInSlice: 2, comparedTo, slim,
    onChannelChange() {}, onPeriodChange() {}, onFilterChange() {},
  });
  return host;
}

test('J-200 ссылка на срез — в строке шапки перед темой, в строке базы дельт её нет', () => {
  const host = header({ from: '2026-04-01', to: '2026-04-30' });
  const bar = host.querySelector('.shell-head__bar');
  const link = host.querySelector('[data-action="copy-link"]');
  assert.ok(link, 'positive control: кнопка есть');
  assert.ok(bar.contains(link), 'кнопка — в строке шапки');
  assert.equal(host.querySelector('.shell-head__meta').contains(link), false, 'не у карточек метрик');
  const items = [...bar.children];
  const linkIndex = items.findIndex((node) => node.contains(link));
  const themeIndex = items.findIndex((node) => node.classList.contains('theme-toggle'));
  assert.ok(linkIndex >= 0 && linkIndex < themeIndex, 'перед переключателем темы');
});

test('J-200 без базы дельт строки под шапкой нет; на странице ролей нет ни ссылки, ни базы (J-168)', () => {
  assert.equal(header(null).querySelector('.shell-head__meta'), null);
  assert.ok(header(null).querySelector('[data-action="copy-link"]'), 'positive control: без базы ссылка остаётся');
  const slim = header({ from: '2026-04-01', to: '2026-04-30' }, true);
  assert.equal(slim.querySelector('[data-action="copy-link"]'), null);
  assert.equal(slim.querySelector('.shell-head__meta'), null);
});

test('J-203 ссылка на срез — кнопка-иконка: действие в имени и подсказке, итог — сменой иконки', async () => {
  const copied = [];
  const { copyLinkControl } = await import('../site/js/shell/header.js');
  globalThis.location ??= { href: 'https://example.test/?channel=АБМ' };
  const item = copyLinkControl(async (value) => { copied.push(value); });
  const button = item.querySelector('[data-action="copy-link"]');
  assert.equal(button.getAttribute('aria-label'), 'Скопировать ссылку на срез');
  assert.equal(button.title, 'Скопировать ссылку на срез');
  assert.equal(button.textContent, '', 'видимой подписи нет — место отдано фильтрам');
  /* У фейкового DOM SVG без селекторов: иконка — первый ребёнок кнопки, её контур — первый ребёнок иконки */
  const pathOf = () => button.firstElementChild?.firstElementChild?.getAttribute('d');
  const before = pathOf();
  assert.ok(before, 'positive control: контур иконки читается');
  button.dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(copied.length, 1, 'positive control: копирование вызвано');
  assert.notEqual(pathOf(), before, 'после копирования иконка другая');
  assert.equal(button.getAttribute('aria-label'), 'Скопировано');
});

test('со строкой действий над панелью ссылка на срез — в ней, а не в строке шапки', () => {
  const toolbar = new FakeElement('div');
  const host = new FakeElement('div');
  const period = { from: '2026-05-01', to: '2026-05-31' };
  const context = {
    channels: ['АБМ'], dimensions: [], state: { channel: 'АБМ', filters: {} }, period, label: (_d, k) => k, reference: {},
    manifest: { period, generated_at: '2026-06-01T00:00:00Z' }, source: 'data', rowsInSlice: 2, toolbar,
    onChannelChange() {}, onPeriodChange() {}, onFilterChange() {},
  };
  renderHeader(host, context);
  assert.ok(toolbar.querySelector('[data-action="copy-link"]'), 'ссылка — в строке действий');
  assert.equal(host.querySelector('[data-action="copy-link"]'), null, 'positive control: в шапке её нет');
  renderHeader(host, { ...context, slim: true });
  assert.equal(toolbar.children.length, 0, 'на странице ролей строка действий пуста (J-168)');
});
