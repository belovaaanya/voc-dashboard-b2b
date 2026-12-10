import { test } from 'node:test';
import assert from 'node:assert/strict';

import { focusInPeriod, readState, toSearch, withFilter } from '../site/js/state/url-state.js';

const state = {
  channel: 'АБМ',
  preset: 'custom',
  from: '2026-04-01',
  to: '2026-04-30',
  focus: '2026-04-12',
  filters: {
    segment: ['ММБ', 'СБ'],
    trigger: ['Отправка платежа'],
    product: ['Платежи'],
  },
  page: 'voc',
  local: {
    dynamics: { preset: 'calendar-year', from: '2026-01-01', to: '2026-04-30' },
  },
};

test('AC-5 URL state SHOULD round-trip channel, period, focus, multi-select filters and block periods (D-31)', () => {
  assert.deepEqual(readState(toSearch(state)), state);
});

test('J-151 page and digest month SHOULD round-trip; «Главная» (roles) stays out of the URL', () => {
  const digest = { ...state, page: 'digest', month: '2026-09' };
  assert.deepEqual(readState(toSearch(digest)), digest);
  assert.equal(readState('?page=digest&topic=Реклама').topic, undefined, 'темы «Детализации» больше нет — старая ссылка её не протаскивает');
  assert.equal(new URLSearchParams(toSearch({ ...state, page: 'roles' })).has('page'), false, '«Главная» — без параметра');
  assert.equal(new URLSearchParams(toSearch({ ...state, page: 'voc' })).get('page'), 'voc', 'positive control: прежняя главная — с параметром');
  assert.equal(readState('?page=unknown').page, 'roles', 'неизвестная страница — «Главная»');
  const rolePage = { ...state, page: 'role-accountant', roleFocus: 'Бухгалтер' };
  assert.equal(new URLSearchParams(toSearch(rolePage)).has('role-focus'), false, 'роль страницы роли задаёт page');
  assert.equal(readState('?month=2026-13').month, undefined, 'неверный месяц не читается');
});

test('AC-1 URL state SHOULD preserve a calendar preset instead of degrading it to custom', () => {
  const restored = readState(toSearch({ ...state, preset: 'month', from: '2026-05-01', to: '2026-05-31' }));

  assert.equal(restored.preset, 'month');
});

test('AC-4 changing one filter SHOULD preserve every other filter object entry', () => {
  const next = withFilter(state.filters, 'segment', ['КИБ']);

  assert.deepEqual(next, {
    segment: ['КИБ'],
    trigger: ['Отправка платежа'],
    product: ['Платежи'],
  });
  assert.deepEqual(state.filters.segment, ['ММБ', 'СБ']);
});

test('AC-4 clearing one filter SHOULD remove only its query parameter', () => {
  const nextState = { ...state, filters: withFilter(state.filters, 'segment', []) };
  const search = toSearch(nextState);

  assert.equal(search.includes('segment='), false);
  assert.match(search, /trigger=/);
  assert.match(search, /product=/);
});

test('AC-5 malformed dates SHOULD be dropped instead of entering dashboard state', () => {
  const parsed = readState('?channel=АБМ&from=01.04.26&to=2026-04-30&focus=12.04.26');

  assert.equal(parsed.from, null);
  assert.equal(parsed.to, '2026-04-30');
  assert.equal(parsed.focus, null);
});

test('AC-5 positive control: removing one query parameter MUST change the restored state', () => {
  const damaged = new URLSearchParams(toSearch(state));
  damaged.delete('product');

  assert.notDeepEqual(readState(`?${damaged.toString()}`), state);
});

test('INS-1 focus SHOULD survive only inside the resolved global period', () => {
  const period = { from: '2026-05-01', to: '2026-05-31' };

  assert.equal(focusInPeriod('2026-05-17', period), '2026-05-17');
  assert.equal(focusInPeriod('2026-04-30', period), null);
  assert.equal(focusInPeriod('2026-06-01', period), null);
  assert.equal(focusInPeriod(null, period), null);
});

test('INS-1 calendar-impossible focus SHOULD be rejected before it reaches local selection', () => {
  assert.equal(readState('?from=2026-02-01&to=2026-02-28&focus=2026-02-30').focus, null);
});

test('R-11 a block period SHOULD need both bounds and ignore unknown blocks', () => {
  assert.deepEqual(readState('?dynamics-from=2026-01-01').local, {});
  assert.deepEqual(readState('?insights-from=2026-01-01&insights-to=2026-01-31').local, {});
  /* Своего периода у «Обратной связи» нет (неделя 16–22.11, был J-105): старые verbatim-* игнорируются */
  assert.deepEqual(readState('?verbatim-from=2026-01-01&verbatim-to=2026-01-31').local, {});
  /* J-40: у антидрайверов нет своего периода — их старые параметры игнорируются */
  assert.deepEqual(readState('?antidrivers-from=2026-01-01&antidrivers-to=2026-01-31').local, {});
  assert.deepEqual(readState('?dynamics-from=2026-01-01&dynamics-to=2026-01-31').local, {
    dynamics: { preset: null, from: '2026-01-01', to: '2026-01-31' },
  });
});

test('R-11 focus SHOULD survive inside any shown period, global or a block one', () => {
  const global = { from: '2026-05-01', to: '2026-05-31' };
  const dynamics = { from: '2026-01-01', to: '2026-05-31' };

  assert.equal(focusInPeriod('2026-03-02', global, dynamics), '2026-03-02');
  assert.equal(focusInPeriod('2026-03-02', global), null);
});

test('J-151 a hidden page SHOULD stay hidden even when its container sets its own display', async () => {
  const { readFileSync } = await import('node:fs');
  const shell = readFileSync(new URL('../site/css/shell.css', import.meta.url), 'utf8');
  const digest = readFileSync(new URL('../site/css/blocks/digest.css', import.meta.url), 'utf8');
  assert.match(digest, /\.digest \{[^}]*display:\s*(?:flex|grid)/, 'positive control: у дайджеста свой display');
  assert.match(shell, /\.page-view\[hidden\] \{\s*display:\s*none;/, 'скрытая страница — display: none сильнее класса контейнера');
});

test('J-153 a page view SHOULD keep the section gap between card rows', async () => {
  const { readFileSync } = await import('node:fs');
  const shell = readFileSync(new URL('../site/css/shell.css', import.meta.url), 'utf8');
  assert.match(shell, /\.page-view \{[^}]*flex-direction:\s*column;[^}]*gap:\s*var\(--gap-section\)/, 'строки карточек внутри страницы — через зазор секций');
});

test('«Для аналитика» SHOULD round-trip in the URL and share the main page view', async () => {
  const { ANALYST_PAGE, viewOf } = await import('../site/js/state/url-state.js');
  const analyst = { ...state, page: ANALYST_PAGE };
  assert.equal(new URLSearchParams(toSearch(analyst)).get('page'), 'analyst', 'режим пишется в адрес — ссылка на срез его сохраняет');
  assert.equal(readState(toSearch(analyst)).page, 'analyst');
  assert.equal(viewOf('analyst'), 'voc', 'вид страницы — главная');
  assert.equal(viewOf('digest'), 'digest', 'positive control: остальные страницы — свои');
  assert.equal(viewOf('voc'), 'voc');
});

test('старая ссылка на «Обратную связь» открывает «Для аналитика» и ведёт к таблице', async () => {
  const { opensTable, PAGES } = await import('../site/js/state/url-state.js');
  const { readFileSync } = await import('node:fs');
  assert.ok(!PAGES.includes('feedback'), 'отдельной страницы нет');
  assert.equal(readState('?page=feedback').page, 'analyst');
  assert.equal(readState('?page=verbatim').page, 'analyst');
  assert.equal(readState('?verbatim-from=2026-01-01&verbatim-to=2026-01-31').page, 'analyst', 'прежний период таблицы — тоже ссылка на неё');
  assert.equal(opensTable('?page=feedback&channel=АБМ'), true);
  assert.equal(opensTable('?verbatim-preset=month'), true);
  assert.equal(opensTable('?page=analyst'), false);
  assert.equal(readState('?page=digest').page, 'digest', 'positive control: остальные страницы как были');
  assert.equal(readState('').page, 'roles');
  const main = readFileSync(new URL('../site/js/main.js', import.meta.url), 'utf8');
  assert.match(main, /id: 'verbatim-table',[^\n]*page: ANALYST_PAGE/, 'таблица — только в режиме аналитика');
  const index = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
  assert.match(index, /id="full" data-mode="analyst" hidden/, 'колонка таблицы скрыта на главной');
  assert.ok(index.indexOf('id="full"') > index.indexOf('id="problems"') && index.indexOf('id="full"') < index.indexOf('id="page-digest"'), 'таблица — после «Топ проблем» на виде главной');
  assert.ok(!index.includes('page-feedback'));
  const shell = readFileSync(new URL('../site/css/shell.css', import.meta.url), 'utf8');
  assert.match(shell, /\[data-mode\]\[hidden\]\s*\{\s*display: none;/, 'скрытая колонка не показывает пустую карточку на главной');
});
