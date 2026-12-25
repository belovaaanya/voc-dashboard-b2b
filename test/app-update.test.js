/** «Доступна версия …» над шапкой: плашка появляется с новым релизом и проводит через установку, отказ и перезапуск. */

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeElement, installFakeDocument } from './fake-dom.js';

installFakeDocument();
document.body = new FakeElement('body');
globalThis.location = { hostname: '127.0.0.1' };
mock.timers.enable({ apis: ['setTimeout'] });

const settled = () => new Promise((resolve) => setImmediate(resolve));
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });

let copy = 0;
async function openPage({ available = { version: '9.9.0' }, install = () => new Promise(() => {}) } = {}) {
  const app = { version: '1.0.0', available };
  globalThis.fetch = async (url) => (url === 'api/app' ? reply(200, app) : install());
  copy += 1;
  const { appUpdateControl } = await import(`../site/js/shell/app-update.js?page=${copy}`);
  const bar = appUpdateControl();
  await settled();
  const button = bar.querySelector('.notice-bar__action');
  const pressInstall = async () => {
    button.dispatch('click');
    await settled();
  };
  return { app, bar, button, pressInstall, text: () => bar.querySelector('.notice-bar__text').textContent };
}

const refusal = (code, hint) => () => Promise.resolve(reply(422, { errors: [{ code, hint }] }));

test('новая версия: стеклянная плашка с номером и кнопкой «Обновить»', async () => {
  const { bar, button, text } = await openPage();
  assert.equal(bar.hidden, false);
  assert.ok(bar.classList.contains('glass'));
  assert.equal(bar.getAttribute('role'), 'status');
  assert.equal(text(), 'Доступна версия 9.9.0');
  assert.equal(button.textContent, 'Обновить');
});

test('новой версии нет — плашка скрыта, пока опрос её не найдёт', async () => {
  const { app, bar } = await openPage({ available: null });
  assert.equal(bar.hidden, true);
  app.available = { version: '9.9.0' };
  mock.timers.tick(5_000);
  await settled();
  assert.equal(bar.hidden, false);
});

test('установка идёт: текст объясняет ожидание, второй раз кнопку не нажать', async () => {
  const { button, pressInstall, text } = await openPage();
  await pressInstall();
  assert.match(text(), /^Скачиваем обновление/);
  assert.equal(button.disabled, true);
});

test('отказ: причина в плашке, обновление можно повторить', async () => {
  const { button, pressInstall, text } = await openPage({ install: refusal('permission', 'Нет прав на замену.') });
  await pressInstall();
  assert.equal(text(), 'Нет прав на замену.');
  assert.equal(button.disabled, false);
  assert.ok(!button.hidden);
});

test('версия установлена, но не перезапустилась: кнопки «Обновить» больше нет', async () => {
  const { button, pressInstall, text } = await openPage({ install: refusal('restart', 'Закройте и снова откройте приложение.') });
  await pressInstall();
  assert.equal(text(), 'Закройте и снова откройте приложение.');
  assert.equal(button.hidden, true);
});
