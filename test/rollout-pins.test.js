/** «Сравнение выборок» без пинов в данных: список загружается, пины добавляет приложение — docs/blocks-rollout.md. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';

installFakeDocument();
const storage = new Map();
globalThis.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) };
globalThis.location = { hostname: '127.0.0.1', search: '' };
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

test('данные собраны без пинов: приложение достаёт их само, отказ назван; форма живёт с новым периодом', async () => {
  let state = { page: 'rollout', filters: {}, local: {}, from: '2026-05-01' };
  let pins = { status: 'error', data: null, error: 'HTTP 404' };
  const requests = [];
  const block = createBlock({ id: 'rollout', title: 'Сравнение выборок' });
  const render = () => renderRollout(block, { state, slice: [], pins, requestPins: (options) => requests.push(options), setState: (next) => { state = next; } });
  render();
  assert.ok(block.element.querySelector('[data-action="rollout-file"]'), 'ошибка пинов данных не прячет загрузку списка');
  pins = { status: 'ready', data: null };
  answers.push({ status: 422, body: { errors: [{ code: 'no-pins', hint: 'В файлах нет пинов.' }] } });
  render();
  await settle();
  assert.deepEqual(posts, [['POST', 'api/data/pins']], 'началось, пока форма открыта');

  const [name, date, area] = block.element.querySelectorAll('.rollout-form__input');
  name.value = 'Лента';
  date.value = '2026-05-02';
  area.value = '1\n2';
  globalThis.document.body.append(block.element);
  state = { ...state, from: '2026-04-01' };
  render();
  block.element.querySelector('.rollout-form').listeners.submit[0]({ preventDefault() {} });
  assert.equal(state.from, '2026-04-01', 'период, сменённый при открытой форме, не откатился');
  render();
  assert.match(textOf(block.element), /Не удалось достать пины.*В файлах нет пинов/);

  answers.push({ status: 200, body: { sheets: [] } });
  block.element.querySelector('.rollout__notice').querySelector('.rollout__button').dispatch('click');
  render();
  assert.match(textOf(block.element), /Готовим данные/, 'перерисовка не сбрасывает подготовку');
  block.element.querySelector('[data-action="rollout-new"]').dispatch('click');
  await settle();
  assert.deepEqual(requests, [{ fresh: true }], 'файл пинов берётся по новому манифесту');
  pins = { status: 'ready', data: { items: { a: ['1', null] } } };
  render();
  block.element.querySelector('[data-action="rollout-cancel"]').dispatch('click');
  assert.match(textOf(block.element), /ставили оценки за всё время — 1/, 'отмена формы показывает уже готовые пины');
});
