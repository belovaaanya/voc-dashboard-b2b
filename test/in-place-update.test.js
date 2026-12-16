/*
  Смена состояния обновляет страницу на месте: ни один блок не проходит через скелет загрузки,
  а блок, чьи входы действие не меняет, сохраняет свои DOM-узлы — docs/ui-shell.md
*/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeElement } from './fake-dom.js';
import { startDashboard } from './helpers/dashboard-harness.js';

/* Фикстура мала для снижений VOC: события календаря — синтетические авария и раскатка канала */
/* Вид главной («Для продакта») — в режиме разработчика */
const { document, go, search, settle } = await startDashboard({
  hostname: 'localhost',
  search: '?page=voc',
  reference: (reference) => ({
    ...reference,
    incidents: [{ channel: 'АБМ', date: '2026-04-07', effect: 0.12, product: 'Платежи', description: 'Сбой отправки' }],
    rollouts: [{ channel: 'АБМ', date: '2026-04-09', users: 110, feature: 'Новая форма' }],
  }),
});

const BLOCKS = {
  'voc-channel': 'card--metric-big',
  'voc-segment': 'card--metric-segment',
  'plan-days': 'card--metric-plan-days',
  distribution: 'card--distribution',
  summary: 'card--summary',
  dynamics: 'card--dynamics',
  antidrivers: 'card--antidrivers',
  insights: 'card--insights',
  'verbatim-cards': 'card--verbatim',
};
const METRICS = ['voc-channel', 'voc-segment', 'plan-days', 'distribution'];

const cardsOf = (id) => document.body.querySelectorAll(`.${BLOCKS[id]}`);
const bodyOf = (card) => card.children[1];
const blockOf = (node) => Object.keys(BLOCKS).find((id) => node.closest(`.${BLOCKS[id]}`));

/* Скелет ловится в момент вставки: следующим кадром его уже заменяет содержимое */
const loadingSeen = new Set();
const replaceChildren = FakeElement.prototype.replaceChildren;
const append = FakeElement.prototype.append;
const watch = (parent, nodes) => {
  for (const node of nodes) {
    if (!(node instanceof FakeElement)) continue;
    const loading = node.classList.contains('state--loading') ? node : node.querySelector('.state--loading');
    if (loading) loadingSeen.add(blockOf(parent) ?? 'unknown');
  }
};
FakeElement.prototype.replaceChildren = function (...nodes) { replaceChildren.apply(this, nodes); watch(this, nodes); };
FakeElement.prototype.append = function (...nodes) { append.apply(this, nodes); watch(this, nodes); };

/*
  Мигание — узел карточки, приглушённый и проявляющийся заново; движение при этом разрешено (D-56).
  Ловится любой узел, не только тело: проявление одних данных мимо фильтров (#59) тоже мигание
*/
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const dimmed = new Set();
const animate = FakeElement.prototype.animate;
FakeElement.prototype.animate = function (keyframes, options) {
  const start = [keyframes].flat()[0]?.opacity;
  if (start !== undefined && Number(start) < 1) dimmed.add(blockOf(this) ?? this.className);
  return animate.call(this, keyframes, options);
};

async function act(action) {
  const before = new Map(Object.keys(BLOCKS).flatMap((id) => cardsOf(id).map((card) => [card, { id, content: bodyOf(card).firstElementChild }])));
  loadingSeen.clear();
  dimmed.clear();
  action();
  await settle();
  const kept = new Set(Object.keys(BLOCKS));
  for (const [card, { id, content }] of before) if (bodyOf(card).firstElementChild !== content) kept.delete(id);
  return { loading: [...loadingSeen], dimmed: [...dimmed], kept };
}

const click = (selector, index = 0) => () => {
  const node = document.body.querySelectorAll(selector)[index];
  assert.ok(node, `нет ${selector}`);
  node.dispatch('click', { target: node, currentTarget: node, button: 0 });
};

const keepsAll = (kept, ids, action) => {
  const lost = ids.filter((id) => !kept.has(id));
  assert.deepEqual(lost, [], `${action}: блоки, чьи входы не менялись, пересоздали содержимое`);
};

const BASE = '?page=voc&channel=АБМ&preset=month&from=2026-04-01&to=2026-04-12';
/* Выбор события пишет `focus` и `detailEvent`: от даты зависят только блоки группы аналитики (J-49) */
const DATE_FREE = [...METRICS, 'summary', 'verbatim-cards'];

test('событие календаря: блоки, не зависящие от даты, остаются теми же узлами, скелетов нет', async () => {
  const { loading, dimmed: faded, kept } = await act(click('.insight-row'));
  assert.ok(search().includes('focus='), 'клик выбрал событие');
  assert.deepEqual(loading, [], 'скелет загрузки на выбор события');
  assert.deepEqual(faded, [], 'содержимое карточек приглушилось и проявилось заново');
  keepsAll(kept, DATE_FREE, 'выбор события календаря');
});

test('повторный клик по событию снимает выбор на месте', async () => {
  const { loading, kept } = await act(click('.insight-row[aria-pressed="true"]'));
  assert.ok(!search().includes('focus='), 'клик снял событие');
  assert.deepEqual(loading, []);
  keepsAll(kept, DATE_FREE, 'снятие события календаря');
});

test('дата по URL и снятие её чипом: на месте', async () => {
  const there = await act(() => go(`${BASE}&focus=2026-04-08`));
  assert.deepEqual(there.loading, [], 'скелет загрузки на выбор даты');
  keepsAll(there.kept, DATE_FREE, 'выбор даты');
  const { loading, kept } = await act(click('.focus-chip'));
  assert.deepEqual(loading, []);
  keepsAll(kept, DATE_FREE, 'снятие даты');
});

test('антидрайвер в heatmap: меняются только он и «Топ проблем» (J-128)', async () => {
  await act(() => go(BASE));
  const { loading, dimmed: faded, kept } = await act(click('.heatmap-cell', 2));
  assert.ok(search().includes('driver-key='), 'клик выбрал антидрайвер');
  assert.deepEqual(loading, []);
  assert.deepEqual(faded, [], 'содержимое карточек приглушилось и проявилось заново');
  keepsAll(kept, [...METRICS, 'summary', 'insights'], 'выбор антидрайвера');
});

test('positive control: проявление узла данных внутри карточки ловится', async () => {
  const node = cardsOf('dynamics')[0].querySelector('.card__body').firstElementChild;
  const { dimmed: faded } = await act(() => node.animate([{ opacity: 0 }, { opacity: 1 }], {}));
  assert.deepEqual(faded, ['dynamics']);
});

test('сегментная карточка: срез меняется, но без кадра скелета у отложенных блоков', async () => {
  const { loading, dimmed: faded } = await act(click('.metric__toggle'));
  assert.ok(search().includes('segment='), 'клик применил фильтр сегмента');
  assert.deepEqual(faded, [], 'содержимое карточек приглушилось и проявилось заново');
  assert.deepEqual(loading, [], 'скелет загрузки на смену сегмента');
});

test('смена канала и возврат: без кадра скелета', async () => {
  const there = await act(() => go('?page=voc&channel=НИБ'));
  assert.deepEqual(there.loading, [], 'скелет загрузки на смену канала');
  assert.deepEqual(there.dimmed, [], 'данные карточек проявились заново');
  const back = await act(() => go('?page=voc&channel=АБМ'));
  assert.deepEqual(back.loading, [], 'скелет загрузки на возврат канала');
});

/* Сохранённый блок держит обработчики прошлой отрисовки: его действие не должно откатывать то, что поменяли после */
test('действие сохранённого блока не откатывает более новое состояние', async () => {
  await act(() => go(BASE));
  await act(() => go(`${BASE}&focus=2026-04-08`));
  await act(click('.metric__toggle'));
  const params = new URLSearchParams(search());
  assert.equal(params.get('focus'), '2026-04-08', 'клик по карточке сегмента, отрисованной до выбора даты, снял дату');
  assert.ok(params.get('segment'), 'фильтр сегмента применился');
});

/* Карточка канала при одном сегменте строит своё состояние: копия всего состояния сделала бы её зависимой от даты */
test('выбор события при фильтре сегмента не трогает карточки метрик', async () => {
  await act(() => go(BASE));
  await act(click('.metric__toggle'));
  assert.ok(search().includes('segment='), 'клик применил фильтр сегмента');
  const { kept } = await act(click('.insight-row'));
  assert.ok(search().includes('focus='), 'клик выбрал событие');
  keepsAll(kept, METRICS, 'выбор события после клика по карточке сегмента');
});

/* Ошибка отменяет кадр отложенных блоков: их прежнее содержимое не должно остаться без действий */
test('ошибка до кадра отложенных блоков снимает inert с карточек', async () => {
  await act(() => go(BASE));
  await act(() => {
    go('?page=voc&channel=НИБ&preset=month&from=2026-03-01&to=2026-03-31');
    go('?page=voc&channel=НИБ&preset=custom&from=2026-04-12&to=2026-04-01');
  });
  const inert = Object.keys(BLOCKS).filter((id) => cardsOf(id).some((card) => bodyOf(card).inert));
  assert.deepEqual(inert, []);
  assert.ok(document.body.querySelector('.state--error'), 'positive control: перевёрнутый период — ошибка');
});

test('выбор строки ключевых срезов рисует их сразу: фокус остаётся на строке', async () => {
  go('?page=voc&channel=АБМ&from=2026-04-01&to=2026-04-30');
  await settle();
  const rows = () => cardsOf('antidrivers')[0].querySelectorAll('.heatmap__row-pick');
  const before = rows()[0];
  const { pickKey } = before.dataset;
  before.focus();
  before.click();
  assert.notEqual(rows()[0], before, 'positive control: выбор перерисовал карту');
  assert.equal(document.activeElement.dataset.pickKey, pickKey);
  assert.ok(rows().includes(document.activeElement), 'фокус — в новой карте');
  await settle();
  assert.ok(rows().includes(document.activeElement), 'отложенные блоки его не сбивают');
});
