/** J-181: пункты бокового меню — ссылки со срезом, фокус переживает перерисовку, без обработчика ссылка переходит сама. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';

const document = installFakeDocument();
const { pageHref, renderSideNav } = await import('../site/js/shell/side-nav.js');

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
