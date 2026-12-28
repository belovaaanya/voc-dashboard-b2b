import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { createSelector } from '../site/js/state/selection.js';
import { customPeriod } from '../site/js/core/period.js';
import { tableValue } from '../site/js/core/anomalies.js';
installFakeDocument();
const { conclusionReady, renderConclusion, LLM_FALLBACK_NOTE, LLM_FALLBACK_LABEL } = await import('../site/js/blocks/conclusion.js');
const { calendarEventsOf, insightsOf, insightsReady } = await import('../site/js/state/event-analysis.js');
const { LLM_ENDPOINT, LLM_TIMEOUT_MS, buildConclusionPayload, createLlmClient } = await import('../site/js/io/llm-conclusion.js');
const { anomalyForLlm, asksLlm, hasConclusionFactors, isConclusion } = await import('../site/js/core/conclusion-payload.js');

const CLIENT_TEXT = 'CLIENT-COMMENT-SENTINEL';
const AGENT_TEXT = 'AGENT-COMMENT-SENTINEL';
/* VOC снизился: заполнен только список антидрайверов, модель называет одну причину из него */
const ANSWER = { antidriver: { name: 'ММБ', why: 'Наибольший ущерб VOC за период' }, driver: null, summary: 'VOC снизился из-за ММБ' };

function history(previousMark = 3) {
  const days = ['2026-04-20', '2026-04-21', '2026-04-22', '2026-04-23', '2026-04-24',
    '2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30', '2026-05-01', '2026-05-04'];
  /* По 40 оценок на сегмент в день: порог кандидата вывода — 30 оценок (MIN_CANDIDATE_RATINGS) */
  return days.flatMap(date => ['ММБ', 'СБ'].flatMap(segment => Array.from({ length: 40 }, () => rating({ appeal_date: date, segment, operations: [segment],
    client_comment: CLIENT_TEXT, result_client_comment: CLIENT_TEXT, oslk_expertise_name: CLIENT_TEXT,
    mark: date === '2026-05-04' ? (segment === 'ММБ' ? 1 : 5) : segment === 'СБ' ? previousMark : 5 }))));
}

function context(rows, { from = '2026-05-04', to = '2026-05-04', filters = {}, reference = {}, llm, previous = rows.filter(row => row.appeal_date === '2026-05-01') } = {}) {
  const period = customPeriod(from, to);
  const state = { channel: 'АБМ', filters, focus: from };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  return { rows, slice: select().rows, previousSlice: previous, state, period, reference,
    select, label: (dimension, key) => key, minimumEventRatings: 1, llm };
}

function blockStub() {
  const result = { states: [] };
  result.element = { dataset: {}, querySelector: () => null };
  result.block = { element: result.element, setHead(head) { result.head = head; }, setState(state) { result.states.push(state); result.content = undefined; },
    setContent(content) { result.content = content; } };
  return result;
}

function stubClient({ cached = null, availability = null, fetchConclusion }) {
  return { cached: () => cached, knownAvailability: () => availability, fetchConclusion };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('LLM-1 payload SHOULD carry aggregates and labels only — never client or agent comments', () => {
  const rows = history(3);
  const previous = rows.filter(row => row.appeal_date === '2026-05-01');
  const probe = context(rows);
  const event = insightsOf(probe).find(item => item.direction === 'below');
  const reference = { insights: [{ date: event.date, channel: event.channel, metric: event.metric, dimension: event.dimension,
    item: event.key, value: tableValue(event), comment: AGENT_TEXT, importance: 'high' }] };
  const ctx = context([...rows], { reference, previous });
  // Positive control: оба sentinel действительно есть во входе построителя.
  assert.match(JSON.stringify(ctx.slice), new RegExp(CLIENT_TEXT));
  assert.ok(insightsOf(ctx).some(item => item.comment === AGENT_TEXT));
  const payload = buildConclusionPayload(ctx);
  const text = JSON.stringify(payload);
  assert.doesNotMatch(text, new RegExp(CLIENT_TEXT));
  assert.doesNotMatch(text, new RegExp(AGENT_TEXT));
  assert.deepEqual(Object.keys(payload), ['channel', 'period', 'filters', 'voc', 'anomalies', 'antidrivers', 'drivers']);
  assert.deepEqual(payload.period, { from: '2026-05-04', to: '2026-05-04' });
  assert.equal(payload.antidrivers[0].name, 'ММБ');
  assert.equal(payload.antidrivers[0].type, 'Триггер', 'у кандидата — тип');
  assert.equal(payload.antidrivers[0].ratings, 40);
  assert.ok(payload.antidrivers[0].damage < 0);
  assert.deepEqual(payload.drivers, [], 'VOC снизился — список драйверов пуст: одна причина по направлению');
  assert.ok(payload.anomalies.length >= 1);
  assert.ok(payload.anomalies.every(item => !('comment' in item) && !('importance' in item)));
});

test('LLM-1 payload SHOULD name filters by dimension title and have no drivers without a previous period', () => {
  const payload = buildConclusionPayload(context(history(), { filters: { segment: ['ММБ'] }, previous: [] }));
  assert.deepEqual(payload.filters, [{ dimension: 'Сегменты', values: ['ММБ'] }]);
  assert.deepEqual(payload.drivers, []);
  assert.equal(payload.voc.previous, null);
});

test('LLM-1 payload on a role page SHOULD name the role in filters and pass the server validator', (t) => {
  const ctx = context(history(), { filters: { segment: ['ММБ'] } });
  const home = buildConclusionPayload(ctx);
  assert.deepEqual(home.filters, [{ dimension: 'Сегменты', values: ['ММБ'] }]);
  assert.deepEqual(buildConclusionPayload(context(history())).filters, []);
  const payload = buildConclusionPayload({ ...ctx, state: { ...ctx.state, roleFocus: 'Бухгалтер' } });
  assert.deepEqual(payload.filters, [...home.filters, { dimension: 'Роли', values: ['Бухгалтер'] }]);
  const tools = fileURLToPath(new URL('../tools/', import.meta.url));
  const check = spawnSync('python3', ['-c', 'import json,sys,local_server as s; s.validate_payload(json.load(sys.stdin))'],
    { cwd: tools, input: JSON.stringify(payload), encoding: 'utf8' });
  if (check.error) return t.skip('python3 недоступен');
  assert.equal(check.status, 0, check.stderr);
});

test('J-10 LLM input omits ignored causes and retains aggregate VOC and number of ratings', () => {
  const rows = history(3).map(row => ({ ...row, problem: 'Не дозвонились', category: 'Не дозвонились',
    operations: ['Не дозвонились', ...row.operations] }));
  const ctx = context(rows, { previous: rows.filter(row => row.appeal_date === '2026-05-01') });
  const payload = buildConclusionPayload(ctx);
  assert.doesNotMatch(JSON.stringify(payload), /Не дозвонились/);
  assert.equal(payload.voc.current, 3);
  assert.equal(payload.voc.ratings, 80);
  assert.ok(payload.antidrivers.some(item => item.name === 'ММБ'), 'other factors remain');
});

test('J-10 LLM anomalies and factors also exclude cause codes labelled «Не дозвонились»', () => {
  const rows = history(3).map(row => ({ ...row, problem: 'P', category: 'C', operations: ['T', ...row.operations] }));
  const reference = { labels: { problem: { P: 'Не дозвонились' }, category: { C: 'Не дозвонились' }, trigger: { T: 'Не дозвонились' } } };
  const ctx = context(rows, { reference, previous: rows.filter(row => row.appeal_date === '2026-05-01') });
  ctx.label = (dimension, key) => reference.labels[dimension]?.[key] ?? key;
  assert.doesNotMatch(JSON.stringify(buildConclusionPayload(ctx)), /Не дозвонились/);
});

test('LLM-2 anomalyForLlm SHOULD tolerate a changed event shape and drop unknown fields', () => {
  const empty = anomalyForLlm({}, () => 'x');
  assert.ok(Object.values(empty).every(value => value === null));
  const mapped = anomalyForLlm({ date: '2026-05-04', dimension: 'trigger', key: 'Платёж', value: 3.21456, delta: -0.5,
    streak: 2, comment: AGENT_TEXT, client_comment: CLIENT_TEXT, extra: CLIENT_TEXT }, (dimension, key) => `${dimension}:${key}`);
  assert.equal(mapped.dimension, 'Триггер');
  assert.equal(mapped.item, 'trigger:Платёж');
  assert.equal(mapped.value, 3.215);
  assert.equal(mapped.streak, 2);
  assert.doesNotMatch(JSON.stringify(mapped), /SENTINEL/);
  assert.equal(anomalyForLlm({ dimension: 'channel', key: 'АБМ' }, () => 'x').item, null);
});

function fakeFetch(handler) {
  const calls = [];
  const impl = async (url, options = {}) => {
    calls.push({ url, ...options });
    const { status = 200, body } = await handler(url, options, calls);
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return { impl, calls };
}

test('LLM-3 client SHOULD probe once, cache answers by payload and not cache failures', async () => {
  let fail = false;
  const { impl, calls } = fakeFetch((url, options) => {
    if (!options.method) return { body: { available: true } };
    return fail ? { status: 502, body: { error: 'llm-failed' } } : { body: ANSWER };
  });
  const client = createLlmClient(impl);
  const payload = { antidrivers: [{ name: 'ММБ' }] };
  assert.equal(client.knownAvailability(), null);
  assert.deepEqual(await client.fetchConclusion(payload), ANSWER);
  assert.deepEqual(await client.fetchConclusion({ ...payload }), ANSWER);
  assert.deepEqual(client.cached(payload), ANSWER);
  assert.equal(client.knownAvailability(), true);
  assert.equal(calls.filter(call => !call.method).length, 1);
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  const post = calls.find(call => call.method === 'POST');
  assert.equal(post.url, LLM_ENDPOINT);
  assert.equal(post.headers['Content-Type'], 'application/json');
  assert.equal(post.body, JSON.stringify(payload));
  fail = true;
  const other = { antidrivers: [] };
  await assert.rejects(client.fetchConclusion(other));
  assert.equal(client.cached(other), null);
  fail = false;
  assert.deepEqual(await client.fetchConclusion(other), ANSWER);
  assert.equal(calls.filter(call => !call.method).length, 1);
});

test('LLM-3 client SHOULD treat a missing server (Pages 404), a network error and a bad answer as unavailable or failed', async () => {
  for (const handler of [() => ({ status: 404, body: null }), () => { throw new TypeError('network'); }]) {
    const { impl, calls } = fakeFetch(handler);
    const client = createLlmClient(impl);
    await assert.rejects(client.fetchConclusion({}), /llm-unavailable/);
    assert.equal(client.knownAvailability(), false);
    assert.equal(calls.length, 1);
  }
  const { impl } = fakeFetch((url, options) => (options.method ? { body: { antidriver: { name: '' } } } : { body: { available: true } }));
  await assert.rejects(createLlmClient(impl).fetchConclusion({}), /llm-schema/);
});

test('LLM-4 block SHOULD render the one LLM cause with AI marker, its explanation and the direction tone', () => {
  const result = blockStub();
  renderConclusion(result.block, context(history(), { llm: stubClient({ cached: ANSWER }) }));
  assert.equal(result.head.ai, true);
  assert.equal(result.content.querySelector('.summary-cause__name').textContent, 'ММБ');
  assert.match(result.content.querySelector('.summary-cause__lead').textContent, /^VOC снизился — антидрайвер · Триггер$/);
  assert.equal(result.content.querySelector('.summary-cause__detail').textContent, 'Наибольший ущерб VOC за период');
  assert.equal(result.element.dataset.conclusionTone, 'negative');
  assert.doesNotMatch(result.content.textContent, /VOC снизился из-за ММБ/, 'summary не выводится: одна причина без прокрутки (J-07)');
  assert.doesNotMatch(result.content.textContent, new RegExp(LLM_FALLBACK_NOTE));
});

test('LLM-5 block SHOULD keep a shaped skeleton while loading, then show the answer', async () => {
  const result = blockStub();
  let resolve;
  renderConclusion(result.block, context(history(), { llm: stubClient({ fetchConclusion: () => new Promise(done => { resolve = done; }) }) }));
  assert.deepEqual(result.states, ['loading']);
  resolve(ANSWER);
  await tick();
  assert.equal(result.head.ai, true);
  assert.equal(result.content.querySelector('.summary-cause__name').textContent, 'ММБ');
});

test('LLM-5 block SHOULD fall back to the computed conclusion with a note on error or unavailability', async () => {
  const failed = blockStub();
  renderConclusion(failed.block, context(history(), { llm: stubClient({ fetchConclusion: () => Promise.reject(new Error('llm-502')) }) }));
  await tick();
  assert.match(failed.content.textContent, /антидрайвер · Триггер/);
  assert.equal(failed.content.querySelector('.summary-cause__name').textContent, 'ММБ');
  assert.equal(failed.head.note.textContent, LLM_FALLBACK_LABEL);
  assert.equal(failed.head.note.title, LLM_FALLBACK_NOTE, 'источник — в шапке с подсказкой (J-07)');
  assert.doesNotMatch(failed.content.textContent, new RegExp(LLM_FALLBACK_NOTE));
  assert.equal(failed.head.ai, false);
  const offline = blockStub();
  renderConclusion(offline.block, context(history(), { llm: stubClient({ availability: false, fetchConclusion: () => assert.fail('no request') }) }));
  assert.deepEqual(offline.states, []);
  assert.equal(offline.content.querySelector('.summary-cause__name').textContent, 'ММБ');
  assert.equal(offline.head.note.title, LLM_FALLBACK_NOTE);
});

test('LLM-5 block without LLM SHOULD not compute the payload events, the same block with LLM SHOULD', () => {
  /* Разные массивы оценок: кэш событий общий на модуль */
  let requests = 0;
  const offline = context(history(4), { llm: stubClient({ availability: false, fetchConclusion: () => { requests += 1; } }) });
  const rendered = blockStub();
  renderConclusion(rendered.block, offline);
  assert.equal(requests, 0);
  assert.equal(rendered.head.note.title, LLM_FALLBACK_NOTE);
  assert.equal(insightsReady(offline), false, 'без LLM события payload не считаются');
  const online = context(history(2), { llm: stubClient({ fetchConclusion: () => new Promise(() => {}) }) });
  renderConclusion(blockStub().block, online);
  assert.equal(insightsReady(online), true, 'positive control: с LLM payload несёт события среза');
});

test('LLM-5 readiness SHOULD follow the render branch: a request waits for payload events, the computed conclusion for the calendar', () => {
  /* Один срез на все проверки: кэши сверяют срез и справочник по ссылке */
  const asking = context(history(2));
  const ready = (availability) => conclusionReady({ ...asking, llm: stubClient({ availability }) });
  for (const availability of [true, null, false]) assert.equal(ready(availability), false, `пул не посчитан, LLM: ${availability}`);
  assert.equal(hasConclusionFactors(asking), false, 'проверка готовности идёт в кадре клика и пул не считает');
  assert.ok(asksLlm(asking), 'срез, о котором есть что спросить LLM');
  for (const availability of [true, null]) assert.equal(ready(availability), false, `LLM: ${availability}`);
  insightsOf(asking);
  for (const availability of [true, null]) assert.equal(ready(availability), true, `LLM: ${availability}`);
  assert.equal(ready(false), false, 'без LLM события payload не нужны — ждёт календаря');
  calendarEventsOf(asking);
  assert.equal(ready(false), true);
});

test('LLM-5 a render with another payload SHOULD abort and ignore the earlier request', async () => {
  const result = blockStub();
  const pending = [];
  const llm = stubClient({ fetchConclusion: (payload, { signal }) => new Promise(done => pending.push({ done, signal })) });
  renderConclusion(result.block, context(history(), { llm, filters: { segment: ['СБ'] } }));
  renderConclusion(result.block, context(history(), { llm }));
  assert.equal(pending.length, 2);
  assert.equal(pending[0].signal.aborted, true);
  assert.equal(pending[1].signal.aborted, false);
  pending[0].done({ ...ANSWER, antidriver: { name: 'СТАРЫЙ', why: 'устарел' } });
  await tick();
  assert.equal(result.content, undefined);
  pending[1].done(ANSWER);
  await tick();
  assert.equal(result.content.querySelector('.summary-cause__name').textContent, 'ММБ');
  assert.doesNotMatch(result.content.textContent, /СТАРЫЙ/);
});

test('LLM-5 renders with the same payload SHOULD share one request and one POST', async () => {
  const result = blockStub();
  let release;
  const { impl, calls } = fakeFetch((url, options) => (options.method
    ? new Promise(done => { release = () => done({ body: ANSWER }); })
    : { body: { available: true } }));
  const llm = createLlmClient(impl);
  const posts = () => calls.filter(call => call.method === 'POST');
  renderConclusion(result.block, context(history(), { llm }));
  renderConclusion(result.block, context(history(), { llm }));
  await tick();
  renderConclusion(result.block, context(history(), { llm }));
  assert.equal(posts().length, 1);
  assert.equal(posts()[0].signal.aborted, false);
  release();
  await tick();
  assert.equal(result.content.querySelector('.summary-cause__name').textContent, 'ММБ');
  renderConclusion(result.block, context(history(), { llm }));
  assert.equal(posts().length, 1);
  // Positive control: другой payload — новый запрос.
  renderConclusion(result.block, context(history(), { llm, filters: { segment: ['СБ'] } }));
  await tick();
  assert.equal(posts().length, 2);
});

test('LLM-3 client SHOULD share an in-flight request for the same payload', async () => {
  const { impl, calls } = fakeFetch((url, options) => (options.method ? { body: ANSWER } : { body: { available: true } }));
  const client = createLlmClient(impl);
  const [first, second] = await Promise.all([client.fetchConclusion({ a: 1 }), client.fetchConclusion({ a: 1 })]);
  assert.deepEqual(first, second);
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
});

test('LLM-6 payload SHOULD pass the local server body validator', (t) => {
  const payload = buildConclusionPayload(context(history(3), { previous: history(3).filter(row => row.appeal_date === '2026-05-01') }));
  const tools = fileURLToPath(new URL('../tools/', import.meta.url));
  const check = (body) => spawnSync('python3', ['-c', 'import json,sys,local_server as s; s.validate_payload(json.load(sys.stdin))'],
    { cwd: tools, input: JSON.stringify(body), encoding: 'utf8' });
  const ok = check(payload);
  if (ok.error) return t.skip('python3 недоступен');
  assert.equal(ok.status, 0, ok.stderr);
  // Positive control: тот же вызов падает на теле со свободным текстом.
  assert.notEqual(check({ ...payload, anomalies: [{ comment: { text: CLIENT_TEXT } }] }).status, 0);
});

test('LLM-6 client timeout SHOULD outlast the server budget and abort a hung POST', async () => {
  const budget = Number(readFileSync(new URL('../tools/llm_gateway.py', import.meta.url), 'utf8')
    .match(/^TOTAL_BUDGET_SECONDS = (\d+)$/m)[1]);
  assert.ok(LLM_TIMEOUT_MS > budget * 1000, `${LLM_TIMEOUT_MS} <= ${budget * 1000}`);
  const hang = (url, options) => (options.method
    ? new Promise((done, fail) => options.signal.addEventListener('abort', () => fail(new Error('aborted'))))
    : { body: { available: true } });
  const { impl, calls } = fakeFetch(hang);
  const keepAlive = setTimeout(() => {}, 1000);
  await assert.rejects(createLlmClient(impl, { timeoutMs: 20 }).fetchConclusion({ a: 1 }), /aborted/);
  clearTimeout(keepAlive);
  assert.equal(calls.find(call => call.method === 'POST').signal.aborted, true);
  // Positive control: отмена вызывающим доходит до fetch, без неё запрос живёт.
  const caller = new AbortController();
  const second = fakeFetch(hang);
  const flight = createLlmClient(second.impl).fetchConclusion({ a: 2 }, { signal: caller.signal });
  await new Promise(done => setTimeout(done, 10));
  const post = second.calls.find(call => call.method === 'POST');
  assert.equal(post.signal.aborted, false);
  caller.abort();
  await assert.rejects(flight, /aborted/);
  assert.equal(post.signal.aborted, true);
});


test('J-12 improving imperfect factor is never an antidriver in the LLM payload', () => {
  const current = Array.from({ length: 40 }, () => rating({ appeal_date: '2026-05-04', mark: 4, operations: ['A'] }));
  const previous = Array.from({ length: 40 }, () => rating({ mark: 3, operations: ['A'] }));
  const other = (appeal_date) => Array.from({ length: 40 }, () => rating({ appeal_date, mark: 5, operations: ['B'] }));
  const payload = buildConclusionPayload(context([...current, ...other('2026-05-04')], { previous: [...previous, ...other('2026-05-01')] }));
  assert.deepEqual(payload.antidrivers, []);
  assert.equal(payload.drivers[0].name, 'A');
  assert.ok(payload.drivers[0].contribution > 0);
  assert.ok(isConclusion({ antidriver: null, driver: { name: 'A', why: 'Улучшение оценки' }, summary: '' }, payload));
});
test('J-12 LLM guard rejects invented, reversed and duplicate directions', () => {
  const factor = name => ({ name, why: 'Тест' });
  const down = { antidrivers: [{ name: 'B' }], drivers: [] };
  assert.ok(isConclusion({ antidriver: factor('B'), driver: null, summary: '' }, down));
  for (const answer of [
    { antidriver: factor('B'), driver: factor('B'), summary: '' },
    { antidriver: null, driver: factor('B'), summary: '' },
    { antidriver: factor('C'), driver: null, summary: '' },
    { antidriver: factor('B'), driver: factor('A'), summary: '' },
  ]) assert.equal(isConclusion(answer, down), false);
  const invented = { ...ANSWER, antidriver: { name: 'Нет в пуле', why: 'выдумано' } };
  const result = blockStub();
  renderConclusion(result.block, context(history(), { llm: stubClient({ cached: invented }) }));
  assert.equal(result.head.ai, false, 'ответ не из пула — расчётный вывод');
  assert.equal(result.content.querySelector('.summary-cause__name').textContent, 'ММБ');
});
test('J-12 LLM can render a driver alone, and needs no request without comparison', () => {
  const rows = Array.from({ length: 40 }, () => rating({ appeal_date: '2026-05-04', mark: 4, operations: ['A'] }));
  const other = (appeal_date) => Array.from({ length: 40 }, () => rating({ appeal_date, mark: 5, operations: ['B'] }));
  const previous = [...Array.from({ length: 40 }, () => rating({ mark: 3, operations: ['A'] })), ...other('2026-05-01')];
  const answer = { antidriver: null, driver: { name: 'A', why: 'Рост средней оценки' }, summary: '' };
  const result = blockStub();
  renderConclusion(result.block, context([...rows, ...other('2026-05-04')], { previous, llm: stubClient({ cached: answer }) }));
  assert.equal(result.head.ai, true);
  assert.match(result.content.querySelector('.summary-cause__lead').textContent, /^VOC вырос — драйвер/);
  assert.equal(result.element.dataset.conclusionTone, 'positive');
  const unavailable = blockStub();
  renderConclusion(unavailable.block, context(rows, { previous: [], llm: stubClient({ fetchConclusion: () => assert.fail('no comparison request') }) }));
  assert.match(unavailable.content.textContent, /Нет данных предыдущего периода/);
});

test('J-12 «Без разметки» is not a cause even under its displayed label', () => {
  const current = Array.from({ length: 40 }, () => rating({ appeal_date: '2026-05-04', mark: 1, operations: [] }));
  const previous = Array.from({ length: 40 }, () => rating({ mark: 5, operations: [] }));
  const ctx = context(current, { previous });
  ctx.label = (_dimension, key) => key === 'Без разметки' ? 'Не размечено' : key;
  const payload = buildConclusionPayload(ctx);
  assert.equal(payload.antidrivers.some(item => item.name === 'Не размечено'), false);
});

test('J-180 shared in-flight request SHOULD survive one caller aborting and stop only when every caller aborts', async () => {
  const posts = [];
  const { impl } = fakeFetch((url, options) => {
    if (!options.method) return { body: { available: true } };
    return new Promise((done, fail) => {
      posts.push({ signal: options.signal, done: () => done({ body: ANSWER }) });
      options.signal.addEventListener('abort', () => fail(new Error('aborted')));
    });
  });
  const client = createLlmClient(impl);
  const first = new AbortController();
  const a = client.fetchConclusion({ a: 1 }, { signal: first.signal });
  const b = client.fetchConclusion({ a: 1 }, { signal: new AbortController().signal });
  await new Promise(done => setTimeout(done, 10));
  assert.equal(posts.length, 1, 'one paid request for one payload');
  first.abort();
  await assert.rejects(a, /abort/);
  assert.equal(posts[0].signal.aborted, false, 'the other caller still waits for the answer');
  posts[0].done();
  assert.deepEqual(await b, ANSWER);

  const left = new AbortController();
  const right = new AbortController();
  const c = client.fetchConclusion({ a: 2 }, { signal: left.signal });
  const d = client.fetchConclusion({ a: 2 }, { signal: right.signal });
  await new Promise(done => setTimeout(done, 10));
  left.abort();
  right.abort();
  await assert.rejects(c, /abort/);
  await assert.rejects(d, /abort/);
  assert.equal(posts[1].signal.aborted, true, 'positive control: the last abort cancels the paid request');
});

test('J-180 caller without a signal SHOULD keep the shared request alive until the timeout', async () => {
  const posts = [];
  const { impl } = fakeFetch((url, options) => {
    if (!options.method) return { body: { available: true } };
    return new Promise((_done, fail) => {
      posts.push({ signal: options.signal });
      options.signal.addEventListener('abort', () => fail(new Error('aborted')));
    });
  });
  const client = createLlmClient(impl, { timeoutMs: 60 });
  const withSignal = new AbortController();
  const plain = client.fetchConclusion({ a: 3 });
  const aborted = client.fetchConclusion({ a: 3 }, { signal: withSignal.signal });
  await new Promise(done => setTimeout(done, 10));
  withSignal.abort();
  await assert.rejects(aborted, /abort/);
  assert.equal(posts[0].signal.aborted, false, 'the signal-less caller still holds the request');
  /* Таймер таймаута в клиенте unref: без своего таймера процесс теста кончается раньше, чем запрос дождётся таймаута */
  const keepAlive = setTimeout(() => {}, 1000);
  await assert.rejects(plain).finally(() => clearTimeout(keepAlive));
  assert.equal(posts[0].signal.aborted, true, 'the timeout ends it');
});
