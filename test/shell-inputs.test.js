/* Входы блока и живое состояние сохранённого блока — docs/ui-shell.md, «Обновление на месте» */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameInputs, staleInputs, watchInputs } from '../site/js/shell/inputs.js';

const STATE = { channel: 'АБМ', preset: 'month', from: '2026-04-01', to: '2026-04-30', filters: {}, focus: null, page: 'voc', local: {} };
const contextOf = (state, extra = {}) => ({ state, slice: [], verbatim: { status: 'idle' }, ...extra });

const painted = (context, draw, options) => {
  const watch = watchInputs(context, options);
  draw(watch.context);
  return watch.seal();
};

test('прочитанный ключ состояния — вход; непрочитанный — нет', () => {
  const inputs = painted(contextOf(STATE), (context) => context.state.channel);
  assert.equal(sameInputs(inputs, contextOf({ ...STATE, focus: '2026-04-08' })), true, 'дата не прочитана');
  assert.equal(sameInputs(inputs, contextOf({ ...STATE, channel: 'НИБ' })), false, 'positive control: канал прочитан');
});

test('срез и период — входы по ключам среза; у своего периода ещё и свой local', () => {
  const sliced = painted(contextOf(STATE), (context) => context.slice.length);
  assert.equal(sameInputs(sliced, contextOf({ ...STATE, focus: '2026-04-08' })), true);
  assert.equal(sameInputs(sliced, contextOf({ ...STATE, filters: { segment: ['ММБ'] } })), false);
  assert.equal(sameInputs(sliced, contextOf({ ...STATE, local: { dynamics: { from: 'a', to: 'b' } } })), true, 'общий период не зависит от local');
  const local = painted(contextOf(STATE), (context) => context.period, { local: 'dynamics' });
  assert.equal(sameInputs(local, contextOf({ ...STATE, local: { dynamics: { from: 'a', to: 'b' } } })), false);
  assert.equal(sameInputs(local, contextOf({ ...STATE, local: { verbatim: { from: 'a', to: 'b' } } })), true, 'период другой группы');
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
  assert.equal(sameInputs(texts, contextOf(STATE, { verbatim: { status: 'loading' } })), true, 'запрос текстов блоком — не изменение');
  assert.equal(sameInputs(null, contextOf(STATE)), false, 'без прошлой отрисовки рисуется');
  assert.equal(sameInputs(staleInputs(), contextOf(STATE)), false, 'просроченные входы не совпадают ни с чем');
});

test('обработчик сохранённого блока строит следующее состояние от текущего, а не от состояния своей отрисовки', () => {
  let latest = STATE;
  const watch = watchInputs(contextOf(STATE), { latest: () => latest });
  watch.context.state.channel;
  const onPick = (focus) => ({ ...watch.context.state, focus });
  const inputs = watch.seal();
  latest = { ...STATE, local: { dynamics: { preset: 'custom', from: 'a', to: 'b' } }, filters: { segment: ['ММБ'] } };
  assert.deepEqual(onPick('2026-04-08'), { ...latest, focus: '2026-04-08' }, 'период группы и фильтр не откатываются');
  assert.equal(sameInputs(inputs, contextOf({ ...latest, focus: '2026-04-09', driver: { key: 'x' } })), true, 'копия состояния в обработчике — не вход');
  assert.equal(sameInputs(inputs, contextOf({ ...latest, channel: 'НИБ' })), false, 'positive control: прочитанный при отрисовке канал');
});

test('чтение после отрисовки записывает значение, которое было при чтении', () => {
  let latest = STATE;
  const watch = watchInputs(contextOf(STATE), { latest: () => latest });
  const inputs = watch.seal();
  latest = { ...STATE, focus: '2026-04-08' };
  assert.equal(watch.context.state.focus, '2026-04-08');
  assert.equal(sameInputs(inputs, contextOf(latest)), true, 'прочитанное совпадает с текущим');
  assert.equal(sameInputs(inputs, contextOf(STATE)), false, 'positive control: возврат даты — изменение');
});

test('перечисление без копии после отрисовки не прячет следующее чтение', () => {
  const watch = watchInputs(contextOf(STATE), { latest: () => STATE });
  const inputs = watch.seal();
  Object.keys(watch.context.state);
  Object.hasOwn(watch.context.state, 'focus');
  assert.equal(watch.context.state.focus, null);
  assert.equal(sameInputs(inputs, contextOf({ ...STATE, focus: '2026-04-08' })), false, 'дата прочитана своей перерисовкой');
});

test('режим аналитика — вход по странице', () => {
  const inputs = painted(contextOf(STATE, { analyst: false }), (context) => context.analyst);
  assert.equal(sameInputs(inputs, contextOf({ ...STATE, page: 'analyst' }, { analyst: true })), false);
  assert.equal(sameInputs(inputs, contextOf({ ...STATE, focus: '2026-04-08' }, { analyst: false })), true);
});

test('J-?: шаг карточки — вход по её ключу: шаг «Топ проблем» не перерисовывает график и наоборот', () => {
  const problems = painted(contextOf(STATE, { step: 'week', stepKey: 'problemsStep' }), (context) => context.step);
  assert.equal(sameInputs(problems, contextOf({ ...STATE, step: 'day' })), true, 'шаг графика — не вход «Топ проблем»');
  assert.equal(sameInputs(problems, contextOf({ ...STATE, problemsStep: 'month' })), false, 'positive control: свой шаг');
  const chart = painted(contextOf(STATE, { step: 'day', stepKey: 'step' }), (context) => context.stepIsAuto);
  assert.equal(sameInputs(chart, contextOf({ ...STATE, problemsStep: 'month' })), true);
  assert.equal(sameInputs(chart, contextOf({ ...STATE, step: 'week' })), false);
});
