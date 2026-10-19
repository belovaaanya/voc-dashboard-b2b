import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { summarize } from '../site/js/metrics.js';
import { createSelector } from '../site/js/selection.js';
import { DIMENSIONS } from '../site/js/dimensions.js';
installFakeDocument();
const { tally } = await import('../site/js/blocks/tally.js');

const text = node => readableText(node).replace(/\s/g, ' ');
const negative = (has_feedback, overrides = {}) => rating({ mark: 3, has_feedback, ...overrides });
const render = (slice, previousSlice, state = {}) => {
  let content;
  let blockState;
  tally('negativeFeedbackShare')({
    setHead() {}, setState(value) { blockState = value; }, setContent(value) { content = value; },
  }, { slice, previousSlice, state, verbatim: { status: 'idle' } });
  return { content, blockState };
};

test('feedback tally displays share and pp delta independently of lazy verbatim, with rising coverage positive', () => {
  const { content } = render([negative(true), negative(true), negative(false)], [negative(true), negative(false)]);
  assert.equal(text(content.querySelector('.metric__value')), '66,7 %');
  assert.match(text(content.querySelector('.metric__lead')), /\+16,7 п\. п\./);
  assert.ok(content.querySelector('.tone--positive'));
});

test('feedback tally leaves delta empty when either period has no negative ratings, and keeps true zero', () => {
  const noComparison = render([negative(false)], [rating({ mark: 5 })]);
  assert.equal(text(noComparison.content.querySelector('.metric__value')), '0,0 %');
  assert.ok(noComparison.content.querySelector('.metric__lead--empty'));
  const noDenominator = render([rating({ mark: 4, has_feedback: true })], [negative(true)]);
  assert.equal(text(noDenominator.content.querySelector('.metric__value')), '—');
  assert.ok(noDenominator.content.querySelector('.metric__lead--empty'));
  assert.equal(render([], [negative(true)]).blockState, 'empty');
});

test('feedback tally keeps current metric focus semantics and follows selected channel, filters and period', () => {
  const rows = [negative(true), negative(false), negative(false, { channel: 'НИБ' }), negative(false, { segment: 'КИБ' }),
    negative(false, { appeal_date: '2026-04-01' }), negative(true, { appeal_date: '2026-06-01' })];
  const state = { channel: 'АБМ', filters: { segment: ['ММБ'] }, focus: '2026-05-10' };
  const select = createSelector({ rows, state, period: { from: '2026-05-01', to: '2026-05-31' }, dimensions: DIMENSIONS });
  const current = select();
  assert.equal(summarize(current.rows).negativeFeedbackShare, 50);
  const { content } = render(current.rows, current.previous, state);
  assert.equal(text(content.querySelector('.metric__value')), '50,0 %', 'focus does not alter the existing tally scope');
  assert.match(text(content.querySelector('.metric__lead')), /\+50,0 п\. п\./);
  const local = select({ from: '2026-06-01', to: '2026-06-30' });
  assert.equal(text(render(local.rows, local.previous, state).content.querySelector('.metric__value')), '100,0 %');
});
