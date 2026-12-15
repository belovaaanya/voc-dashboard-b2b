import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { createSelector } from '../site/js/state/selection.js';
import { DIMENSIONS } from '../site/js/core/dimensions.js';
installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { KINDS, eventRow, renderInsights, eventText } = await import('../site/js/blocks/insights.js');
const { noAnomaliesText, noDayEventsText } = await import('../site/js/blocks/insights.js');
const { hasEvaluatedSlice } = await import('../site/js/core/calendar-analysis.js');

const reference = {
  plan: [{ channel: 'АБМ', segment: null, period_from: '2026-01-01', period_to: '2026-12-31', min: 4.7, max: 4.9 }],
  rollouts: [
    { channel: 'АБМ', date: '2026-05-08', users: 110, feature: 'Новая форма', app_version: '12.4', os: 'Android' },
    { channel: 'АБМ', date: '2026-05-08', users: 40, feature: 'Новый экран' },
  ],
  incidents: [{ channel: 'АБМ', date: '2026-05-07', effect: 0.12, product: 'Платежи', description: 'Сбой отправки' }],
};
/* D-62: снижение считается по оценкам окна — первым шести дням хватает сорока одной пятёрки */
const rows = ['2026-04-27', '2026-04-28', '2026-04-29', '2026-04-30', '2026-05-01', '2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-05-08']
  .flatMap((appeal_date, i) => Array.from({ length: i < 6 ? 41 : 10 }, () => rating({ appeal_date, mark: i < 6 ? 5 : 3, operations: ['A'] })));
function setup(days = [], { analyst = true } = {}) {
  const period = { from: '2026-05-01', to: '2026-05-08' };
  const state = { channel: 'АБМ', filters: {}, days, focus: null };
  const select = createSelector({ rows, state, period, dimensions: DIMENSIONS, reference });
  /* Полный набор типов — в разделе «Для аналитика»; на главной — свой тест ниже */
  const context = { rows, state, period, reference, select, slice: select().rows, label: (dimension, key) => key, minimumEventRatings: 0, setState() {}, analyst };
  const block = createBlock({ id: 'insights', title: 'Тест' });
  renderInsights(block, context);
  const chip = (label) => block.element.querySelectorAll('.insight-kind').find((node) => readableText(node.querySelector('.insight-kind__label')) === label);
  const choose = (label) => chip(label).dispatch('click');
  const kinds = () => block.element.querySelectorAll('.insight-row').map((row) => row.attributes['aria-label'].split('. ')[1]);
  return { block, context, chip, choose, kinds, text: () => readableText(block.element) };
}

test('J-50 one feed shows every kind at once, newest first; no tabs, delta or influence control', () => {
  const { block, chip, kinds, text } = setup();
  assert.equal(block.element.querySelectorAll('[role="tab"]').length, 0, 'вкладок нет');
  /* Неделя 16–22.11: чипы — только типы с событиями в ленте, одним потоком; подписи групп — для screen reader */
  assert.deepEqual(block.element.querySelectorAll('.insight-kind__label').map(readableText), ['Крит. снижение VOC', 'Инцидент', 'Авария', 'Релизы АБМ', 'Раскатка АБМ'], 'ревью 13.11: сначала из оценок, потом внешние события; раскатка — с каналом');
  assert.deepEqual(block.element.querySelectorAll('.insight-kinds__caption').map(readableText), ['По оценкам', 'Внешние события']);
  assert.ok(block.element.querySelectorAll('.insight-kinds__caption').every((caption) => /visually-hidden/.test(caption.attributes.class)), 'подписи групп не занимают строку');
  assert.equal(block.element.querySelector('.insight-kinds').attributes['aria-label'], 'Типы событий');
  assert.equal(chip('Авария').attributes['aria-pressed'], 'false', 'без выбора видно всё');
  assert.equal(readableText(chip('Раскатка АБМ').querySelector('.insight-kind__count')), '1');
  assert.ok(kinds().some((kind) => /Снижение VOC/.test(kind)));
  assert.ok(kinds().includes('Раскатка АБМ') && kinds().includes('Авария') && kinds().includes('Релиз АБМ'), kinds().join(' / '));
  assert.ok(kinds().some((kind) => /^Инцидент\s4\sдн/.test(kind)), kinds().join(' / '));
  /* Неделя 16–22.11: группировка по типу отменена — плоский список от свежей даты, у каждого пункта тег и иконка типа */
  assert.equal(block.element.querySelectorAll('.insight-group').length, 0, 'групп по типу нет');
  const rows = block.element.querySelectorAll('.insight-row');
  const dates = rows.map((row) => row.attributes['data-focus-date']);
  assert.deepEqual(dates, [...dates].sort().reverse(), 'лента — от свежей даты');
  assert.ok(rows.length > 1 && rows.every((row) => row.querySelector('.tag') && row.querySelector('.status-dot--event')), 'у каждого пункта — тег и иконка типа');
  assert.match(text(), /Почему инцидент и снижение не совпадают/, 'окно «Типы событий» объясняет расхождение');
  assert.doesNotMatch(text(), /Влияние/);
  assert.equal(block.element.querySelectorAll('.insight-row__delta').length, 0);
});

test('J-50 chips narrow the feed to chosen kinds, survive a rerender, and combine with days and search', () => {
  const { block, context, chip, choose, kinds } = setup();
  choose('Авария');
  assert.deepEqual(kinds(), ['Авария']);
  choose('Раскатка АБМ');
  assert.deepEqual(kinds().sort(), ['Авария', 'Раскатка АБМ']);
  renderInsights(block, context);
  assert.equal(chip('Раскатка АБМ').attributes['aria-pressed'], 'true', 'выбор живёт при перерисовке');
  const input = block.element.querySelector('.insight-search');
  input.value = 'нет совпадений';
  input.dispatch('input');
  assert.match(readableText(block.element), /Ничего\sне\sнайдено/);
  input.value = '';
  input.dispatch('input');
  choose('Авария');
  choose('Раскатка АБМ');
  assert.ok(kinds().length > 2, 'снятие всех чипов возвращает всю ленту');

  const day = setup(['2026-05-07']);
  assert.ok(day.kinds().includes('Авария'));
  assert.ok(day.kinds().some((kind) => /^Инцидент/.test(kind)), 'выбранный четверг внутри серии');
  assert.equal(day.chip('Раскатка АБМ'), undefined, 'тип без событий в выбранные дни не показан — выбрать его нельзя');
});

test('J-50 a chosen kind without events in the selected days explains itself and offers to show everything', () => {
  const { block, context, choose, kinds } = setup();
  choose('Раскатка АБМ');
  renderInsights(block, { ...context, state: { ...context.state, days: ['2026-05-07'] } });
  assert.match(readableText(block.element), /Нет\sсобытий\sвыбранных\sтипов/);
  block.element.querySelector('.insight-search__reset').dispatch('click');
  assert.ok(kinds().includes('Авария'));
});

test('ПД-252 авария: поля своими строками; описание раскрывает стрелка', () => {
  const observers = [];
  globalThis.ResizeObserver = class { constructor(callback) { observers.push(callback); } observe() {} disconnect() {} };
  try {
    const { block, context, choose } = setup();
    /* Наблюдатель отключается у снятой со страницы ленты — блок должен быть в документе */
    document.body.append(block.element);
    choose('Авария');
    const accident = () => block.element.querySelector('.insight-event');
    const row = accident().querySelector('.insight-row');
    assert.deepEqual(row.querySelectorAll('.insight-row__field').map(readableText), ['Затронуто: 12\u00a0% пользователей', `Канал: ${context.state.channel}`, 'Продукт: Платежи']);
    assert.doesNotMatch(readableText(row), /·|Канал аварии/, 'поля без интерпункта');
    const note = row.querySelector('.insight-row__note');
    const toggle = accident().querySelector('.insight-event__toggle');
    assert.equal(readableText(note), 'Сбой отправки');
    assert.equal(toggle.parentElement, accident(), 'стрелка — не внутри кнопки строки');
    assert.equal(toggle.attributes['aria-controls'], note.attributes.id);
    assert.match(note.attributes.id, /^insight-note-\d+-/, 'id с индексом строки: одинаковые аварии не делят id');
    assert.equal(toggle.hidden, true, 'короткое описание — без стрелки');

    Object.assign(note, { scrollHeight: 51, clientHeight: 34 });
    observers.at(-1)();
    assert.equal(toggle.hidden, false, 'обрезанное описание — со стрелкой');
    assert.equal(toggle.attributes['aria-expanded'], 'false');
    toggle.dispatch('click');
    assert.equal(toggle.attributes['aria-expanded'], 'true');
    assert.match(accident().attributes.class, /insight-event--open/);
    renderInsights(block, context);
    assert.match(accident().attributes.class, /insight-event--open/, 'раскрытие переживает перерисовку');
    accident().querySelector('.insight-event__toggle').dispatch('click');
    assert.doesNotMatch(accident().attributes.class, /insight-event--open/, 'повторный клик сворачивает');
  } finally {
    delete globalThis.ResizeObserver;
  }
});

test('ПД-253 время аварии: в пределах дня — одна дата, через полночь — интервал дней; старая запись — только дата', async () => {
  const { accidentWhen } = await import('../site/js/blocks/insights.js');
  const accident = (started_at, ended_at) => ({ from: started_at.slice(0, 10), to: ended_at.slice(0, 10), date: ended_at.slice(0, 10), started_at, ended_at });
  assert.deepEqual(accidentWhen(accident('2026-05-07T09:05:30', '2026-05-07T09:37:00')), { day: '07.05.26', time: '(09:05–09:37)' }, 'без «с… по…», секунды — в подсказке');
  assert.deepEqual(accidentWhen(accident('2026-05-07T22:10:00', '2026-05-08T01:30:00')), { day: '07.05–08.05.26', time: '(22:10–01:30)' });
  assert.deepEqual(accidentWhen({ date: '2026-05-07', from: '2026-05-07', to: '2026-05-07' }), { day: '07.05.26', time: null });
  assert.deepEqual(accidentWhen(accident('2025-12-31T23:10:00', '2026-01-01T00:40:00')), { day: '31.12.25–01.01.26', time: '(23:10–00:40)' }, 'период через границу года — с годом');
});

/* По событию каждого типа: вид, дата первой строкой, ярлык второй */
const PLAN = { min: 4.7, max: 4.9 };
const EVENT_SAMPLES = [
  [{ kind: 'anomaly', calendar: true, metric: 'voc', dimension: 'channel', key: 'АБМ', rule: 'plan', planStatus: 'below', streak: 12, from: '2026-05-01', date: '2026-05-18', value: 4.2, delta: -0.5, ratings: 120, plan: PLAN }, '01.05–18.05.26', 'Снижение VOC ниже плана · 12 дн'],
  [{ kind: 'data-loss', dimension: 'trigger', key: 'A', streak: 3, from: '2026-05-04', date: '2026-05-06', before: 30, after: 3 }, '04.05–06.05.26', 'Провал оценок 3 дн'],
  [{ kind: 'sustained-incident', key: 'A', streak: 4, from: '2026-05-04', date: '2026-05-07', ratings: 10, value: 4, plan: PLAN }, '04.05–07.05.26', 'Инцидент 4 дн'],
  [{ kind: 'long-decline', dimension: 'trigger', key: 'A', weeks: 26, from: '2025-11-10', date: '2026-05-07', firedAt: '2026-05-07', startVoc: 4.8, value: 4.5, delta: -0.3, ratings: 900 }, '10.11.25–07.05.26', 'Затяжное снижение 26 нед'],
  [{ kind: 'new-slice', dimension: 'trigger', key: 'A', date: '2026-05-06', ratings: 40, dayRatings: 6, value: 4.5 }, '06.05.26', 'Новый срез'],
  [{ kind: 'incident', id: 'a', channel: 'АБМ', from: '2026-05-07', to: '2026-05-07', date: '2026-05-07', started_at: '2026-05-07T09:05:00', ended_at: '2026-05-07T09:37:00', duration_seconds: 1920, effect: 0.3, description: 'Сбой' }, '07.05.26 (09:05–09:37)', 'Авария 32 мин'],
  [{ kind: 'release', key: 'iOS 15.1.1', status: 'late', lag: 5, date: '2026-05-03', releaseDate: '2026-05-03', firstDate: '2026-05-08', ratings: 12, value: 4.6, channel: 'АБМ' }, '03.05.26', 'Релиз: оценки через 5 дн'],
  [{ kind: 'rollout', date: '2026-05-08', channel: 'АБМ', users: 40, feature: 'Новый экран' }, '08.05.26', 'Раскатка АБМ'],
];
const plainText = (node) => readableText(node).replace(/\s+/g, ' ').trim();

test('встреча 15.12: у событий всех типов первая строка — дата и справа VOC, вторая — ярлык, дальше детали', () => {
  const { context } = setup();
  const types = new Set(KINDS.map(({ value }) => value));
  assert.deepEqual(new Set(EVENT_SAMPLES.map(([{ kind }]) => kind)), types, 'образец есть у каждого типа');
  for (const [event, date, label] of EVENT_SAMPLES) {
    const built = eventRow(createBlock({ id: 'insights', title: 'Тест' }), context, { tone: 'neutral', ...event }, 0);
    const row = built.querySelector('.insight-row') ?? built;
    const lines = row.children;
    assert.match(lines[0].attributes.class, /insight-row__marker/, event.kind);
    const [day, ...others] = lines[1].children;
    const value = others.length > 1 ? others.shift() : null;
    assert.deepEqual([day, ...others].map(plainText), [date, label], event.kind);
    if (value) assert.match(value.attributes.class, /insight-row__value/, event.kind);
    assert.equal(lines[2].querySelector('.insight-row__value'), null, `${event.kind}: в деталях VOC нет`);
    assert.match(lines[2].attributes.class, /insight-row__detail/, event.kind);
    assert.ok(!plainText(lines[2]).includes(date) && !plainText(lines[2]).includes(label), `${event.kind}: детали не повторяют дату и ярлык`);
  }
});

test('встреча 15.12: подсказка строки не повторяет видимый текст, без новой информации её нет; имя для диктора — полное', () => {
  const { context } = setup();
  const rowOf = (event) => {
    const built = eventRow(createBlock({ id: 'insights', title: 'Тест' }), context, { tone: 'neutral', ...event }, 0);
    return built.querySelector('.insight-row') ?? built;
  };
  for (const [event, date, label] of EVENT_SAMPLES) {
    const row = rowOf(event);
    const hints = [row, ...row.querySelectorAll('span')].map((node) => node.title).filter(Boolean);
    if (!['incident', 'rollout'].includes(event.kind)) assert.ok(hints.length, `positive control: ${event.kind} — подсказка с новой информацией осталась`);
    const visible = plainText(row);
    for (const hint of hints) {
      assert.ok(![date, label].some((part) => hint.replace(/\s+/g, ' ').includes(part)), `${event.kind}: ${hint}`);
      for (const sentence of hint.split('. ')) assert.ok(!visible.includes(sentence.replace(/\s+/g, ' ').replace(/\.$/, '')), `${event.kind}: ${sentence}`);
    }
    assert.match(row.attributes['aria-label'].replace(/\s+/g, ' '), new RegExp(`^${date.replace(/[.()]/g, '\\$&')}\\. ${label}\\. `), event.kind);
  }
  const accident = EVENT_SAMPLES.find(([{ kind }]) => kind === 'incident')[0];
  const rollout = EVENT_SAMPLES.find(([{ kind }]) => kind === 'rollout')[0];
  for (const event of [accident, rollout]) assert.ok(!rowOf(event).title, `${event.kind}: всё видно в строке`);
  assert.equal(rowOf({ ...accident, started_at: '2026-05-07T09:05:30', duration_seconds: 1890 }).title.replace(/\s+/g, ' '),
    'Точное время: 07.05.26 09:05:30 – 07.05.26 09:37. Длительность: 31 мин 30 с', 'секунд в строке нет');
  assert.equal(rowOf({ ...accident, effect: 0 }).title, 'В источнике доля шагом 10 %');
  assert.equal(rowOf({ ...accident, ended_at: accident.started_at, duration_seconds: 0 }).title || null, null, 'точечная авария — без «0 с»');
});

test('встреча 15.12: длительность из ярлыка в подсказке не повторяется; подсказка VOC называет верный день', () => {
  const { context } = setup();
  const rowOf = (event) => eventRow(createBlock({ id: 'insights', title: 'Тест' }), context, { tone: 'neutral', ...event }, 0);
  const sample = (kind) => EVENT_SAMPLES.find(([event]) => event.kind === kind)[0];
  const valueHint = (event) => rowOf(event).querySelector('.insight-row__value').title || null;
  for (const kind of ['data-loss', 'sustained-incident']) {
    assert.doesNotMatch(rowOf(sample(kind)).title, /Продолжительность|\d\s(рабочих\s)?дн/, kind);
    assert.match(rowOf(sample(kind)).attributes['aria-label'], /Продолжительность/, `${kind}: в имени для диктора осталась`);
  }
  const plan = sample('anomaly');
  const drop = { ...plan, rule: undefined, dimension: 'trigger', key: 'A', windowValues: 10 };
  assert.equal(valueHint(plan), 'Самый низкий дневной VOC серии.');
  assert.equal(valueHint(drop), 'VOC за последний день серии.');
  assert.equal(valueHint(sample('sustained-incident')), 'VOC за последний день серии.');
  assert.equal(valueHint({ ...drop, from: drop.date, streak: 1 }), null, 'один день — он уже в строке');
  assert.match(valueHint({ ...drop, value: null, dayVoc: null }), /нет оценок/);
  assert.match(rowOf(sample('release')).title, /Оценки и VOC — за выбранный период$/);
});

test('J-20 old event records omit absent version, OS and product cleanly', () => {
  const text = eventText({ kind: 'rollout', date: '2026-05-08', users: 110, channel: 'АБМ' }, {});
  assert.match(text.detail, /110 пинов/);
  assert.doesNotMatch(text.detail, /undefined|null|версия|ОС/);
});

test('J-20 sparse old history cannot qualify as a valid ten-day window', () => {
  const { context } = setup();
  const sparse = ['2025-01-01', '2025-02-01', '2026-05-08'].map((appeal_date) => rating({ appeal_date }));
  const candidate = { ...context, rows: sparse, select: createSelector({ rows: sparse, state: context.state, period: context.period, dimensions: DIMENSIONS, reference }) };
  assert.equal(noAnomaliesText(candidate)[0], 'Мало истории');
});

test('J-93 порог 30 оценок окна считается без повторов VOC_CCODE: как в вердикте разреза', () => {
  const { context } = setup();
  /* 15 кодов в день, каждый записан дважды: в окне 60 строк, но только 30 оценок на третий день */
  const dayRows = (appeal_date, codes) => Array.from({ length: codes }, (_, index) => [rating({ voc_ccode: `${appeal_date}-${index}`, appeal_date }), rating({ voc_ccode: `${appeal_date}-${index}`, appeal_date })]).flat();
  const candidate = (source) => ({ ...context, rows: source, state: { ...context.state, focus: '2026-05-06' }, period: { from: '2026-05-06', to: '2026-05-06' }, select: createSelector({ rows: source, state: context.state, period: { from: '2026-05-06', to: '2026-05-06' }, dimensions: DIMENSIONS, reference }) });
  const enough = candidate([...dayRows('2026-05-04', 15), ...dayRows('2026-05-05', 15), ...dayRows('2026-05-06', 5)]);
  assert.equal(noAnomaliesText(enough)[0], 'Критических снижений нет', 'positive control: 30 разных кодов — окно оценено');
  const short = candidate([...dayRows('2026-05-04', 15), ...dayRows('2026-05-05', 14), ...dayRows('2026-05-06', 5)]);
  assert.equal(noAnomaliesText(short)[0], 'Мало истории', '58 строк, но 29 оценок: вердикта не было');
  assert.match(noDayEventsText(short)[1], /мало истории/);
  assert.doesNotMatch(noDayEventsText(enough)[1], /мало истории/);
});

test('J-93 окно проверяется по разрезам: весь срез за разрез не отвечает', () => {
  const part = (id, appeal_date, length) => Array.from({ length }, (_, index) => rating({
    voc_ccode: `${id}-${appeal_date}-${index}`, appeal_date, channel: id, segment: id, operations: [id], device_os: id,
  }));
  const rowsOf = (length) => ['2026-05-04', '2026-05-05'].flatMap((date) => [...part('А', date, length), ...part('Б', date, length)]).concat(part('А', '2026-05-06', 2));
  const period = { from: '2026-05-06', to: '2026-05-06' };
  assert.equal(hasEvaluatedSlice({ rows: rowsOf(10), period }), false, 'всего 40 оценок, но в каждом разрезе по 20');
  assert.equal(hasEvaluatedSlice({ rows: rowsOf(15), period }), true, 'positive control: 30 оценок у своего разреза');
  const quiet = [...part('А', '2026-05-04', 15), ...part('А', '2026-05-05', 15), ...part('Б', '2026-05-06', 2)];
  assert.equal(hasEvaluatedSlice({ rows: quiet, period }), false, 'разрез с окном не оценивается в день, когда у него нет оценок');

  const month = { from: '2026-05-01', to: '2026-05-31' };
  const twoDays = [...part('А', '2026-05-04', 15), ...part('А', '2026-05-05', 15), ...part('А', '2026-05-06', 2), ...part('А', '2026-05-01', 1)];
  assert.equal(hasEvaluatedSlice({ rows: twoDays, period: month, day: '2026-05-06' }), true, 'день с окном внутри периода');
  assert.equal(hasEvaluatedSlice({ rows: twoDays, period: month, day: '2026-05-01' }), false, 'день сужает проверку: соседний день окна не даёт');
  assert.equal(hasEvaluatedSlice({ rows: twoDays, period: month }), true, 'positive control: период в целом оценён');
});

test('J-93 окно будня — рабочие дни, окно выходного — календарные (как в календаре)', () => {
  const part = (appeal_date, length) => Array.from({ length }, () => rating({ appeal_date }));
  const weekendOnly = [...part('2026-05-02', 15), ...part('2026-05-03', 15), ...part('2026-05-04', 2)];
  assert.equal(hasEvaluatedSlice({ rows: weekendOnly, period: { from: '2026-05-04', to: '2026-05-04' } }), false, 'будень не опирается на выходные');
  assert.equal(hasEvaluatedSlice({ rows: [...weekendOnly, ...part('2026-05-09', 2)], period: { from: '2026-05-09', to: '2026-05-09' } }), true, 'выходной опирается на календарные дни');
});

test('J-20 a period before the first rating renders without an inverted history range; no events — no chips, the state explains', () => {
  const { block, context } = setup();
  const period = { from: '2026-01-01', to: '2026-01-31' };
  const select = createSelector({ rows, state: context.state, period, dimensions: DIMENSIONS, reference });
  assert.doesNotThrow(() => renderInsights(block, { ...context, period, select, slice: [] }));
  /* Неделя 16–22.11: тип без событий чипа не получает — все типы и их правила в окне «Типы событий» */
  assert.equal(block.element.querySelectorAll('.insight-kind').length, 0);
  assert.ok(block.element.querySelector('.insight-kinds'), 'место чипов — то же');
  assert.match(readableText(block.element), /Нет\sоценок\sв\sпериоде/);
});

test('J-50 chips name their count for screen readers and the feed size is announced by one live region', () => {
  const { block, chip, choose } = setup();
  assert.equal(chip('Авария').attributes['aria-label'], 'Авария, 1 событие');
  const live = () => block.element.querySelectorAll('.visually-hidden').find((node) => node.attributes.role === 'status');
  const status = live();
  assert.match(status.textContent, /^В ленте \d+ событи/);
  choose('Авария');
  assert.equal(live(), status, 'тот же узел — смена текста слышна');
  assert.equal(status.textContent, 'В ленте 1 событие');
});

test('J-138 new slice SHOULD mark the day a new trigger or role got a flow of 5+ ratings; single ratings and placeholders are not slices', async () => {
  const { detectNewSlices, eventType, NEW_SLICE_EVENT } = await import('../site/js/core/calendar.js');
  const { rating } = await import('./helpers/ratings.js');
  const at = (date, count, extra, mark = 4) => Array.from({ length: count }, () => rating({ appeal_date: date, mark, role: 'Директор', ...extra }));
  const history = [
    ...at('2026-04-01', 5, { operations: ['Старый'] }, 5),
    ...at('2026-05-03', 1, { operations: ['Новый'] }),
    ...at('2026-05-06', 6, { operations: ['Новый'] }, 2),
    ...at('2026-05-07', 1, { operations: ['Новый'] }, 5),
    ...at('2026-05-04', 5, { operations: ['Старый'], role: 'Бухгалтер' }),
    ...at('2026-05-05', 1, { operations: ['Одиночный'] }),
    ...at('2026-05-08', 2, { operations: ['Одиночный'] }),
    ...at('2026-05-09', 7, { operations: ['Без сопоставления'] }),
    ...at('2026-05-10', 8, { operations: ['Старый'], segment: 'Без сегмента' }),
  ];
  const events = detectNewSlices({ rows: history, reference: {}, period: { from: '2026-05-01', to: '2026-05-31' } });
  const found = events.map(({ dimension, key, date, ratings, dayRatings }) => [dimension, key, date, ratings, dayRatings]).sort();
  assert.deepEqual(found, [
    ['role', 'Бухгалтер', '2026-05-04', 5, 5],
    ['trigger', 'Новый', '2026-05-06', 7, 6],
  ], 'дата — первый день от 5 оценок; «Одиночный» с 1–2 оценками в день — не срез; заглушки «Без сопоставления» и «Без сегмента» — не срезы');
  assert.equal(events.find(({ key }) => key === 'Новый').value, (6 * 2 + 5) / 7, 'VOC — с дня потока до конца периода');
  assert.deepEqual(eventType(events[0]), { label: 'Новый срез', color: 'purple' });
  assert.equal(events[0].kind, NEW_SLICE_EVENT);
  const fresh = detectNewSlices({ rows: history.filter(({ appeal_date: date }) => date >= '2026-05-03'), reference: {}, period: { from: '2026-05-01', to: '2026-05-31' } });
  assert.ok(!fresh.some(({ key }) => key === 'Новый'), 'значение из первого дня истории — не новое');
  const scattered = detectNewSlices({ rows: [...at('2026-04-01', 5, { operations: ['Старый'] }), ...['2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07', '2026-05-08'].flatMap((date) => at(date, 1, { operations: ['Редкий'] })), ...at('2026-05-11', 5, { operations: ['Редкий'] })], reference: {}, period: { from: '2026-05-01', to: '2026-05-31' } });
  assert.deepEqual(scattered, [], 'до дня потока уже было 5 оценок — значение не новое');
});

test('J-143 kind rules SHOULD live in one popover by the block title, with each kind in its feed colours', () => {
  const { block } = setup();
  assert.ok(block.element.querySelectorAll('.insight-kind').every((chip) => !chip.querySelector('.insight-kind__info')), 'в чипах значков нет');
  /* Неделя 16–22.11: наведение на чип объясняет тип одной фразой (отменяет J-143 в части подсказки чипа) */
  assert.match(block.element.querySelector('.insight-kind[data-kind="anomaly"]').title, /^Критические снижения VOC по ключевым разрезам; вероятность случайного срабатывания меньше 5\s%$/);
  const help = block.element.querySelector('.card__title').querySelector('.insight-help');
  assert.ok(help, 'значок «i» — в строке заголовка');
  const trigger = help.querySelector('.insight-help__trigger');
  const panel = help.querySelector('.insight-help__panel');
  assert.equal(trigger.getAttribute('aria-haspopup'), 'dialog');
  assert.equal(panel.hidden, true);
  trigger.dispatch('click');
  assert.equal(panel.hidden, false, 'клик открывает окно');
  const terms = panel.querySelectorAll('.insight-help__term');
  assert.deepEqual(terms.map((node) => node.getAttribute('aria-label')), ['Крит. снижение VOC', 'Провал оценок', 'Инцидент', 'Затяжное снижение', 'Новый срез', 'Авария', 'Релизы АБМ', 'Раскатка АБМ']);
  assert.match(terms[1].querySelector('.tag').attributes.class, /tone--data-loss/, 'провал оценок — свой цвет');
  assert.match(terms[4].querySelector('.tag').attributes.class, /tone--purple/, 'метка — цветом ленты');
  /* Встреча 10.12: у типа — одна фраза без формулы расчёта */
  assert.equal(panel.querySelectorAll('.insight-help__purpose').length, terms.length, 'у каждого типа — одна фраза');
  assert.equal(panel.querySelectorAll('.insight-help__rules').length, 0, 'строк формулы нет');
  assert.doesNotMatch(readableText(panel), /Бенджамини|p\s*[<≤]/, 'без статистических деталей');
  assert.match(readableText(panel), /Аварии в каналах для юрлиц\. Источник данных — дашборд аварий/);
  trigger.dispatch('click');
  assert.equal(panel.hidden, true);
});

test('J-148 кнопка календаря и ленты отзывов — один компонент: круг со стрелкой, свёрнутый — с подписью; стрелка поворачивается, а не подменяется', async () => {
  const { sideToggle } = await import('../site/js/components/side-toggle.js');
  let hidden = false;
  const button = sideToggle({ label: 'События', controls: 'rail-main', isHidden: () => hidden, onToggle: () => { hidden = !hidden; } });
  const arrow = button.querySelector('.side-toggle__icon');
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(readableText(button), '', 'развёрнутая — только стрелка');
  button.dispatch('click');
  assert.equal(hidden, true);
  assert.ok(button.classList.contains('side-toggle--collapsed'));
  assert.equal(readableText(button), 'События');
  assert.equal(button.getAttribute('aria-label'), 'Показать: события');
  assert.equal(button.querySelector('.side-toggle__icon'), arrow, 'та же стрелка: поворот, а не другой значок');
  button.dispatch('click');
  assert.equal(readableText(button), '');
  assert.equal(button.querySelector('.side-toggle__icon'), arrow);
  const main = (await import('node:fs')).readFileSync(new URL('../site/js/main.js', import.meta.url), 'utf8');
  assert.match(main, /sideToggle\(\{\s*label: 'События'/, 'календарь — тем же компонентом');
  assert.doesNotMatch(main, /Скрыть события/, 'кнопки в шапке группы нет');
});

test('J-181 запрос поиска живёт у своего блока, как выбор типов: перерисовка его сохраняет, другой блок его не видит', () => {
  const first = setup();
  const input = first.block.element.querySelector('.insight-search');
  input.value = 'нет совпадений';
  input.dispatch('input');
  renderInsights(first.block, first.context);
  assert.equal(first.block.element.querySelector('.insight-search').value, 'нет совпадений', 'positive control: запрос пережил перерисовку');
  assert.match(first.text(), /Ничего\sне\sнайдено/);
  const second = setup();
  assert.equal(second.block.element.querySelector('.insight-search').value, '');
  assert.ok(second.kinds().length > 0, 'запрос первого блока не сужает ленту второго');
  first.block.element.querySelector('.insight-search__reset').dispatch('click');
  assert.equal(first.block.element.querySelector('.insight-search').value, '');
});

test('J-228 главная: только снижение VOC, аварии, релизы и раскатки; выбор скрытого типа из раздела аналитика не применяется', () => {
  /* Тот же блок: в разделе аналитика выбран скрытый на главной тип, затем страница — главная */
  const full = setup();
  full.choose('Инцидент');
  renderInsights(full.block, { ...full.context, analyst: false });
  assert.doesNotMatch(readableText(full.block.element), /Нет\sсобытий\sвыбранных\sтипов/, 'скрытый тип не сужает ленту главной');
  assert.ok(full.kinds().length > 1, full.kinds().join(' / '));
  const main = setup([], { analyst: false });
  assert.deepEqual(main.block.element.querySelectorAll('.insight-kind__label').map(readableText), ['Крит. снижение VOC', 'Авария', 'Релизы АБМ', 'Раскатка АБМ']);
  assert.ok(main.kinds().every((kind) => !/Инцидент|Провал оценок|Новый срез/.test(kind)), main.kinds().join(' / '));
  assert.ok(main.kinds().some((kind) => /Снижение VOC/.test(kind)) && main.kinds().includes('Авария'), 'positive control: остальное на месте');
  const help = main.block.element.querySelector('.insight-help__panel').querySelectorAll('.insight-help__term').map((node) => node.getAttribute('aria-label'));
  assert.deepEqual(help, ['Крит. снижение VOC', 'Авария', 'Релизы АБМ', 'Раскатка АБМ'], 'окно типов — те же типы');
});

test('J-228 main: выбранное в разделе аналитика скрытое событие объясняется, а пустой период не перечисляет скрытые типы', async () => {
  const { noEventsText } = await import('../site/js/blocks/insights.js');
  const main = setup([], { analyst: false });
  const state = { ...main.context.state, focus: '2026-05-02', detailEvent: { channel: 'АБМ', dimension: 'trigger', key: 'A', days: ['2026-05-02'], kind: 'data-loss' } };
  renderInsights(main.block, { ...main.context, state });
  assert.match(readableText(main.block.element), /в\sразделе\s«Для\sаналитика»/);
  renderInsights(main.block, { ...main.context, state: { ...state, detailEvent: { ...state.detailEvent, kind: 'incident' } } });
  assert.doesNotMatch(readableText(main.block.element), /в\sразделе\s«Для\sаналитика»/, 'positive control: тип главной — обычный текст');
  assert.doesNotMatch(noEventsText({ ...main.context, analyst: false })[1] ?? '', /инцидент|провал/, 'пустой период главной не перечисляет скрытые типы');
});

test('правка к 1.4.20: пункт «Снижения ниже плана» у канала говорит про нижнюю границу плана, а не про окно', async () => {
  const { eventText } = await import('../site/js/blocks/insights.js');
  const event = { kind: 'anomaly', rule: 'plan', calendar: true, metric: 'voc', dimension: 'channel', key: 'АБМ', direction: 'below',
    date: '2026-05-11', from: '2026-05-11', days: ['2026-05-11'], streak: 1, value: 4.6, dayVoc: 4.6, ratings: 50,
    plan: { min: 4.7, max: 4.9 }, planStatus: 'below', planGap: 0.1, delta: -0.1, severity: 'critical', tone: 'negative' };
  const text = eventText(event, { state: { channel: 'АБМ', filters: {} }, label: (_, key) => key });
  assert.equal(text.title, 'Снижение VOC ниже плана');
  assert.match(text.window, /VOC\s[−-]0,1\d?\sк нижней границе плана 4,70/);
  assert.doesNotMatch(text.sentence, /undefined|к среднему за/);
});
