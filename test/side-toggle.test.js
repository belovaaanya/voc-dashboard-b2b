/** Кнопка боковой колонки (components/side-toggle.js): календарь событий и лента отзывов. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { sideToggle } from '../site/js/components/side-toggle.js';

installFakeDocument();

const setup = (startHidden = false) => {
  const host = document.createElement('div');
  const panel = document.createElement('section');
  const calls = [];
  let hidden = startHidden;
  const button = sideToggle({
    label: 'События', controls: 'rail-main', host, panel, hostClass: 'group-row--no-rail',
    isHidden: () => hidden,
    onToggle: () => { hidden = !hidden; calls.push('toggle'); },
    around: (change) => { calls.push('before'); change(); calls.push('after'); },
  });
  return { host, panel, button, calls };
};

test('ST-1 колонка спрятана с начала: свёрнутый вид контейнера и скрытая панель — сразу', () => {
  const { host, panel, button } = setup(true);
  assert.ok(host.classList.contains('side-toggle-host--collapsed'));
  assert.ok(host.classList.contains('group-row--no-rail'));
  assert.equal(panel.hidden, true);
  assert.equal(button.attributes['aria-expanded'], 'false');
});

test('ST-2 нажатие переключает контейнер и панель внутри around', () => {
  const { host, panel, button, calls } = setup(false);
  assert.equal(panel.hidden, false);
  button.click();
  assert.deepEqual(calls, ['before', 'toggle', 'after']);
  assert.ok(host.classList.contains('side-toggle-host--collapsed'));
  assert.ok(host.classList.contains('group-row--no-rail'));
  assert.equal(panel.hidden, true);
  button.click();
  assert.equal(host.classList.contains('side-toggle-host--collapsed'), false);
  assert.equal(panel.hidden, false);
  assert.equal(button.attributes['aria-expanded'], 'true');
});
