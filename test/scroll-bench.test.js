/* Замер прокрутки: разбор аргументов и сводка trace без Chrome — docs/ui-shell.md#скорость */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, summarizeFrames, summarizeTrace } from '../tools/scroll_bench.mjs';

test('аргументы: страницы, темы и числа проверяются', () => {
  assert.deepEqual(parseArgs(['--page', 'voc,digest', '--theme', 'light', '--runs', '3']).pages, ['voc', 'digest']);
  assert.throws(() => parseArgs(['--page', 'nope']), /страница/);
  assert.throws(() => parseArgs(['--theme', 'sepia']), /тема/);
  assert.throws(() => parseArgs(['--runs', '0']), /--runs/);
  assert.throws(() => parseArgs(['--cpu', '0']), /--cpu/);
  assert.throws(() => parseArgs(['--fast']), /Неизвестный аргумент/);
  assert.throws(() => parseArgs(['--page']), /--page: нет значения/);
  assert.deepEqual(parseArgs(['--tab', 'ДКО,ФО', '--within', '.card--verbatim']).tabs, ['ДКО', 'ФО']);
  assert.throws(() => parseArgs(['--tab']), /--tab: нет значения/);
});

test('кадры: p95 и длинные кадры — дольше полутора медианных интервалов', () => {
  const frames = summarizeFrames([...Array(18).fill(16.7), 40, 60]);
  assert.equal(frames.frameP50, 16.7);
  assert.equal(frames.frameP95, 60);
  assert.equal(frames.longFrames, 2);
});

const thread = (pid, tid, name) => ({ ph: 'M', name: 'thread_name', pid, tid, args: { name } });
const slice = (pid, tid, name, ms) => ({ ph: 'X', name, pid, tid, dur: ms * 1000 });

test('trace: Paint и долгие задачи — в главном потоке рендерера страницы; служебный рендерер не мешает', () => {
  const events = [
    thread(1, 10, 'CrRendererMain'), thread(1, 11, 'CompositorTileWorker1'), thread(2, 20, 'CrRendererMain'), thread(4, 40, 'CrGpuMain'),
    slice(4, 40, 'GPUTask', 7),
    slice(1, 10, 'Paint', 2), slice(1, 10, 'Paint', 3), slice(1, 10, 'RunTask', 70), slice(1, 10, 'RunTask', 10),
    slice(1, 11, 'RasterTask', 4), slice(2, 20, 'Paint', 100),
    slice(1, 12, 'Paint', 9), thread(1, 12, 'Chrome_ChildIOThread'), slice(1, 10, 'Paint', 1),
  ];
  const summary = summarizeTrace(events);
  assert.equal(summary.paintCount, 3);
  assert.equal(summary.paintMs, 6);
  assert.equal(summary.rasterMs, 4);
  assert.equal(summary.gpuMs, 7);
  assert.equal(summary.longTasks, 1);
});

test('trace: прокрутка без Paint — рендерер находится по задачам, а не по перерисовкам', () => {
  const events = [
    thread(1, 10, 'CrRendererMain'), thread(2, 20, 'CrRendererMain'),
    slice(1, 10, 'RunTask', 80), slice(1, 10, 'RunTask', 5), slice(2, 20, 'RunTask', 1), slice(2, 20, 'Paint', 1),
  ];
  const summary = summarizeTrace(events);
  assert.equal(summary.paintCount, 0);
  assert.equal(summary.longTasks, 1, 'долгая задача страницы без Paint не теряется');
  assert.throws(() => summarizeTrace([thread(1, 10, 'CrRendererMain')]), /нет главного потока/);
});

test('кадры: медиана чётного числа интервалов — среднее двух средних', () => {
  assert.equal(summarizeFrames([10, 20, 30, 40]).frameP50, 25);
});
