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
