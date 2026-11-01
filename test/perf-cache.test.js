import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { complaintValues } from '../site/js/analytical-causes.js';
import { ANOMALY_TRACKS, detectAnomalies, measureEvents } from '../site/js/anomalies.js';
import { DIMENSIONS, channelDimensions } from '../site/js/dimensions.js';
import { createLabels } from '../site/js/labels.js';
import { customPeriod } from '../site/js/period.js';
import { recentCache, recentSources } from '../site/js/recent.js';
import { createSelector } from '../site/js/selection.js';
import { rating } from './helpers/ratings.js';

const fixture = (role) => {
  const manifest = JSON.parse(readFileSync('site/fixture/manifest.json', 'utf8'));
  return JSON.parse(readFileSync(`site/fixture/${manifest.files.find((file) => file.role === role).name}`, 'utf8'));
};

test('PERF-1 recentCache SHOULD reuse a key, evict the oldest and recompute an invalid entry', () => {
  const cache = recentCache(2);
  const source = {};
  let computed = 0;
  const value = (key, isValid) => cache(source, key, () => ({ key, run: (computed += 1) }), isValid);

  const first = value('a');
  assert.equal(value('a'), first);
  value('b');
  value('a');
  value('c');
  assert.equal(value('a'), first, 'недавно прочитанный ключ не вытесняется');
  assert.notEqual(value('b').run, 2, 'старейший ключ вытеснен');
  assert.notEqual(value('a', () => false), first, 'невалидная запись пересчитывается');
  assert.notEqual(cache({}, 'a', () => 'other'), first, 'другой источник — свой кэш');
});

test('PERF-2 complaint projections SHOULD be cached per row and per reference', () => {
  const row = rating({ problem: 'P1', problem_type: 'T1' });
  const plain = complaintValues(row, 'problem', null);
  assert.equal(complaintValues(row, 'problem', null), plain);
  assert.deepEqual(plain, ['P1']);
  assert.ok(Object.isFrozen(plain), 'общий результат кэша нельзя менять вызывающему');

  /* Positive control: со справочником, где P1 — «Не дозвонились», жалоба исключается (J-10) */
  const reference = { labels: { problem: { P1: 'Не дозвонились' } } };
  assert.deepEqual(complaintValues(row, 'problem', reference), []);
  assert.deepEqual(complaintValues(row, 'problem_type', reference), [], 'исключена вся разметка с этой причиной');
  assert.deepEqual(complaintValues(row, 'problem', null), ['P1']);
});

test('PERF-3 createLabels SHOULD return one function per reference object', () => {
  const reference = { labels: { segment: { MMB: 'Малый бизнес' } } };
  assert.equal(createLabels(reference), createLabels(reference));
  assert.equal(createLabels(reference)('segment', 'MMB'), 'Малый бизнес');
  assert.equal(createLabels({ labels: {} })('segment', 'MMB'), 'MMB');
  assert.equal(createLabels(null)('segment', 'MMB'), 'MMB');
});

test('PERF-4 selector SHOULD return the same arrays for the same slice and new ones for another slice', () => {
  const rows = [
    rating({ appeal_date: '2026-05-05', segment: 'ММБ' }),
    rating({ appeal_date: '2026-05-06', segment: 'СБ' }),
    rating({ appeal_date: '2026-04-05', segment: 'ММБ' }),
  ];
  const period = customPeriod('2026-05-01', '2026-05-31');
  const select = (filters, reference = null) => createSelector({ rows, state: { channel: 'АБМ', filters }, period, dimensions: DIMENSIONS, reference })();

  const all = select({});
  assert.equal(select({}).rows, all.rows);
  assert.equal(select({}).previous, all.previous);
  const filtered = select({ segment: ['СБ'] });
  assert.notEqual(filtered.rows, all.rows);
  assert.deepEqual(filtered.rows.map((row) => row.segment), ['СБ']);
  assert.notEqual(select({}, {}).rows, all.rows, 'другой справочник — новый срез: от него зависят КП и продукты');

  const custom = DIMENSIONS.map((dimension) => ({ ...dimension, values: (row) => dimension.values(row) }));
  const uncached = createSelector({ rows, state: { channel: 'АБМ', filters: {} }, period, dimensions: custom, reference: null })();
  assert.notEqual(uncached.rows, all.rows, 'нестандартные измерения не попадают в кэш');
  assert.deepEqual(uncached.rows, all.rows);
});

test('PERF-5 channelDimensions SHOULD be reused for the same rows, channel and reference', () => {
  const rows = [rating({ channel: 'АБМ' }), rating({ channel: 'НИБ', segment: 'СБ' })];
  const dimensions = channelDimensions(rows, 'АБМ', null);
  assert.equal(channelDimensions(rows, 'АБМ', null), dimensions);
  assert.notEqual(channelDimensions(rows, 'НИБ', null), dimensions);
  assert.deepEqual(channelDimensions(rows, 'НИБ', null).find(({ key }) => key === 'segment').options, ['СБ']);
});

test('PERF-6 shared daily groups SHOULD give the same anomalies and events as a cold computation', () => {
  const rows = fixture('ratings');
  const reference = fixture('reference');
  const channel = rows[0].channel;
  const history = rows.filter((row) => row.channel === channel);
  const period = { from: history.map((row) => row.appeal_date).sort().at(-1).slice(0, 8) + '01', to: '2026-12-31' };
  const run = (source, options = {}) => {
    const anomalies = detectAnomalies({ rows: source, reference, period, channel, window: 2, ...options });
    return { anomalies, events: measureEvents({ anomalies, rows: source, period, reference, minimumRatings: 0 }) };
  };

  const warm = run(history);
  const vocOnly = run(history, { tracks: ANOMALY_TRACKS.filter(({ metric }) => metric === 'voc') });
  const weekends = run(history, { includeWeekends: true });
  /* Свежие копии строк — без единого попадания в кэш */
  const cold = () => structuredClone(history);
  assert.deepEqual(run(history), warm);
  assert.deepEqual(warm, run(cold()));
  assert.deepEqual(vocOnly, run(cold(), { tracks: ANOMALY_TRACKS.filter(({ metric }) => metric === 'voc') }));
  assert.deepEqual(weekends, run(cold(), { includeWeekends: true }));
});

test('PERF-7 perf bench SHOULD measure every scenario on the fixture without errors', () => {
  const result = spawnSync(process.execPath, ['tools/perf_bench.mjs', '--runs', '1', '--json', '--fixture'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const timings = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(timings), ['load', 'channel', 'channel-back', 'period', 'filter', 'focus', 'repeat']);
  for (const [name, ms] of Object.entries(timings)) assert.ok(Number.isFinite(ms) && ms >= 0, name);
});

test('PERF-8 every block that reads context.verbatim SHOULD be re-rendered when the texts arrive', () => {
  const main = readFileSync('site/js/main.js', 'utf8');
  assert.match(main, /\.finally\(\(\) => renderSafely\(readState\(\), failed \? BLOCKS : TEXT_BLOCKS\)\)/);
  assert.match(main, /const TEXT_BLOCKS = BLOCKS\.filter\(\(spec\) => spec\.verbatim\)/);
  const readers = [...main.matchAll(/import \{ (render\w+) \} from '\.\/blocks\/([\w-]+)\.js'/g)]
    .filter(([, , file]) => /context\.verbatim|\{[^}]*\bverbatim\b[^}]*\}\s*=\s*context\b/.test(readFileSync(`site/js/blocks/${file}.js`, 'utf8')))
    .map(([, render]) => render);
  assert.ok(readers.length >= 2, 'positive control: текстовые блоки найдены');
  for (const render of readers) {
    assert.match(main, new RegExp(`render: ${render}, verbatim: true \\}`), `${render} не перерисуется после загрузки текстов`);
  }
  const marked = [...main.matchAll(/render: (\w+), verbatim: true/g)].map(([, render]) => render);
  assert.deepEqual(marked.sort(), readers.sort(), 'лишняя пометка перерисовывает блок без нужды');
});

test('PERF-9 conclusion factors SHOULD accept a missing previous slice and reuse one result per slice pair', async () => {
  const { conclusionFactors } = await import('../site/js/llm-conclusion.js');
  const slice = [rating({ mark: 4 })];
  const previousSlice = [rating({ mark: 5 })];
  const label = createLabels(null);
  assert.doesNotThrow(() => conclusionFactors({ slice, previousSlice: null, reference: null, label }));
  assert.equal(conclusionFactors({ slice, previousSlice: undefined, reference: null, label }).previousVoc, null);
  const factors = conclusionFactors({ slice, previousSlice, reference: null, label });
  assert.equal(conclusionFactors({ slice, previousSlice, reference: null, label }), factors);
  assert.notEqual(conclusionFactors({ slice, previousSlice, reference: {}, label }), factors);
});

test('PERF-10 recentSources SHOULD bound both sources and keys per source', () => {
  const cache = recentSources(2, 2);
  const [a, b, c] = [{}, {}, {}];
  let computed = 0;
  const value = (source, key) => cache(source, key, () => (computed += 1));
  const first = value(a, 'x');
  value(a, 'y');
  value(a, 'z');
  assert.notEqual(value(a, 'x'), first, 'старейший ключ источника вытеснен');
  const kept = value(a, 'z');
  value(b, 'x');
  value(c, 'x');
  assert.notEqual(value(a, 'z'), kept, 'старейший источник вытеснен целиком');
});
