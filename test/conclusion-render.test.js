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

function context(rows, from, to, filters = {}, reference = {}) {
  const period = customPeriod(from, to);
  const state = { channel: 'АБМ', filters, focus: '2026-05-04' };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  return { rows, slice: select().rows, previousSlice: [], state, period, reference,
    select, label: (dimension, key) => key, minimumEventRatings: 1 };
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
  assert.match(all.content.textContent, /Максимальный ущерб: ММБ \(-2,000\)/);
  assert.match(all.content.textContent, /04\.05\.26/);
  const filtered = render(context(rows, '2026-05-04', '2026-05-04', { segment: ['СБ'] }));
  assert.doesNotMatch(filtered.content.textContent, /ММБ|Максимальный ущерб/);
  assert.equal(filtered.head.ai, false);
  const earlier = render(context(rows, '2026-05-01', '2026-05-01'));
  assert.doesNotMatch(earlier.content.textContent, /04\.05\.26|Максимальный ущерб/);
});

test('summary includes only matching agent comments, marks AI conditionally, and has accessible event rows', () => {
  const rows = history();
  const ctx = context(rows, '2026-05-04', '2026-05-04');
  const event = insightsOf(ctx)[0];
  assert.ok(event);
  const reference = { insights: [{ date: event.date, channel: event.channel, metric: event.metric,
    dimension: event.dimension, item: event.key, value: tableValue(event), comment: 'Синтетический вывод', importance: 'high' }] };
  const withAnswer = render(context([...rows], '2026-05-04', '2026-05-04', {}, reference));
  assert.match(withAnswer.content.textContent, /Синтетический вывод/);
  assert.equal(withAnswer.head.ai, true);
  assert.equal(withAnswer.content.children.at(-1).getAttribute('role'), 'img');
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
