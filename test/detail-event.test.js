import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventDetail, normalizeDetailEvent, detailRows, sameDetailEvent } from '../site/js/state/detail-event.js';
import { readState, toSearch } from '../site/js/state/url-state.js';
import { createSelector } from '../site/js/state/selection.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
import { rating } from './helpers/ratings.js';

const event = { kind: 'anomaly', channel: 'АБМ', dimension: 'trigger', key: 'A', date: '2026-05-06', days: ['2026-05-04', '2026-05-05', '2026-05-06'] };
const expected = { channel: 'АБМ', dimension: 'trigger', key: 'A', days: event.days, kind: 'anomaly' };
test('J-21 clicking a series targets all actual days and its cut; rollouts and accidents use available scope', () => {
  assert.deepEqual(eventDetail(event, 'АБМ'), expected);
  assert.deepEqual(eventDetail({ ...event, kind: 'sustained-incident' }, 'АБМ'), { ...expected, kind: 'sustained-incident' });
  assert.deepEqual(eventDetail({ kind: 'rollout', channel: null, date: '2026-05-05', days: ['2026-05-05'], os: 'and' }, 'АБМ'), { channel: 'АБМ', days: ['2026-05-05'], dimension: 'os', key: 'Android', kind:'rollout' });
  assert.equal(eventDetail({ kind: 'incident', product: 'P', date: '2026-05-05', days: ['2026-05-05'] }, 'АБМ').dimension, 'product');
  assert.equal(eventDetail({ kind: 'incident', date: '2026-05-05', days: ['2026-05-05'] }, 'АБМ').dimension, 'channel');
  assert.equal(sameDetailEvent(expected, { ...expected, days: [...event.days].reverse() }), true);
  assert.equal(sameDetailEvent(expected, { ...expected, key: 'B' }), false);
  assert.equal(sameDetailEvent(eventDetail(event,'АБМ'),eventDetail({...event,kind:'sustained-incident'},'АБМ')), false, 'другая вкладка с тем же разрезом и днями — другое событие');
});
test('J-21 detail event narrows only details while the selector and global period remain unchanged', () => {
  const rows = [
    rating({ voc_ccode: 'before', appeal_date: '2026-05-04', operations: ['A'] }),
    rating({ voc_ccode: 'middle', appeal_date: '2026-05-05', operations: ['B'] }),
    rating({ voc_ccode: 'last', appeal_date: '2026-05-06', operations: ['A'] }),
    rating({ voc_ccode: 'after', appeal_date: '2026-05-07', operations: ['A'] }),
  ];
  const period = { from: '2026-05-05', to: '2026-05-31' }, state = { channel: 'АБМ', focus: '2026-05-06', detailEvent: expected };
  const select = createSelector({ rows, period, state, dimensions: DIMENSIONS });
  const context = { rows, state, period, select, slice: select().rows };
  assert.deepEqual(detailRows(context).map(({ voc_ccode }) => voc_ccode), ['before', 'last']);
  assert.equal(select().rows.length, 3, 'событие не становится общим фильтром');
  assert.equal(period.from, '2026-05-05');
  const sparse = { ...context, state: { ...state, detailEvent: { ...expected, days: ['2026-05-04', '2026-05-06'] } } };
  assert.deepEqual(detailRows(sparse).map(({ voc_ccode }) => voc_ccode), ['before', 'last'], 'дни вне серии не подставляются');
});
test('J-21 detail events survive links and reject invalid days or unknown dimensions', () => {
  const restored = readState(toSearch({ channel: 'АБМ', focus: event.date, detailEvent: expected }));
  assert.deepEqual(restored.detailEvent, expected);
  assert.equal(normalizeDetailEvent({ ...expected, days: ['2026-02-30'] }), null);
  assert.equal(normalizeDetailEvent({ ...expected, dimension: 'unexpected' }), null);
  assert.equal(normalizeDetailEvent({ ...expected, key: '' }), null);
});
