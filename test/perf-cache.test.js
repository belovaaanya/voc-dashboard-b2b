import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { complaintValues } from '../site/js/core/analytical-causes.js';
import { ANOMALY_TRACKS, detectAnomalies, measureEvents } from '../site/js/core/anomalies.js';
import { DIMENSIONS, channelDimensions } from '../site/js/core/dimensions.js';
import { createLabels } from '../site/js/core/labels.js';
import { customPeriod } from '../site/js/core/period.js';
import { recentCache, recentSources } from '../site/js/core/recent.js';
import { createSelector } from '../site/js/state/selection.js';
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
  const steps = ['channel', 'channel-back', 'period', 'filter', 'focus', 'repeat', 'card-abm', 'card-off-abm', 'product-abm', 'card-nib', 'card-off-nib', 'product-nib'];
  assert.deepEqual(Object.keys(timings), ['paint', 'load', ...steps.flatMap((step) => [step, `${step}-full`])]);
  for (const step of steps) assert.ok(timings[`${step}-full`] >= timings[step], step);
  for (const [name, ms] of Object.entries(timings)) assert.ok(Number.isFinite(ms) && ms >= 0, name);
});

test('PERF-8 every block that reads context.verbatim SHOULD be re-rendered when the texts arrive', () => {
  const main = readFileSync('site/js/main.js', 'utf8');
  assert.match(main, /\.finally\(\(\) => renderRest\(TEXT_BLOCKS\)\)/);
  assert.match(main, /function renderRest\(only\) \{\s+if \(failed\) return;[\s\S]*?renderSafely\(readState\(\), \{ only, withHeader: false, mayDefer: false \}\);/);
  assert.match(main, /const TEXT_BLOCKS = BLOCKS\.filter\(\(spec\) => spec\.verbatim\)/);
  const readers = [...main.matchAll(/import \{ ([\w, ]+) \} from '\.\/blocks\/([\w-]+)\.js'/g)]
    .map(([, names, file]) => ({ render: names.split(', ').find((name) => /^render[A-Z]/.test(name)), file }))
    .filter(({ render }) => render)
    .filter(({ file }) => /context\.verbatim|\{[^}]*\bverbatim\b[^}]*\}\s*=\s*context\b/.test(readFileSync(`site/js/blocks/${file}.js`, 'utf8')))
    .map(({ render }) => render);
  assert.ok(readers.length >= 2, 'positive control: текстовые блоки найдены');
  for (const render of readers) {
    assert.match(main, new RegExp(`render: ${render}, verbatim: true \\}`), `${render} не перерисуется после загрузки текстов`);
  }
  /* Обновление на месте: приход текстов — вход только тех блоков, что их читают */
  assert.match(main, /texts: Boolean\(spec\.verbatim\)/);
  const marked = [...main.matchAll(/render: (\w+), verbatim: true/g)].map(([, render]) => render);
  assert.deepEqual(marked.sort(), readers.sort(), 'лишняя пометка перерисовывает блок без нужды');
});

test('PERF-9 conclusion factors SHOULD accept a missing previous slice and reuse one result per slice pair', async () => {
  const { conclusionFactors } = await import('../site/js/core/conclusion-payload.js');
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

test('PERF-11 index.html SHOULD preload exactly the module graph of the entry scripts', async () => {
  const { moduleGraph, withPreloads } = await import('../tools/module_preload.mjs');
  const check = spawnSync(process.execPath, ['tools/module_preload.mjs', '--check'], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);

  const page = readFileSync('site/index.html', 'utf8');
  const modules = moduleGraph();
  assert.ok(modules.includes('js/io/loader.js') && modules.includes('js/blocks/insights.js'), 'positive control: граф найден');
  assert.ok(!modules.includes('js/main.js') && !modules.includes('js/boot.js'), 'точки входа грузят теги script');
  for (const file of modules) assert.ok(page.includes(`<link rel="modulepreload" href="${file}">`), file);
  assert.ok(page.indexOf('<script type="module" src="js/boot.js" async></script>') < page.indexOf('</head>'), 'загрузка данных стартует из head');
  assert.match(page, /<script type="module" src="js\/main\.js"><\/script>\s*<\/body>/);

  /* Positive control: новый импорт, динамический импорт и удалённый модуль меняют блок */
  const sources = {
    'js/main.js': "import { a } from './a.js';\nimport {\n  b,\n} from './blocks/b.js';\nconst lazy = () => import('./lazy.js');",
    'js/boot.js': "import './a.js';",
    'js/a.js': "export const a = 1; // import { x } from './comment.js' не в начале строки\nexport function f() {\n  // moved from './old.js'\n  return \"from './string.js'\";\n}\nexport * from './blocks/b.js';\nexport { a as c } from './a.js';",
    'js/blocks/b.js': "import { a } from '../a.js';\nexport const b = 2;",
    'js/lazy.js': '',
  };
  assert.deepEqual(moduleGraph((file) => sources[file], ['js/main.js', 'js/boot.js']), ['js/a.js', 'js/blocks/b.js', 'js/lazy.js']);
  assert.notEqual(withPreloads(page, [...modules, 'js/new.js']), page);
  assert.notEqual(withPreloads(page, modules.slice(1)), page);
  assert.throws(() => withPreloads('<head></head>', modules), /маркеров/);
});

test('PERF-12 startLoading SHOULD fetch the opening files once and share the result with main.js', async () => {
  const requested = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    requested.push(String(url));
    let body = null;
    try { body = readFileSync(`site/${url}`.replace('site/data/', 'site/__missing__/'), 'utf8'); } catch { /* 404 */ }
    return { ok: body !== null, status: body === null ? 404 : 200, json: async () => JSON.parse(body) };
  };
  try {
    const { startLoading } = await import('../site/js/io/loader.js');
    const first = startLoading();
    assert.equal(startLoading(), first);
    const { source, rows, reference } = await first;
    assert.equal(source.source, 'fixture');
    assert.ok(Array.isArray(rows) && rows.length > 0);
    assert.ok(Array.isArray(reference.rollouts));
    assert.equal(requested.filter((url) => url.endsWith('manifest.json')).length, 2, 'data/ и fallback на фикстуру — по разу');
    assert.ok(!requested.some((url) => url.includes('verbatim')), 'тексты при открытии не грузятся');
  } finally {
    globalThis.fetch = original;
  }
});

test('PERF-13 readiness SHOULD follow the own cache of each block and treat an empty slice as ready', async () => {
  const { calendarEventsOf, calendarReady, insightsOf, insightsReady } = await import('../site/js/state/event-analysis.js');
  const { conclusionReady } = await import('../site/js/blocks/conclusion.js');
  const { conclusionFactors } = await import('../site/js/core/conclusion-payload.js');
  const rows = fixture('ratings');
  const reference = fixture('reference');
  const channel = rows[0].channel;
  const dates = rows.map((row) => row.appeal_date).sort();
  const period = customPeriod(dates[0], dates.at(-1));
  const state = { channel, filters: {} };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  const context = { rows, state, period, reference, label: createLabels(reference), select, slice: select().rows, minimumEventRatings: 0 };
  const withLlm = (availability) => ({ ...context, llm: { knownAvailability: () => availability } });

  assert.equal(insightsReady(context), false);
  assert.equal(calendarReady(context), false);
  insightsOf(context);
  assert.equal(insightsReady(context), true);
  assert.equal(calendarReady(context), false, 'календарь ждёт только свой кэш');
  /* Без прошлого периода спросить LLM не о чем: при любой доступности вывод расчётный и ждёт только календаря */
  for (const availability of [true, null, false]) assert.equal(conclusionReady(withLlm(availability)), false, `LLM: ${availability}`);
  calendarEventsOf(context);
  for (const availability of [true, null, false]) assert.equal(conclusionReady(withLlm(availability)), false, `пул не посчитан, LLM: ${availability}`);
  conclusionFactors(context);
  assert.equal(calendarReady(context), true);
  for (const availability of [true, null, false]) assert.equal(conclusionReady(withLlm(availability)), true, `LLM: ${availability}`);
  assert.equal(insightsReady({ ...context, state: { ...state, filters: { segment: ['ММБ'] } } }), false, 'другой срез — не в кэше');
  assert.equal(insightsReady({ ...context, reference: { ...reference } }), false, 'другой справочник — не в кэше');
  for (const availability of [true, false]) {
    assert.equal(conclusionReady({ ...withLlm(availability), state: { ...state, filters: { segment: ['нет'] } }, slice: [] }), true, 'пустой срез расчёта не ждёт');
  }
  assert.equal(calendarReady({ ...context, rows: [] }), true);
});
