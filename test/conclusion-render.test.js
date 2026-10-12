import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { DIMENSIONS } from '../site/js/dimensions.js';
import { createSelector } from '../site/js/selection.js';
import { customPeriod } from '../site/js/period.js';
import { tableValue } from '../site/js/anomalies.js';
installFakeDocument();
const { renderConclusion } = await import('../site/js/blocks/conclusion.js');
const { insightsOf } = await import('../site/js/blocks/insights.js');

/* Без сервера `start.sh`: блок обязан остаться расчётным синхронно */
const OFFLINE = { cached: () => null, knownAvailability: () => false, fetchConclusion: () => Promise.reject(new Error('offline')) };

function context(rows, from, to, filters = {}, reference = {}) {
  const period = customPeriod(from, to);
  const state = { channel: 'АБМ', filters, focus: '2026-05-04' };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  return { rows, slice: select().rows, previousSlice: [], state, period, reference,
    select, label: (dimension, key) => key, minimumEventRatings: 1, llm: OFFLINE };
}
function render(ctx) {
  const result = {};
  renderConclusion({ setHead(head) { result.head = head; }, setState(state) { result.state = state; },
    setContent(content) { result.content = content; } }, ctx);
  return result;
}
function history() {
  const days = ['2026-04-20', '2026-04-21', '2026-04-22', '2026-04-23', '2026-04-24',
    '2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30', '2026-05-01', '2026-05-04'];
  return days.flatMap(date => ['ММБ', 'СБ'].map(segment => rating({ appeal_date: date,
    segment, operations: [segment], mark: date === '2026-05-04' && segment === 'ММБ' ? 1 : 5 })));
}

test('summary renders current-period damage and real anomaly without previous-period data; filters recompute both', () => {
  const rows = history();
  const all = render(context(rows, '2026-05-04', '2026-05-04'));
  assert.match(all.content.textContent, /Снижение VOC: ММБ/);
  assert.match(all.content.querySelector('.summary-insight').title, /Damage: -2,000/, 'число ущерба — в подсказке (J-07)');
  assert.doesNotMatch(all.content.textContent, /Аномалий нет/, 'аномалия есть, хотя строку заняла причина ущерба');
  const filtered = render(context(rows, '2026-05-04', '2026-05-04', { segment: ['СБ'] }));
  assert.doesNotMatch(filtered.content.textContent, /ММБ|Снижение VOC: /);
  assert.equal(filtered.head.ai, false);
  const earlier = render(context(rows, '2026-05-01', '2026-05-01'));
  assert.doesNotMatch(earlier.content.textContent, /Снижение VOC: /);
});

test('J-07 computed summary SHOULD NOT show agent comments nor the AI marker; event rows stay accessible', () => {
  const rows = history().map(row => ({ ...row, mark: row.segment === 'СБ' ? row.appeal_date === '2026-05-04' ? 5 : 3 : row.mark }));
  const ctx = context(rows, '2026-05-04', '2026-05-04');
  const event = insightsOf(ctx).find(event => event.direction === 'below');
  assert.ok(event);
  const reference = { insights: [{ date: event.date, channel: event.channel, metric: event.metric,
    dimension: event.dimension, item: event.key, value: tableValue(event), comment: 'Синтетический вывод', importance: 'high' }] };
  const withAnswer = render(context([...rows], '2026-05-04', '2026-05-04', {}, reference));
  assert.doesNotMatch(withAnswer.content.textContent, /Синтетический вывод/);
  assert.doesNotMatch(withAnswer.content.querySelectorAll('.summary-insight').map(item => item.title).join(' '), /Синтетический вывод/);
  assert.equal(withAnswer.head.ai, false);
  assert.equal(withAnswer.content.children.at(-1).getAttribute('role'), 'group');
  assert.equal(withAnswer.head.note.title, 'LLM недоступна — расчётный вывод');
  const filtered = render(context([...rows], '2026-05-04', '2026-05-04', { segment: ['ММБ'] }, reference));
  assert.doesNotMatch(filtered.content.textContent, /Синтетический вывод/);
  assert.equal(filtered.head.ai, false);
});

test('summary distinguishes no history and empty data without claiming no anomalies', () => {
  const fresh = [rating({ appeal_date: '2026-05-04' })];
  assert.match(render(context(fresh, '2026-05-04', '2026-05-04')).content.textContent, /Мало истории/);
  const empty = render(context(fresh, '2026-06-01', '2026-06-02'));
  assert.ok(empty.state);
  assert.equal(empty.content, undefined);
});

test('R-51 summary with only a volume rise SHOULD show no «Рост» group and say only volume rose, like the calendar', () => {
  const days = ['2026-04-20', '2026-04-21', '2026-04-22', '2026-04-23', '2026-04-24',
    '2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30', '2026-05-01'];
  const rows = [...days.flatMap(date => [rating({ appeal_date: date }), rating({ appeal_date: date })]),
    ...Array.from({ length: 6 }, () => rating({ appeal_date: '2026-05-04' }))];
  const ctx = context(rows, '2026-05-04', '2026-05-04');
  assert.ok(insightsOf(ctx).length > 0, 'positive control: рост объёма найден');
  const result = render(ctx);
  assert.deepEqual(result.content.children.filter(child => child.getAttribute('role') === 'group').map(group => group.getAttribute('aria-label')), []);
  assert.match(result.content.textContent, /Аномалий нет/);
});

test('J-07 summary: one key cause per type, «Рост» green ↗, «Снижение» red ↘, 3–10 words', () => {
  const rows = history().map(row => ({ ...row, mark: row.segment === 'СБ' ? row.appeal_date === '2026-05-04' ? 5 : 3 : row.mark }));
  const result = render(context(rows, '2026-05-04', '2026-05-04'));
  const groups = result.content.children.filter(child => child.getAttribute('role') === 'group');
  assert.equal(groups.length, 2);
  assert.equal(result.content.children.length, 2, "в теле только две причины: источник — в шапке");
  for (const group of groups) {
    assert.equal(group.getAttribute('role'), 'group');
    const items = group.querySelectorAll('.summary-insight');
    assert.equal(items.length, 1);
    const words = items[0].textContent.split(/\s+/).filter(Boolean).length;
    assert.ok(words >= 2 && words <= 10, `коротко: ${items[0].textContent}`);
    const paths = group.querySelector('.summary-row__icon').children[0].children.map(path => path.getAttribute('d'));
    assert.deepEqual(paths, group.getAttribute('aria-label') === 'Рост'
      ? ['M4.5 11.5 11.5 4.5', 'M6 4.5h5.5V10']
      : ['M4.5 4.5 11.5 11.5', 'M11.5 6v5.5H6']);
    assert.match(group.getAttribute('class'), group.getAttribute('aria-label') === 'Рост' ? /tone--positive/ : /tone--negative/);
  }
  assert.deepEqual(groups.map(group => group.getAttribute('aria-label')), ['Рост', 'Снижение']);
});
