/* Входы блока и правка состояния из сохранённого блока — docs/ui-shell.md, «Обновление на месте» */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rebase, sameInputs, watchInputs } from '../site/js/shell/inputs.js';

const STATE = { channel: 'АБМ', preset: 'month', from: '2026-04-01', to: '2026-04-30', filters: {}, focus: null, page: 'voc', local: {} };
const contextOf = (state, extra = {}) => ({ state, slice: [], verbatim: { status: 'idle' }, ...extra });

const painted = (context, draw, options) => {
  const watch = watchInputs(context, options);
  draw(watch.context);
  return watch.inputs();
};

test('прочитанный ключ состояния — вход; непрочитанный — нет', () => {
  const inputs = painted(contextOf(STATE), (context) => context.state.channel);
  assert.equal(sameInputs(inputs, contextOf({ ...STATE, focus: '2026-04-08' })), true, 'дата не прочитана');
  assert.equal(sameInputs(inputs, contextOf({ ...STATE, channel: 'НИБ' })), false, 'positive control: канал прочитан');
});

test('срез и период — входы по ключам среза; у своего периода ещё и local', () => {
  const sliced = painted(contextOf(STATE), (context) => context.slice.length);
  assert.equal(sameInputs(sliced, contextOf({ ...STATE, focus: '2026-04-08' })), true);
  assert.equal(sameInputs(sliced, contextOf({ ...STATE, filters: { segment: ['ММБ'] } })), false);
  assert.equal(sameInputs(sliced, contextOf({ ...STATE, local: { dynamics: { from: 'a', to: 'b' } } })), true, 'общий период не зависит от local');
  const local = painted(contextOf(STATE), (context) => context.period, { local: true });
  assert.equal(sameInputs(local, contextOf({ ...STATE, local: { dynamics: { from: 'a', to: 'b' } } })), false);
});

test('перечисление состояния делает входом всё, включая появление ключа', () => {
  const spread = painted(contextOf(STATE), (context) => ({ ...context.state }));
  assert.equal(sameInputs(spread, contextOf({ ...STATE, focus: '2026-04-08' })), false);
  assert.equal(sameInputs(spread, contextOf({ ...STATE, driver: { key: 'x' } })), false, 'новый ключ');
  assert.equal(sameInputs(spread, contextOf({ ...STATE })), true, 'равное по значению — то же');
});

test('тексты прямой речи — вход только у блока с texts', () => {
  const draw = (context) => context.verbatim.status;
  const plain = painted(contextOf(STATE), draw);
  const texts = painted(contextOf(STATE), draw, { texts: true });
  const loaded = contextOf(STATE, { verbatim: { status: 'ready' } });
  assert.equal(sameInputs(plain, loaded), true);
  assert.equal(sameInputs(texts, loaded), false);
  assert.equal(sameInputs(null, contextOf(STATE)), false, 'без прошлой отрисовки рисуется');
});

test('действие сохранённого блока правит текущее состояние, а не откатывает его', () => {
  const base = { ...STATE };
  const latest = { ...STATE, focus: '2026-04-08', local: { dynamics: { preset: 'custom', from: 'a', to: 'b' } } };
  const next = { ...base, filters: { segment: ['ММБ'] }, local: { ...base.local, verbatim: { preset: 'week', from: 'c', to: 'd' } } };
  assert.deepEqual(rebase(latest, base, next), {
    ...latest,
    filters: { segment: ['ММБ'] },
    local: { dynamics: { preset: 'custom', from: 'a', to: 'b' }, verbatim: { preset: 'week', from: 'c', to: 'd' } },
  });
});

test('правка снимает ключи, снятые действием, и не трогает остальное', () => {
  const base = { ...STATE, local: { verbatim: { from: 'c', to: 'd' } }, detailEvent: { id: 1 } };
  const latest = { ...base, channel: 'НИБ' };
  const { detailEvent: _event, ...withoutEvent } = base;
  const next = { ...withoutEvent, local: {} };
  const { detailEvent: _latestEvent, ...latestWithoutEvent } = latest;
  assert.deepEqual(rebase(latest, base, next), { ...latestWithoutEvent, local: {} });
  assert.equal(rebase(base, base, next), next, 'действие на текущем состоянии — как есть');
});

test('прокрутка области в карточке переживает перерисовку блока; блок, выставивший свою, не перебивается', async () => {
  const { FakeElement, installFakeDocument } = await import('./fake-dom.js');
  const document = installFakeDocument();
  const { keepScroll } = await import(`../site/js/shell/keep-scroll.js?${Date.now()}`);
  const make = (className) => Object.assign(new FakeElement('div'), { className, scrollTop: 0, scrollLeft: 0 });
  const body = make('card__body');
  document.body.append(body);
  const draw = () => {
    const [plain, list] = [make('insight-list scroll-area'), make('insight-list scroll-area')];
    body.replaceChildren(plain, list);
    return list;
  };
  const old = draw();
  old.scrollTop = 120;
  document.dispatch('scroll', { target: old });
  const restore = keepScroll(body);
  const fresh = draw();
  restore();
  assert.equal(fresh.scrollTop, 120, 'вторая лента — на прежнем месте');
  assert.equal(body.children[0].scrollTop, 0, 'первая не тронута');

  document.dispatch('scroll', { target: fresh });
  const keep = keepScroll(body);
  const own = draw();
  own.scrollTop = 40;
  keep();
  assert.equal(own.scrollTop, 40, 'своя прокрутка блока остаётся');
});
