/* Замер протягивания таймлайна: разбор аргументов без Chrome — docs/ui-shell.md#скорость */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs } from '../tools/timeline_bench.mjs';

test('аргументы: темы и числа проверяются', () => {
  assert.deepEqual(parseArgs([]).themes, ['dark']);
  assert.equal(parseArgs([]).cpu, 4, 'по умолчанию — слабый ноутбук');
  assert.deepEqual(parseArgs(['--theme', 'dark,light', '--steps', '60']).themes, ['dark', 'light']);
  assert.equal(parseArgs(['--steps', '60']).steps, 60);
  assert.throws(() => parseArgs(['--theme', 'sepia']), /тема/);
  assert.throws(() => parseArgs(['--runs', '0']), /--runs/);
  assert.throws(() => parseArgs(['--fast']), /Неизвестный аргумент/);
  assert.throws(() => parseArgs(['--cpu']), /--cpu: нет значения/);
});
