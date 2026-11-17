/** Фильтры по значению в собранной таблице детализации (D-57): то, что не видно по чистым функциям verbatim.js. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

const document = installFakeDocument();
const { popoverOffset, renderVerbatimTable } = await import('../site/js/blocks/verbatim-table.js');

const reference = { operations: { АБМ: { Вход: { kp: 'КП Доступ' } }, НИБ: { Вход: { kp: 'КП Доступ' } } } };
const data = {
  items: {
    A1: { client_comment: 'Текст.', device_os: 'and', app_version: '5.12.0' },
    A2: { client_comment: 'Текст.', device_os: 'ios', app_version: '5.11.2' },
    A3: { oslk_expertise_name: 'Экспертиза.', device_os: 'and', app_version: '5.12.0' },
    N1: { client_comment: 'Текст.' },
    N2: { client_comment: 'Текст.' },
  },
};
const ABM = [
  rating({ voc_ccode: 'A1', segment: 'СБ', operations: ['Вход'] }),
  rating({ voc_ccode: 'A2', segment: 'СБ', operations: ['Вход'] }),
  rating({ voc_ccode: 'A3', segment: 'ММБ', operations: ['Вход'] }),
];
const NIB = [
  rating({ voc_ccode: 'N1', channel: 'НИБ', segment: 'СБ', operations: ['Вход'] }),
  rating({ voc_ccode: 'N2', channel: 'НИБ', segment: 'ММБ', operations: ['Вход'] }),
];

function render(slice, withReference = reference, extra = {}) {
  const view = {};
  const block = {
    setHead: (head) => {
      const controls = [head?.controls].flat().filter(Boolean);
      view.input = controls.map((node) => node.querySelector('.verbatim-search__input')).find(Boolean);
      view.chip = controls.find((node) => node.classList.contains('focus-chip'));
    },
    setState() {},
    setContent: (content) => { view.content = content; },
  };
  renderVerbatimTable(block, {
    slice, reference: withReference, label: (dimension, code) => code, state: {},
    verbatim: { status: 'ready', data }, requestVerbatim() {}, ...extra,
  });
  const table = () => view.content.querySelector('.verbatim-table');
  const headers = () => [...table().children[0].children[0].children].map((th) => th.textContent.replace(/\d+$/, ''));
  const rows = () => [...table().children[1].children].filter((row) => !row.querySelector('.verbatim-table__empty')).length;
  const trigger = (key) => view.content.querySelectorAll('.verbatim-head__trigger').find((node) => node.dataset.filter === key);
  const panel = (key) => [...view.content.querySelector('.verbatim-detail__popovers').children].find((node) => node.attributes.id === `verbatim-filter-${key}`);
  /* Как пользователь: открыть заголовок, отметить значения, «Применить» */
  const choose = (key, values) => {
    trigger(key).dispatch('click');
    const popover = panel(key);
    for (const input of popover.querySelectorAll('.control-popover__checkbox')) {
      if (input.checked !== values.includes(input.value)) {
        input.checked = !input.checked;
        input.dispatch('change');
      }
    }
    popover.querySelector('.control-popover__apply').dispatch('click');
  };
  return { ...view, headers, rows, trigger, panel, choose, reset: view.content.querySelector('.verbatim-detail__reset') };
}

test('D-57 фильтр в заголовке сужает строки и возвращает фокус; J-26 дирекция скрыта с данными и без', () => {
  const table = render(ABM);
  assert.equal(table.rows(), 3);
  assert.ok(!table.headers().includes('Дирекция'));
  assert.ok(!render(ABM, null).headers().includes('Дирекция'));
  assert.equal(table.trigger('cps'), undefined);

  assert.equal(table.trigger('os').dataset.active, 'false');
  table.choose('os', ['Android']);
  assert.equal(table.rows(), 2);
  assert.equal(table.trigger('os').dataset.active, 'true');
  assert.equal(document.activeElement, table.trigger('os'), 'после «Применить» фокус на заголовке колонки');
  table.choose('segment', ['СБ']);
  assert.equal(table.rows(), 1);
  table.choose('segment', ['СБ', 'ММБ']);
  assert.equal(table.rows(), 2, 'значения одной колонки — через «или»');
  table.choose('segment', ['СБ']);
  assert.equal(table.reset.hidden, false);
});

test('D-57 смена канала снимает недостижимый выбор и прячет пустые колонки; сброс снимает всё и ведёт в поиск', () => {
  const abm = render(ABM);
  assert.equal(abm.trigger('os').dataset.active, 'true', 'positive control: выбор с прошлой отрисовки на месте');
  assert.ok(abm.headers().includes('ОС'));

  const nib = render(NIB);
  assert.ok(nib.headers().includes('ОС') && !nib.headers().includes('Версия приложения'));
  assert.equal(nib.trigger('segment').dataset.active, 'true', 'достижимый выбор сохраняется');
  assert.equal(nib.rows(), 1);

  nib.reset.dispatch('click');
  assert.equal(nib.rows(), 2);
  assert.equal(nib.trigger('segment').dataset.active, 'false');
  assert.equal(nib.reset.hidden, true);
  assert.equal(document.activeElement, nib.input);
  assert.equal(render(ABM).rows(), 3, 'после сброса фильтр ОС не возвращается');
});

test('D-57 popover колонки открывается с фокусом на первом чекбоксе, Tab с краёв возвращает к заголовку', () => {
  const table = render(ABM);
  const trigger = table.trigger('segment');
  trigger.dispatch('click');
  const panel = table.panel('segment');
  assert.equal(panel.hidden, false);
  const focusable = panel.querySelectorAll('.control-popover__checkbox, .control-popover__reset, .control-popover__apply');
  assert.equal(document.activeElement, focusable[0]);
  focusable.at(-1).focus();
  const tab = panel.dispatch('keydown', { key: 'Tab', shiftKey: false });
  assert.ok(tab.defaultPrevented);
  assert.equal(document.activeElement, trigger);
  focusable[1].focus();
  assert.equal(panel.dispatch('keydown', { key: 'Tab', shiftKey: false }).defaultPrevented, false, 'positive control: Tab внутри panel не перехватывается');
  trigger.dispatch('click');
});

test('D-57 panel вне заголовка: клик внутри не закрывает, клик вне и Escape закрывают с фокусом на заголовок', () => {
  const table = render(ABM);
  const trigger = table.trigger('os');
  const panel = table.panel('os');
  trigger.dispatch('click');
  document.dispatch('pointerdown', { target: panel.querySelector('.control-popover__checkbox') });
  assert.equal(panel.hidden, false, 'клик по чекбоксу вне item не считается кликом снаружи');
  document.dispatch('pointerdown', { target: table.content });
  assert.equal(panel.hidden, true);

  trigger.dispatch('click');
  panel.dispatch('keydown', { key: 'Escape', stopPropagation() {} });
  assert.equal(panel.hidden, true);
  assert.equal(document.activeElement, trigger);
});

test('D-57 после смены выборки остаются только достижимые значения колонки', () => {
  render(NIB).choose('segment', ['СБ', 'ММБ']);
  const narrowed = render([NIB[0]]);
  assert.match(narrowed.trigger('segment').getAttribute('aria-label'), /выбрано 1$/);
  narrowed.reset.dispatch('click');
});

const rect = (left, width, top = 0, height = 20) => ({ getBoundingClientRect: () => ({ left, width, top, bottom: top + height, right: left + width }) });

test('J-21 hidden appVersion filter is removed outside ABM even when NIB has populated versions', () => {
  const abm = render(ABM);
  abm.reset.dispatch('click');
  abm.choose('appVersion', ['5.12.0']);
  assert.equal(abm.rows(), 2, 'positive control: фильтр версии применён');
  const nib = render(NIB, reference, {state:{channel:'НИБ'}, verbatim:{status:'ready', data:{items:{
    N1:{client_comment:'Текст.', app_version:'5.12.0'}, N2:{client_comment:'Текст.', app_version:'5.11.2'},
  }}}});
  assert.ok(!nib.headers().includes('Версия приложения'));
  assert.equal(nib.rows(), 2, 'скрытый фильтр больше не сужает таблицу');
  assert.equal(nib.reset.hidden, true);
});

test('D-57 popover не выходит за карточку и окно', () => {
  const host = rect(100, 1000);
  assert.deepEqual(popoverOffset(rect(300, 60, 40), host, 280, 2000), { x: 200, y: 60 });
  assert.equal(popoverOffset(rect(1000, 60), host, 280, 2000).x, 720, 'у правого края карточки');
  assert.equal(popoverOffset(rect(1000, 60), host, 280, 900).x, 520, 'окно уже карточки');
  assert.equal(popoverOffset(rect(1000, 60), host, 0, 2000).x, 900, 'positive control: без ширины panel прижатия нет');
});

test('J-181 «Показать ещё» на последней порции прячется — фокус переходит на счётчик строк, а не в начало страницы', () => {
  const many = Array.from({ length: 25 }, (_, index) => rating({ voc_ccode: `M${index}`, segment: 'СБ', operations: ['Вход'] }));
  const texts = { items: Object.fromEntries(many.map(({ voc_ccode: id }) => [id, { client_comment: 'Текст.' }])) };
  const view = render(many, reference, { verbatim: { status: 'ready', data: texts } });
  const more = () => view.content.querySelector('.paging-button');
  const status = view.content.querySelector('.verbatim-detail__status');
  assert.ok(more(), 'positive control: 25 строк — больше одной порции');
  more().focus();
  more().dispatch('click');
  assert.equal(more(), null);
  assert.equal(view.content.querySelector('.verbatim-detail__paging').hidden, true, 'пустой ряд кнопок не держит отступ');
  /* display:flex у ряда перебивает [hidden] браузера — нужно своё правило */
  const css = readFileSync(new URL('../site/css/blocks/verbatim.css', import.meta.url), 'utf8');
  assert.match(css, /\.verbatim-detail__paging\[hidden\]\s*\{[^}]*display:\s*none/);
  assert.equal(document.activeElement, status);
  assert.equal(status.getAttribute('tabindex'), '-1', 'счётчик принимает фокус, но не встаёт в порядок Tab');
});

test('сортировка по колонке: по умолчанию дата — новые сверху; имя сортирует, фильтр — отдельная кнопка; aria-sort', async () => {
  const { nextSort, sortVerbatimRows } = await import('../site/js/blocks/verbatim-table.js');
  assert.deepEqual(nextSort({ key: 'date', direction: 'desc' }, 'date'), { key: 'date', direction: 'asc' }, 'повторный клик — обратно');
  assert.deepEqual(nextSort({ key: 'date', direction: 'desc' }, 'rating'), { key: 'rating', direction: 'asc' }, 'оценка — единицы первыми');
  assert.deepEqual(nextSort({ key: 'rating', direction: 'asc' }, 'date'), { key: 'date', direction: 'desc' }, 'дата — новые сверху');
  const items = [
    { date: '2026-05-02', rating: 5, segment: 'ММБ', os: 'iOS' },
    { date: '2026-05-03', rating: 1, segment: 'КИБ', os: null },
    { date: '2026-05-01', rating: 3, segment: null, os: 'Android' },
  ];
  const by = (key, direction, field) => sortVerbatimRows(items, { key, direction }).map((row) => row[field]);
  assert.deepEqual(by('rating', 'asc', 'rating'), [1, 3, 5]);
  assert.deepEqual(by('date', 'desc', 'date'), ['2026-05-03', '2026-05-02', '2026-05-01']);
  assert.deepEqual(by('segment', 'asc', 'segment'), ['КИБ', 'ММБ', null], 'по алфавиту, пустые — в конце');
  assert.deepEqual(by('os', 'desc', 'os'), ['iOS', 'Android', null], 'пустые — в конце и при убывании');

  const table = render(ABM);
  const th = (key) => [...table.content.querySelector('.verbatim-table').children[0].children[0].children]
    .find((cell) => cell.querySelectorAll('.verbatim-head__sort').some((node) => node.dataset.sort === key));
  assert.equal(th('date').getAttribute('aria-sort'), 'descending', 'по умолчанию — дата, новые сверху');
  assert.equal(th('rating').getAttribute('aria-sort'), null);
  const sortButton = (key) => th(key).querySelectorAll('.verbatim-head__sort')[0];
  try {
    sortButton('rating').dispatch('click');
    assert.equal(th('rating').getAttribute('aria-sort'), 'ascending', 'одна активная сортировка');
    assert.equal(th('date').getAttribute('aria-sort'), null);
    assert.ok(th('rating').querySelector('.verbatim-head__trigger'), 'фильтр — отдельная кнопка рядом с именем');
    assert.equal(table.panel('rating').hidden, true, 'клик по имени не открывает фильтр');
  } finally {
    sortButton('date').dispatch('click');
    if (th('date').getAttribute('aria-sort') !== 'descending') sortButton('date').dispatch('click');
  }
});

test('фильтры с группами: проблема — под своей ФО, категория — под группой негатива; отдельных фильтров ФО и группы нет', async () => {
  const { problemGroups } = await import('../site/js/blocks/verbatim-table.js');
  const { filterPair } = await import('../site/js/core/verbatim.js');
  assert.deepEqual(problemGroups([filterPair('Доступ', 'Не входит'), filterPair('Карты', 'Долго'), filterPair('Платежи', 'Долго'), filterPair(null, 'Ошибка')]), [
    { key: 'Доступ', values: [filterPair('Доступ', 'Не входит')] }, { key: 'Карты', values: [filterPair('Карты', 'Долго')] },
    { key: 'Платежи', values: [filterPair('Платежи', 'Долго')] }, { key: 'Без функ. области', values: [filterPair(null, 'Ошибка')] },
  ], 'проблема под несколькими ФО — в каждой своей; без ФО — последней');

  const table = render(ABM);
  assert.equal(table.trigger('domain'), undefined, 'фильтр ФО — внутри фильтра проблем');
  assert.equal(table.trigger('categoryGroup'), undefined, 'фильтр группы негатива — внутри фильтра категорий');
  assert.ok(table.headers().includes('Функ. область') && table.headers().includes('ДКО: группа негатива'), 'колонки остаются');
  assert.ok(table.trigger('problem'), 'фильтр проблем есть');
});

test('три классификации объяснены в подсказках: триггер и ДКО — из выгрузки, ФО и проблема — наша разметка; ДКО не расшифровывается', async () => {
  const { CLASSIFICATION_HINTS } = await import('../site/js/core/verbatim.js');
  const { CUT_OPTIONS } = await import('../site/js/blocks/verbatim-cards.js');
  assert.match(CLASSIFICATION_HINTS.trigger, /из выгрузки/);
  assert.match(CLASSIFICATION_HINTS.dko, /из выгрузки/);
  assert.match(CLASSIFICATION_HINTS.labeling, /разметка.*функциональная область и конкретная проблема/);
  assert.doesNotMatch(Object.values(CLASSIFICATION_HINTS).join(' '), /ДКО \(|Департамент|Дирекция/, 'ДКО без расшифровки');
  const cut = Object.fromEntries(CUT_OPTIONS.map(({ value, title }) => [value, title]));
  assert.ok(cut.domainProblem.startsWith('Функциональная область') && cut.domainProblem.includes(CLASSIFICATION_HINTS.labeling), 'разрез ФО — разметка, ФО расшифрована');
  assert.ok(cut.categoryPair.includes(CLASSIFICATION_HINTS.dko), 'разрез ДКО — из выгрузки');
  const table = render(ABM);
  const title = (key) => table.trigger(key).title;
  assert.match(title('triggers'), /^Фильтр: Триггер — операция, после которой клиент поставил оценку/);
  assert.ok(title('category').includes(CLASSIFICATION_HINTS.dko));
  assert.match(title('problem'), /наша разметка/);
});
