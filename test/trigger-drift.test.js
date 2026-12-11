/* «Сдвиг триггеров за квартал»: отрыв от канала и сдвиг за квартал — docs/blocks-trigger-drift.md */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };
globalThis.requestAnimationFrame ??= () => 1;
const { EMPTY, createBlock } = await import('../site/js/shell/block.js');
const { renderTriggerDrift } = await import('../site/js/blocks/trigger-drift.js');
const { COMMON_MEDIAN, COMMON_NONE, DOWN, DRIFT_HISTORY_WEEKS, DRIFT_WEEKS, FEW, FLAT, GROUPS, HIGH_DOWN, HIGH_UP, LOW_DOWN, LOW_UP, UP, driftExtent, driftGroups, triggerDrift } = await import('../site/js/core/trigger-drift.js');
const { shiftDay } = await import('../site/js/core/dates.js');

const FIRST_MONDAY = '2026-01-05';
const mondayOf = (week) => shiftDay(FIRST_MONDAY, 7 * week);
const lastSunday = (weeks) => shiftDay(FIRST_MONDAY, 7 * weeks - 1);
/* 40 оценок в неделю: «ровно» — 20 пятёрок и 20 четвёрок (4,5), «плохо» — 20 / 10 / 10 единиц (3,75) */
const STEADY = [...Array(20).fill(5), ...Array(20).fill(4)];
const POOR = [...Array(20).fill(5), ...Array(10).fill(4), ...Array(10).fill(1)];
const week = (index, trigger, marks) => marks.map((mark) => rating({ appeal_date: mondayOf(index), mark, operations: [trigger] }));
/* weeks недель; markOf(trigger, неделя) — оценки триггера в неделю */
function history(weeks, triggers, markOf) {
  return Array.from({ length: weeks }, (_, index) => triggers.flatMap((trigger) => week(index, trigger, markOf(trigger, index)))).flat();
}
const WEEKS = DRIFT_HISTORY_WEEKS;
const TO = lastSunday(WEEKS);
/* «Сбой» хуже с недели, после которой у последней и предпоследней недели прошлое окно ровное, а текущее — уже нет */
const DROP_FROM = WEEKS - DRIFT_WEEKS - 1;
const dropping = (trigger, index) => (trigger === 'Сбой' && index >= DROP_FROM ? POOR : STEADY);

test('ядро: отрыв — от остального канала без самого триггера, сдвиг — к прошлому кварталу', () => {
  const drift = triggerDrift(history(WEEKS, ['Вход', 'Платёж', 'Сбой'], dropping), { to: TO });
  assert.equal(drift.status, 'ready');
  const fault = drift.items.find(({ code }) => code === 'Сбой');
  assert.ok(Math.abs(fault.x - (3.75 - 4.5)) < 1e-9, 'с самим триггером в базе отрыв был бы меньше');
  assert.ok(fault.y < 0 && fault.verdict === DOWN);
  assert.equal(fault.confirmed, true, 'вниз и на прошлой неделе');
  assert.equal(fault.group, LOW_DOWN);
  for (const code of ['Вход', 'Платёж']) {
    const item = drift.items.find((entry) => entry.code === code);
    assert.equal(item.verdict, FLAT);
    assert.equal(item.group, null);
  }
  assert.deepEqual(drift.now, { from: mondayOf(WEEKS - DRIFT_WEEKS), to: TO });
});

test('ядро: общий сдвиг канала вычтен — провал у всех сразу ничего не отмечает', () => {
  const everyone = (trigger, index) => (index >= DROP_FROM ? POOR : STEADY);
  const drift = triggerDrift(history(WEEKS, ['Вход', 'Платёж', 'Сбой'], everyone), { to: TO });
  /* Неделя начала провала — ещё в прошлом квартале: он хуже ровного на 0,75 / 13 */
  assert.ok(Math.abs(drift.common - (3.75 - 4.5) * (DRIFT_WEEKS - 1) / DRIFT_WEEKS) < 1e-9, 'медиана изменений — общий сдвиг');
  assert.deepEqual(drift.items.map(({ verdict }) => verdict), [FLAT, FLAT, FLAT]);
});

test('ядро: сдвиг одну неделю не подтверждён, рост выше канала — своя группа', () => {
  const lastWeekOnly = (trigger, index) => (trigger === 'Сбой' && index === WEEKS - 1 ? Array(40).fill(1) : STEADY);
  const fault = triggerDrift(history(WEEKS, ['Вход', 'Платёж', 'Сбой'], lastWeekOnly), { to: TO }).items.find(({ code }) => code === 'Сбой');
  assert.equal(fault.verdict, DOWN);
  assert.equal(fault.confirmed, false);
  assert.equal(fault.group, null);
  const rising = (trigger, index) => (trigger === 'Сбой' && index < DROP_FROM ? POOR : trigger === 'Вход' && index >= DROP_FROM ? Array(40).fill(5) : STEADY);
  /* Двигается меньшинство — медиана остаётся у ровных */
  const groups = driftGroups(triggerDrift(history(WEEKS, ['Вход', 'Платёж', 'Выписка', 'Кредит', 'Сбой'], rising), { to: TO }).items);
  assert.deepEqual(groups.map(({ group }) => group).sort(), [HIGH_UP, 'low-up'].sort());
});

test('ядро: короткая история и мало оценок — свои состояния, а не пустой портрет', () => {
  assert.deepEqual(triggerDrift(history(WEEKS - 1, ['Вход'], () => STEADY), { to: lastSunday(WEEKS - 1) }), { status: 'short', weeks: WEEKS - 1, needed: WEEKS });
  const thin = triggerDrift(history(WEEKS, ['Вход', 'Платёж'], () => [5, 4, 5]), { to: TO });
  assert.equal(thin.status, 'few');
  const mixed = triggerDrift(history(WEEKS, ['Вход', 'Платёж', 'Редкий'], (trigger) => (trigger === 'Редкий' ? [5] : STEADY)), { to: TO });
  assert.equal(mixed.items.find(({ code }) => code === 'Редкий').verdict, FEW);
});

test('ядро: оценка с повтором триггера считается один раз; оценки позже конца периода не участвуют', () => {
  const rows = history(WEEKS, ['Вход', 'Сбой'], dropping);
  const doubled = rows.map((row) => ({ ...row, operations: [...row.operations, ...row.operations] }));
  const later = rating({ appeal_date: shiftDay(TO, 3), mark: 1, operations: ['Вход'] });
  const base = triggerDrift(rows, { to: TO });
  const same = triggerDrift([...doubled, later], { to: TO });
  assert.deepEqual(same.items.map(({ code, voc, count }) => [code, voc, count]), base.items.map(({ code, voc, count }) => [code, voc, count]));
});

test('ядро: хвост — прошлые недели до текущей, шкала — на всю историю', () => {
  const drift = triggerDrift(history(WEEKS + 5, ['Вход', 'Платёж', 'Сбой'], dropping), { to: lastSunday(WEEKS + 5) });
  const fault = drift.items.find(({ code }) => code === 'Сбой');
  assert.ok(fault.tail.length > 0 && fault.tail.every(({ week: index }) => index < WEEKS + 4));
  assert.equal(drift.historyOf('Сбой').at(-1).week, WEEKS + 4);
  const extent = driftExtent(drift);
  assert.ok(extent.x >= Math.abs(fault.x) && extent.y >= Math.max(...drift.historyOf('Сбой').map(({ y }) => Math.abs(y))));
});

test('ядро: отметка не зависит от порядка триггеров (медиана, а не первый)', () => {
  const rows = history(WEEKS, ['Сбой', 'Вход', 'Платёж'], dropping);
  const verdicts = (list) => Object.fromEntries(triggerDrift(list, { to: TO }).items.map(({ code, verdict }) => [code, verdict]));
  assert.deepEqual(verdicts(rows), verdicts([...rows].reverse()));
  assert.equal(verdicts(rows)['Сбой'], DOWN);
  assert.notEqual(verdicts(rows)['Вход'], UP, 'падение одного триггера не делает остальных «растущими»');
});

/* k четвёрок из 40 в неделю становятся тройками: сдвиг ≈ 0,65·k ошибок — k = 3 ещё разброс, k = 5 уже сдвиг */
const softened = (k) => [...Array(20).fill(5), ...Array(20 - k).fill(4), ...Array(k).fill(3)];
const softDrop = (k) => (trigger, index) => (trigger === 'Сбой' && index >= DROP_FROM ? softened(k) : STEADY);

test('ядро: порог — две стандартные ошибки разности кварталов', () => {
  const verdict = (k) => triggerDrift(history(WEEKS, ['Вход', 'Платёж', 'Выписка', 'Сбой'], softDrop(k)), { to: TO }).items.find(({ code }) => code === 'Сбой');
  const below = verdict(3);
  assert.equal(below.verdict, FLAT, `${below.y / below.se} ошибок — ещё разброс`);
  assert.ok(Math.abs(below.y / below.se) > 1.9, 'у самого порога: при меньшей ошибке или пороге 1 уже был бы сдвиг');
  const above = verdict(5);
  assert.equal(above.verdict, DOWN, `${above.y / above.se} ошибок — сдвиг`);
  assert.ok(Math.abs(above.y / above.se) < 3.5, 'при пороге 4 сдвига бы не было');
});

test('ядро: ровный триггер без разброса — «без сдвига», а не рост', () => {
  const fives = (trigger) => (trigger === 'Пятёрки' ? Array(40).fill(5) : STEADY);
  const item = triggerDrift(history(WEEKS, ['Вход', 'Платёж', 'Пятёрки'], fives), { to: TO }).items.find(({ code }) => code === 'Пятёрки');
  assert.equal(item.se, 0);
  assert.equal(item.verdict, FLAT);
  assert.equal(item.group, null);
});

test('ядро: подтверждение — тот же знак на прошлой неделе, а не любой сдвиг', () => {
  /* Провал на предпоследней неделе, на последней — много пятёрок: сдвиг вниз сменился сдвигом вверх */
  const flip = (trigger, index) => (trigger !== 'Сбой' ? STEADY : index === WEEKS - 2 ? Array(40).fill(1) : index === WEEKS - 1 ? Array(800).fill(5) : STEADY);
  const drift = triggerDrift(history(WEEKS, ['Вход', 'Платёж', 'Выписка', 'Сбой'], flip), { to: TO });
  assert.equal(drift.historyOf('Сбой').at(-2).verdict, DOWN);
  const fault = drift.items.find(({ code }) => code === 'Сбой');
  assert.equal(fault.verdict, UP);
  assert.equal(fault.confirmed, false);
});

test('ядро: новый триггер без прошлого квартала — «мало оценок», а не пропадает; без остального канала — свой статус', () => {
  const fresh = (trigger, index) => (trigger === 'Новый' ? (index >= WEEKS - 3 ? STEADY : []) : STEADY);
  const item = triggerDrift(history(WEEKS, ['Вход', 'Платёж', 'Новый'], fresh), { to: TO }).items.find(({ code }) => code === 'Новый');
  assert.equal(item?.verdict, FEW);
  assert.equal(triggerDrift(history(WEEKS, ['Вход'], () => STEADY), { to: TO }).status, 'alone', 'фильтр по одному триггеру');
});

test('ядро: «мало оценок» — по каждому кварталу, а не по одному текущему', () => {
  const faded = (trigger, index) => (trigger === 'Редкий' ? (index < DROP_FROM ? [5] : STEADY) : STEADY);
  assert.equal(triggerDrift(history(WEEKS, ['Вход', 'Платёж', 'Редкий'], faded), { to: TO }).items.find(({ code }) => code === 'Редкий').verdict, FEW);
});

test('ядро: «мало оценок» в медиану и шкалу не входят', () => {
  /* У редкого изменение +4: в медиане четырёх оно сдвинуло бы общий сдвиг к нулю */
  const rare = (trigger, index) => (trigger === 'Редкий' ? (index >= DROP_FROM ? [5, 5] : [1, 1]) : trigger !== 'Вход' && index >= DROP_FROM ? POOR : STEADY);
  const drift = triggerDrift(history(WEEKS, ['Вход', 'Платёж', 'Выписка', 'Редкий'], rare), { to: TO });
  const change = (code) => drift.items.find((item) => item.code === code).change;
  assert.ok(Math.abs(drift.common - change('Платёж')) < 1e-9, 'медиана трёх — у падающих');
  assert.equal(drift.commonBasis, COMMON_MEDIAN);
  assert.ok(driftExtent(drift).x < 1, 'выброс редкого триггера не растягивает шкалу');
});

test('ядро: группы — в порядке внимания, внутри — от сильного сдвига', () => {
  const item = (code, group, y) => ({ code, group, y });
  const groups = driftGroups([item('a', HIGH_UP, 0.1), item('b', LOW_DOWN, -0.1), item('c', LOW_DOWN, -0.3), item('d', HIGH_DOWN, -0.2), item('e', LOW_UP, 0.2), item('f', null, -0.9)]);
  assert.deepEqual(GROUPS, [LOW_DOWN, HIGH_DOWN, LOW_UP, HIGH_UP]);
  assert.deepEqual(groups.map(({ group, items }) => [group, items.map(({ code }) => code)]), [[LOW_DOWN, ['c', 'b']], [HIGH_DOWN, ['d']], [LOW_UP, ['e']], [HIGH_UP, ['a']]]);
});

const FILTERS = { segment: [], operation: [], os: [] };
function blockContext(rows, { to = TO, filters = FILTERS } = {}) {
  return {
    slice: rows.filter((row) => row.appeal_date <= to),
    rows,
    label: (dimension, code) => `${code}*`,
    period: { from: shiftDay(to, -30), to },
    state: { filters },
    select: ({ from, to: end }) => ({ rows: rows.filter((row) => row.appeal_date >= from && row.appeal_date <= end) }),
  };
}
const READY = history(WEEKS, ['Вход', 'Платёж', 'Выписка', 'Сбой'], dropping);
function rendered(rows, options) {
  const block = createBlock({ id: 'trigger-drift', title: 'Сдвиг триггеров за квартал' });
  renderTriggerDrift(block, blockContext(rows, options));
  return block.element;
}

test('блок: пустой срез — EMPTY; короткая история и мало оценок — свои тексты', () => {
  const block = createBlock({ id: 'trigger-drift', title: 'Сдвиг триггеров за квартал' });
  const states = [];
  block.setState = (state) => states.push(state);
  renderTriggerDrift(block, blockContext([]));
  assert.deepEqual(states, [EMPTY]);
  const short = history(WEEKS - 1, ['Вход'], () => STEADY);
  assert.match(readableText(rendered(short, { to: lastSunday(WEEKS - 1) })), /Мало истории для квартала.*27\sнедель.*26\sнедель/s);
  const thin = history(WEEKS, ['Вход'], () => [5, 4]);
  assert.doesNotMatch(readableText(rendered(thin)), /Снимите/, 'без фильтров снимать нечего');
  assert.match(readableText(rendered(thin, { filters: { ...FILTERS, segment: ['ММБ'] } })), /Мало оценок\sу\sтриггеров.*Снимите часть фильтров/s);
});

test('блок: пояснение, группы списка и строка — имя, сдвиг, VOC, отрыв и оценки', () => {
  const card = rendered(READY);
  const text = readableText(card);
  assert.match(text, /куда его сдвинуло за квартал.*Общее изменение канала вычтено/s);
  assert.match(text, /Ниже канала и ухудшается.*Сбой\*.*Без заметного сдвига/s);
  const row = card.querySelectorAll('.trigger-drift__row').find((item) => item.dataset.code === 'Сбой');
  for (const part of ['Сбой*', '−0,69', 'VOC 3,75', 'к остальному каналу −0,75', '520\u00a0оценок']) assert.ok(readableText(row).includes(part), `${part}: ${readableText(row)}`);
});

test('блок: выбор строкой ставит чип, повторный клик и Escape снимают', () => {
  const card = rendered(READY);
  const row = () => card.querySelectorAll('.trigger-drift__row').find((item) => item.dataset.code === 'Сбой');
  row().click();
  assert.equal(row().getAttribute('aria-pressed'), 'true');
  assert.match(readableText(card.querySelector('.focus-chip')), /Триггер.*Сбой\*/s);
  row().click();
  assert.equal(row().getAttribute('aria-pressed'), 'false');
  row().click();
  card.querySelector('.trigger-drift').dispatch('keydown', { key: 'Escape' });
  assert.equal(row().getAttribute('aria-pressed'), 'false');
  assert.equal(card.querySelector('.focus-chip'), null);
});

/* Сцене нужен размер: без него портрет не рисуется и проверять нечего */
function drawn(rows, options) {
  const saved = globalThis.ResizeObserver;
  let observed = null;
  globalThis.ResizeObserver = class { constructor(redraw) { this.redraw = redraw; } observe(stage) { observed = { stage, redraw: this.redraw }; } disconnect() {} };
  try {
    const card = rendered(rows, options);
    globalThis.document.body.append(card);
    Object.assign(observed.stage, { clientWidth: 900, clientHeight: 480 });
    observed.redraw();
    return card;
  } finally {
    globalThis.ResizeObserver = saved;
  }
}

test('блок: на портрете знак по направлению, подпись у подтверждённого, выбор глушит остальных и рисует историю', () => {
  const card = drawn(READY);
  const marks = card.querySelectorAll('.trigger-drift__mark');
  assert.equal(marks.length, 4);
  const fault = marks.find((mark) => mark.dataset.code === 'Сбой');
  assert.ok(fault.classList.contains('tone--negative'));
  assert.match(fault.getAttribute('d'), /^M-\S+ -\S+L\S+ -\S+L0 \S+Z$/, 'треугольник острием вниз');
  assert.ok(marks.filter((mark) => mark.dataset.code !== 'Сбой').every((mark) => mark.classList.contains('tone--neutral')));
  assert.deepEqual(card.querySelectorAll('.trigger-drift__label').map((label) => label.textContent), ['Сбой*']);
  const svg = card.querySelector('.trigger-drift__svg');
  const layer = (name) => [...svg.children].findIndex((child) => child.classList.contains(name));
  assert.deepEqual(card.querySelectorAll('.trigger-drift__halo').map((halo) => halo.textContent), ['Сбой*'], 'ореол — копия подписи');
  assert.ok(layer('trigger-drift__halos') >= 0 && layer('trigger-drift__halos') < layer('trigger-drift__labels'), 'ореолы под подписями');
  fault.dispatch('click', { stopPropagation() {} });
  assert.ok(card.querySelector('.trigger-drift__trace'), 'история выбранного');
  assert.equal(card.querySelectorAll('.trigger-drift__mark.is-muted').length, 3);
  card.querySelector('.trigger-drift__stage').click();
  assert.equal(card.querySelector('.trigger-drift__trace'), null, 'клик мимо точки снимает выбор');
});

/* Рост подтверждён, сбой — первая неделя, у редкого — выброс за шкалу */
const MIXED = history(WEEKS, ['Редкий', 'Вход', 'Платёж', 'Выписка', 'Рост', 'Сбой'], (trigger, index) => {
  if (trigger === 'Рост') return index >= DROP_FROM ? Array(40).fill(5) : STEADY;
  if (trigger === 'Сбой') return index === WEEKS - 1 ? Array(40).fill(1) : STEADY;
  if (trigger === 'Редкий') return [1, 2];
  return STEADY;
});

test('блок: рост — треугольник вверх, первая неделя — полый знак и свой раздел, редкий — в поле', () => {
  const card = drawn(MIXED);
  const mark = (code) => card.querySelectorAll('.trigger-drift__mark').find((item) => item.dataset.code === code);
  assert.ok(mark('Рост').classList.contains('tone--positive'));
  assert.match(mark('Рост').getAttribute('d'), /^M-\S+ \d\S*L\S+ \d\S*L0 -\S+Z$/, 'треугольник острием вверх');
  assert.ok(mark('Сбой').classList.contains('is-early'));
  assert.ok(!mark('Рост').classList.contains('is-early'));
  const [x, y] = mark('Редкий').getAttribute('transform').match(/-?[\d.]+/g).map(Number);
  assert.ok(x >= 0 && x <= 900 && y >= 0 && y <= 480, `редкий внутри поля: ${x} ${y}`);
  const text = readableText(card);
  assert.match(text, /Выше канала и улучшается.*Рост\*.*Первая неделя, ждём подтверждения.*Сбой\*.*Без заметного сдвига.*Вход\*.*Редкий\*/s, '«мало оценок» — в конце раздела');
  assert.match(text, /Серым кругом без заливки — 1\sтриггер: меньше 390\sоценок в одном из кварталов/);
});

test('блок: клик по точке ставит фокус на портрет — Escape снимает; крестик чипа возвращает фокус на строку', () => {
  const card = drawn(READY);
  const stage = card.querySelector('.trigger-drift__stage');
  card.querySelectorAll('.trigger-drift__mark').find((mark) => mark.dataset.code === 'Сбой').dispatch('click', { stopPropagation() {} });
  assert.equal(globalThis.document.activeElement, stage);
  assert.ok(card.querySelector('.trigger-drift').contains(stage), 'фокус внутри блока — Escape доходит до его обработчика');
  card.querySelector('.trigger-drift').dispatch('keydown', { key: 'Escape' });
  assert.equal(card.querySelector('.focus-chip'), null);
  const row = () => card.querySelectorAll('.trigger-drift__row').find((item) => item.dataset.code === 'Сбой');
  row().click();
  const chip = card.querySelector('.focus-chip');
  chip.focus();
  chip.click();
  assert.equal(card.querySelector('.focus-chip'), null);
  assert.equal(globalThis.document.activeElement, row());
});

test('блок: фильтр по одному триггеру — «Не с чем сравнить»', () => {
  assert.match(readableText(rendered(history(WEEKS, ['Вход'], () => STEADY))), /Не\sс\sчем сравнить/);
});

test('блок: след — точки по неделям только у сдвинувшегося, к прошлому мельче', () => {
  const card = drawn(history(WEEKS + 5, ['Вход', 'Платёж', 'Выписка', 'Сбой'], dropping), { to: lastSunday(WEEKS + 5) });
  const trail = card.querySelectorAll('.trigger-drift__trail');
  assert.ok(trail.length > 1, `точек следа: ${trail.length}`);
  assert.ok(trail.every((dot) => dot.classList.contains('tone--negative')), 'у ровных следа нет');
  const radii = trail.map((dot) => Number(dot.getAttribute('r')));
  assert.ok(radii.every((r, index) => index === 0 || r >= radii[index - 1]) && radii[0] < radii.at(-1), `к прошлому мельче: ${radii}`);
});

/* Разрезы: элементы оценки — из той же оценки, что и триггер; history() пишет имя в operations, тут его переносим */
const withField = (rows, place) => rows.map((row) => ({ ...row, ...place(row.operations[0]) }));
const { PRODUCT_CUT, ROLE_CUT, TRIGGER_CUT, VERSION_DRIFT_CUT, driftCuts } = await import('../site/js/core/trigger-drift.js');

test('разрезы: порядок как у антидрайверов, версии — только у АБМ с номерами версий', () => {
  const versioned = [rating({ channel: 'АБМ', app_version: '12.1', device_os: 'ios' })];
  assert.deepEqual(driftCuts(versioned, 'АБМ'), [TRIGGER_CUT, PRODUCT_CUT, ROLE_CUT, VERSION_DRIFT_CUT]);
  assert.deepEqual(driftCuts(versioned.map((row) => ({ ...row, channel: 'НИБ' })), 'НИБ'), [TRIGGER_CUT, PRODUCT_CUT, ROLE_CUT]);
  assert.deepEqual(driftCuts([rating({ channel: 'АБМ' })], 'АБМ'), [TRIGGER_CUT, PRODUCT_CUT, ROLE_CUT], 'сборка без версий');
});

test('разрез «Продукты»: продукт — по справочнику операций канала, оценка входит в продукт один раз', () => {
  /* Два триггера одного продукта сливаются: «Сбой» тянет вниз весь «Платежи» */
  const reference = { operations: { АБМ: { Вход: { product: 'Доступ' }, Сбой: { product: 'Платежи' }, Платёж: { product: 'Платежи' }, Выписка: { product: 'Счета' }, Кредит: { product: 'Кредиты' } } } };
  const rows = history(WEEKS, ['Вход', 'Платёж', 'Выписка', 'Кредит', 'Сбой'], dropping);
  const drift = triggerDrift(rows, { to: TO, cut: PRODUCT_CUT, reference, channel: 'АБМ' });
  assert.equal(drift.status, 'ready');
  assert.equal(drift.cut, PRODUCT_CUT);
  assert.deepEqual(drift.items.map(({ code }) => code).sort(), ['Доступ', 'Кредиты', 'Платежи', 'Счета']);
  const payments = drift.items.find(({ code }) => code === 'Платежи');
  assert.equal(payments.count, 2 * 40 * DRIFT_WEEKS);
  assert.equal(payments.verdict, DOWN);
  assert.equal(payments.against, null, 'база продукта — свой прошлый квартал');
  const doubled = rows.map((row) => (row.operations[0] === 'Сбой' ? { ...row, operations: ['Сбой', 'Платёж'] } : row));
  assert.equal(triggerDrift(doubled, { to: TO, cut: PRODUCT_CUT, reference, channel: 'АБМ' }).items.find(({ code }) => code === 'Платежи').count, payments.count, 'два триггера одного продукта — одна оценка');
  assert.notEqual(triggerDrift(rows, { to: TO }), drift, 'кэш разделяет разрезы одного массива');
});

test('разрез «Роли»: правила «VOC ролей» канала — Фин.эксперт АБМ без роли в СБ и КИБ, Альфа-Босс АБМ вне выгрузки', () => {
  const place = {
    Вход: { role: 'Предприниматель' },
    Платёж: { role: 'Бухгалтер' },
    Выписка: { role: null, segment: 'КИБ' },
    Сбой: { role: 'Альфа-Босс' },
    Кредит: { role: null, segment: 'ММБ' },
  };
  const rows = withField(history(WEEKS, Object.keys(place), (trigger, index) => (trigger === 'Платёж' && index >= DROP_FROM ? POOR : STEADY)), (trigger) => place[trigger]);
  const abm = triggerDrift(rows, { to: TO, cut: ROLE_CUT, channel: 'АБМ' });
  assert.deepEqual(abm.items.map(({ code }) => code).sort(), ['Бухгалтер', 'Предприниматель', 'Фин.эксперт']);
  assert.equal(abm.items.find(({ code }) => code === 'Бухгалтер').verdict, DOWN);
  const fin = abm.items.find(({ code }) => code === 'Фин.эксперт');
  assert.equal(fin.count, 40 * DRIFT_WEEKS, 'без роли вне СБ и КИБ — не Фин.эксперт');
  /* В НИБ Альфа-Босс — оценки со своей ролью */
  const nib = triggerDrift(rows.map((row) => ({ ...row, channel: 'НИБ' })), { to: TO, cut: ROLE_CUT, channel: 'НИБ' });
  assert.ok(nib.items.some(({ code }) => code === 'Альфа-Босс'));
});

test('разрез «Версии»: база — ближайшая младшая версия той же ОС за оба квартала, а не свой прошлый квартал', () => {
  /* Android 12.1 жил весь полугод, 12.2 вышел в этом квартале и хуже; iOS 12.2 — другая ОС, базой Android не служит */
  const place = {
    A121: { app_version: '12.1', device_os: 'and' },
    A122: { app_version: '12.2', device_os: 'and' },
    A120: { app_version: '12.0.9', device_os: 'android' },
    I121: { app_version: '12.1', device_os: 'ios' },
    I122: { app_version: '12.2', device_os: 'ios' },
    Bare: { app_version: '', device_os: 'ios' },
  };
  const fresh = DROP_FROM + 1;
  const marks = (trigger, index) => {
    if (trigger === 'A122') return index >= fresh ? POOR : [];
    if (trigger === 'I122') return index >= fresh ? STEADY : [];
    return STEADY;
  };
  const rows = withField(history(WEEKS, Object.keys(place), marks), (trigger) => place[trigger]);
  const drift = triggerDrift(rows, { to: TO, cut: VERSION_DRIFT_CUT, channel: 'АБМ' });
  assert.equal(drift.status, 'ready');
  assert.deepEqual(drift.items.map(({ code }) => code).sort(), ['Android 12.0.9', 'Android 12.1', 'Android 12.2', 'iOS 12.1', 'iOS 12.2'], 'без номера — не версия портрета');
  const item = (code) => drift.items.find((entry) => entry.code === code);
  assert.equal(item('Android 12.2').against, 'Android 12.1');
  assert.ok(Math.abs(item('Android 12.2').change - (3.75 - 4.5)) < 1e-9, 'к младшей версии, а не к пустому прошлому кварталу');
  assert.equal(item('Android 12.2').verdict, DOWN);
  assert.equal(item('iOS 12.2').against, 'iOS 12.1');
  assert.equal(item('Android 12.1').against, 'Android 12.0.9', '12.0.9 младше 12.1 покомпонентно');
  assert.equal(item('Android 12.0.9').verdict, FEW, 'самой младшей не с чем сравнить');
  assert.equal(item('Android 12.0.9').against, null);
  assert.equal(triggerDrift(rows, { to: TO, cut: VERSION_DRIFT_CUT, channel: 'НИБ' }).status, 'few', 'у другого канала версий нет');
});

test('разрез «Версии»: младшая версия с малым числом оценок пропускается — база следующая', () => {
  const place = { Old: { app_version: '11.0', device_os: 'and' }, Beta: { app_version: '11.5', device_os: 'and' }, New: { app_version: '12.0', device_os: 'and' }, Other: { app_version: '1.0', device_os: 'ios' } };
  const rows = withField(history(WEEKS, Object.keys(place), (trigger) => (trigger === 'Beta' ? [5] : STEADY)), (trigger) => place[trigger]);
  const drift = triggerDrift(rows, { to: TO, cut: VERSION_DRIFT_CUT, channel: 'АБМ' });
  assert.equal(drift.items.find(({ code }) => code === 'Android 12.0').against, 'Android 11.0');
});

/* Разрез — память страницы: тест возвращает «Триггеры», чтобы не менять соседей */
/* Доступное имя таба с полной подписью — «Версии — Версии приложения»: сравниваем видимую часть */
const tabName = (tab) => readableText(tab).split(' — ')[0];
const tabOf = (card, text) => card.querySelectorAll('[role="tab"]').find((tab) => tabName(tab) === text);
const titleOf = (card) => readableText(card.querySelector('.card__title'));
function withCut(rows, options, cutTab, check) {
  const block = createBlock({ id: 'trigger-drift', title: 'Сдвиг триггеров за квартал' });
  const context = { ...blockContext(rows, options), ...options?.extra };
  renderTriggerDrift(block, context);
  try {
    tabOf(block.element, cutTab).click();
    check(block.element);
  } finally {
    tabOf(block.element, 'Триггеры')?.click();
  }
}
const PRODUCTS = { operations: { АБМ: { Вход: { product: 'Доступ' }, Платёж: { product: 'Платежи' }, Выписка: { product: 'Счета' }, Сбой: { product: 'Карты' } } } };

test('блок: разрезы в порядке антидрайверов; версии — только у АБМ с версиями', () => {
  const card = rendered(READY);
  assert.deepEqual(card.querySelectorAll('[role="tab"]').map(tabName), ['Триггеры', 'Продукты', 'Роли']);
  assert.match(titleOf(card), /Сдвиг триггеров за квартал/);
  const versioned = READY.map((row) => ({ ...row, app_version: '12.1', device_os: 'ios' }));
  const block = createBlock({ id: 'trigger-drift', title: 'Сдвиг триггеров за квартал' });
  renderTriggerDrift(block, { ...blockContext(versioned), state: { filters: FILTERS, channel: 'АБМ' } });
  assert.deepEqual(block.element.querySelectorAll('[role="tab"]').map(tabName), ['Триггеры', 'Продукты', 'Роли', 'Версии']);
});

test('блок: «Продукты» — заголовок, пояснение, группы, чип и сноска говорят о продуктах', () => {
  withCut(READY, { extra: { reference: PRODUCTS, state: { filters: FILTERS, channel: 'АБМ' } } }, 'Продукты', (card) => {
    const text = readableText(card);
    assert.match(titleOf(card), /Сдвиг продуктов за квартал/);
    assert.match(text, /Где каждый продукт.*с самим продуктом/s);
    assert.match(text, /Ниже канала и ухудшается.*Карты\*/s, 'подпись продукта — через label');
    assert.match(text, /Общий сдвиг продуктов канала/);
    assert.doesNotMatch(readableText(card.querySelector('.trigger-drift__main')).replace(readableText(card.querySelector('.trigger-drift__toolbar')), ''), /триггер/i, 'кроме таба');
    assert.doesNotMatch(readableText(card.querySelector('.trigger-drift__column')), /триггер/i);
    card.querySelectorAll('.trigger-drift__row').find((row) => row.dataset.code === 'Карты').click();
    assert.match(readableText(card.querySelector('.focus-chip')), /Продукт.*Карты\*/s);
  });
});

test('блок: «Роли» без ролей в срезе — свой текст, переключатель остаётся', () => {
  withCut(READY, {}, 'Роли', (card) => {
    assert.match(readableText(card), /Мало оценок\sу\sролей.*у\sроли\sот\s390\sоценок/s);
    assert.ok(tabOf(card, 'Триггеры'), 'можно вернуться к другому разрезу');
  });
});

test('блок: «Версии» — группы и легенда про прошлую версию, сноска называет базу', () => {
  const place = { Вход: ['12.1', 'and'], Платёж: ['12.2', 'and'], Выписка: ['3.0', 'ios'], Сбой: ['3.1', 'ios'] };
  const rows = READY.map((row) => ({ ...row, app_version: place[row.operations[0]][0], device_os: place[row.operations[0]][1] }));
  withCut(rows, { extra: { state: { filters: FILTERS, channel: 'АБМ' } } }, 'Версии', (card) => {
    const text = readableText(card);
    assert.match(titleOf(card), /Сдвиг версий за квартал/);
    assert.match(text, /Ниже канала и хуже прошлой версии.*iOS 3\.1/s);
    assert.match(text, /Хуже прошлой версии.*Лучше прошлой версии/s);
    assert.match(text, /прошлая версия — ближайшая младшая версия той же ОС/);
    assert.match(text, /Серым кругом без заливки — 2\sверсии: меньше 390\sоценок за квартал или нет прошлой версии/);
    const bare = card.querySelectorAll('.trigger-drift__row').find((row) => row.dataset.code === 'Android 12.1');
    assert.match(readableText(bare), /К прошлой версии/, 'у версии без базы — та же подпись разреза');
  });
});

test('ядро: меньше трёх элементов со сравнением — общий сдвиг не вычитается: ровная роль не «растёт»', () => {
  /* Две роли — почти весь канал: и медиана двух, и сдвиг канала сделали бы ровную роль «растущей» */
  const place = { Вход: { role: 'Предприниматель' }, Сбой: { role: 'Бухгалтер' } };
  const rows = withField(history(WEEKS, ['Вход', 'Сбой'], dropping), (trigger) => place[trigger]);
  const drift = triggerDrift(rows, { to: TO, cut: ROLE_CUT, channel: 'АБМ' });
  assert.deepEqual([drift.commonBasis, drift.common], [COMMON_NONE, 0]);
  const item = (code) => drift.items.find((entry) => entry.code === code);
  assert.equal(item('Бухгалтер').verdict, DOWN);
  assert.equal(item('Предприниматель').verdict, FLAT);
  /* Версий две: базы-квартала у них нет — ничего не вычитается */
  const versions = withField(history(WEEKS, ['Вход', 'Сбой'], () => STEADY), (trigger) => ({ app_version: trigger === 'Вход' ? '1.0' : '1.1', device_os: 'ios' }));
  const pair = triggerDrift(versions, { to: TO, cut: VERSION_DRIFT_CUT, channel: 'АБМ' });
  assert.deepEqual([pair.commonBasis, pair.common], [COMMON_NONE, 0]);
});

test('блок: сноска называет базу общего сдвига при меньше трёх элементах', () => {
  const place = { Вход: { role: 'Предприниматель' }, Сбой: { role: 'Бухгалтер' } };
  const rows = withField(history(WEEKS, ['Вход', 'Сбой'], dropping), (trigger) => place[trigger]);
  withCut(rows, {}, 'Роли', (card) => {
    assert.match(readableText(card.querySelector('.trigger-drift__note')), /Ролей со сравнением меньше трёх — общий сдвиг не вычитается/);
    assert.doesNotMatch(readableText(card.querySelector('.trigger-drift__lead')), /вычтено/);
  });
});

test('разрез «Версии»: смена базы между неделями не подтверждает сдвиг', () => {
  /* 12.1 набирает 390 оценок за полгода ровно к последней неделе: неделю назад 12.2 сравнивался с 12.0 */
  const place = { Old: { app_version: '12.0', device_os: 'and' }, Mid: { app_version: '12.1', device_os: 'and' }, New: { app_version: '12.2', device_os: 'and' }, Other: { app_version: '1.0', device_os: 'ios' } };
  const marks = (trigger, index) => {
    if (trigger === 'Mid') return index === WEEKS - 1 ? Array(390).fill(5) : [];
    if (trigger === 'New') return index >= DROP_FROM + 1 ? POOR : [];
    return STEADY;
  };
  const rows = withField(history(WEEKS, Object.keys(place), marks), (trigger) => place[trigger]);
  const drift = triggerDrift(rows, { to: TO, cut: VERSION_DRIFT_CUT, channel: 'АБМ' });
  const fresh = drift.items.find(({ code }) => code === 'Android 12.2');
  assert.equal(drift.historyOf('Android 12.2').at(-2).against, 'Android 12.0');
  assert.equal(fresh.against, 'Android 12.1');
  assert.equal(fresh.verdict, DOWN);
  assert.equal(drift.historyOf('Android 12.2').at(-2).verdict, DOWN, 'знак тот же — подтвердил бы, не будь смены базы');
  assert.equal(fresh.confirmed, false);
});

test('блок: смена разреза снимает выбор, даже если такой же код есть в новом разрезе', () => {
  /* Продукт назван как триггер: снимает именно смена разреза, а не пропажа кода */
  const same = { operations: { АБМ: { ...PRODUCTS.operations.АБМ, Сбой: { product: 'Сбой' } } } };
  const block = createBlock({ id: 'trigger-drift', title: 'Сдвиг триггеров за квартал' });
  renderTriggerDrift(block, { ...blockContext(READY), reference: same, state: { filters: FILTERS, channel: 'АБМ' } });
  const card = block.element;
  card.querySelectorAll('.trigger-drift__row').find((row) => row.dataset.code === 'Сбой').click();
  assert.ok(card.querySelector('.focus-chip'));
  try {
    tabOf(card, 'Продукты').click();
    assert.ok(card.querySelectorAll('.trigger-drift__row').some((row) => row.dataset.code === 'Сбой'), 'код есть и в продуктах');
    assert.equal(card.querySelector('.focus-chip'), null);
    assert.ok(card.querySelectorAll('.trigger-drift__row').every((row) => row.getAttribute('aria-pressed') === 'false'));
  } finally {
    tabOf(card, 'Триггеры').click();
  }
  assert.equal(card.querySelector('.focus-chip'), null, 'возврат к триггерам выбор не восстанавливает');
});
