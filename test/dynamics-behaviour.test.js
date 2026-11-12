/**
 * Сцена графика (E-07): график рисуется по размеру сцены сразу, при его смене и после
 * загрузки шрифта, которым мерены подписи; отцепленная сцена отписывается.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { observeStage } = await import('../site/js/components/stage-observer.js');

function setup(fonts) {
  const observers = [];
  globalThis.ResizeObserver = class {
    constructor(callback) {
      Object.assign(this, { callback, disconnected: false });
      observers.push(this);
    }

    observe() {}

    disconnect() { this.disconnected = true; }
  };
  globalThis.document = { fonts };
  const stage = { clientWidth: 800, clientHeight: 222, isConnected: true };
  const sizes = [];
  observeStage(stage, (size) => sizes.push(`${size.width}x${size.height}`));
  return { observer: observers[0], stage, sizes };
}

test('observeStage рисует сразу, пропускает тот же размер и пустую сцену, перерисовывает новый размер', () => {
  const { observer, stage, sizes } = setup({ status: 'loaded' });
  observer.callback();
  stage.clientWidth = 0;
  observer.callback();
  stage.clientWidth = 600;
  observer.callback();
  assert.deepEqual(sizes, ['800x222', '600x222']);
});

test('observeStage отписывается от отцепленной сцены и больше не рисует', () => {
  const { observer, stage, sizes } = setup({ status: 'loaded' });
  stage.isConnected = false;
  stage.clientWidth = 600;
  observer.callback();
  assert.deepEqual([sizes, observer.disconnected], [['800x222'], true]);
});

test('observeStage перерисовывает тот же размер после загрузки шрифта, которым мерены подписи', async () => {
  let loaded;
  const { sizes } = setup({ status: 'loading', ready: new Promise((resolve) => { loaded = resolve; }) });
  loaded();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sizes, ['800x222', '800x222']);
});
