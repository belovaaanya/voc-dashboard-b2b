/** «Раскатки» без пинов в данных: список загружается, пины добавляет приложение — docs/blocks-rollout.md. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';

installFakeDocument();
const storage = new Map();
globalThis.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) };
let reloads = 0;
globalThis.location = { hostname: '127.0.0.1', search: '', reload: () => { reloads += 1; } };
const answers = [];
const posts = [];
globalThis.fetch = async (url, { method } = {}) => {
  if (url === 'api/app') return { ok: true, status: 200, json: async () => ({ version: '1.0.0' }) };
  posts.push([method, url]);
  const { status, body } = answers.shift();
  return { ok: status === 200, status, json: async () => body };
};

const { createBlock } = await import('../site/js/shell/block.js');
const { renderRollout } = await import('../site/js/blocks/rollout.js');
const settle = () => new Promise((resolve) => { setTimeout(resolve, 5); });
const textOf = (node) => node.textContent.replace(/\s+/g, ' ');

test('данные собраны без пинов: приложение достаёт их само, форма доступна и не теряется; отказ назван', async () => {
  let state = { page: 'rollout', filters: {}, local: {} };
  const block = createBlock({ id: 'rollout', title: 'Раскатки' });
  const render = (pins = { status: 'ready', data: null }) => renderRollout(block, { state, slice: [], pins, requestPins() {}, setState: (next) => { state = next; } });
  render({ status: 'error', data: null, error: 'HTTP 404' });
  assert.ok(block.element.querySelector('[data-action="rollout-file"]'), 'ошибка пинов данных не прячет загрузку списка');
  answers.push({ status: 422, body: { errors: [{ code: 'no-pins', hint: 'В файлах нет пинов.' }] } });
  render();
  await settle();
  assert.deepEqual(posts, [['POST', 'api/data/pins']], 'началось, пока форма открыта');

  const [name, date, area] = block.element.querySelectorAll('.rollout-form__input');
  name.value = 'Лента';
  date.value = '2026-05-02';
  area.value = '1\n2';
  block.element.querySelector('.rollout-form').listeners.submit[0]({ preventDefault() {} });
  render();
  assert.match(textOf(block.element), /Не удалось достать пины.*В файлах нет пинов/);

  answers.push({ status: 200, body: { sheets: [] } });
  block.element.querySelector('.rollout__notice').querySelector('.rollout__button').dispatch('click');
  render();
  assert.match(textOf(block.element), /Готовим данные/, 'перерисовка не сбрасывает сборку');
  block.element.querySelector('[data-action="rollout-new"]').dispatch('click');
  await settle();
  assert.equal(reloads, 0, 'открытая форма не стёрта');
  block.element.querySelector('[data-action="rollout-cancel"]').dispatch('click');
  assert.equal(reloads, 1, 'форма закрыта — страница открывается с пинами');
  assert.equal(posts.length, 2);
});
