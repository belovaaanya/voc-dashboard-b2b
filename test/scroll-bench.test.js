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
});

test('кадры: p95 и длинные кадры — дольше полутора медианных интервалов', () => {
  const frames = summarizeFrames([...Array(18).fill(16.7), 40, 60]);
  assert.equal(frames.frameP50, 16.7);
  assert.equal(frames.frameP95, 60);
  assert.equal(frames.longFrames, 2);
});

const thread = (pid, tid, name) => ({ ph: 'M', name: 'thread_name', pid, tid, args: { name } });
const slice = (pid, tid, name, ms) => ({ ph: 'X', name, pid, tid, dur: ms * 1000 });

test('trace: Paint и долгие задачи считаются в рендерере страницы, служебный рендерер не мешает', () => {
  const events = [
    thread(1, 10, 'CrRendererMain'), thread(1, 11, 'CompositorTileWorker1'), thread(2, 20, 'CrRendererMain'), thread(4, 40, 'CrGpuMain'),
    slice(4, 40, 'GPUTask', 7),
    slice(1, 10, 'Paint', 2), slice(1, 10, 'Paint', 3), slice(1, 10, 'RunTask', 70), slice(1, 10, 'RunTask', 10),
    slice(1, 11, 'RasterTask', 4), slice(2, 20, 'Paint', 100),
    { ph: 'b', name: 'PipelineReporter', pid: 3, args: { chrome_frame_reporter: { state: 'STATE_DROPPED' } } },
    { ph: 'b', name: 'PipelineReporter', pid: 3, args: { chrome_frame_reporter: { state: 'STATE_PRESENTED_ALL' } } },
  ];
  events.push(slice(1, 10, 'Paint', 1));
  const summary = summarizeTrace(events);
  assert.equal(summary.paintCount, 3);
  assert.equal(summary.paintMs, 6);
  assert.equal(summary.rasterMs, 4);
  assert.equal(summary.gpuMs, 7);
  assert.equal(summary.longTasks, 1);
  assert.equal(summary.framesDropped, 1);
  assert.equal(summary.framesPresented, 1);
});
