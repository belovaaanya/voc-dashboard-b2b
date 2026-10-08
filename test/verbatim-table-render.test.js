/** Фильтры по значению в собранной таблице детализации (D-57): то, что не видно по чистым функциям verbatim.js. */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

const document = installFakeDocument();
const { renderVerbatimTable } = await import('../site/js/blocks/verbatim-table.js');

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

function render(slice, withReference = reference) {
  const view = {};
  const block = {
    setHead: (head) => { view.input = head?.controls?.querySelector('.verbatim-search__input'); },
    setState() {},
    setContent: (content) => { view.content = content; },
  };
  renderVerbatimTable(block, {
    slice, reference: withReference, label: (dimension, code) => code,
    verbatim: { status: 'ready', data }, requestVerbatim() {},
  });
  const table = () => view.content.querySelector('.verbatim-table');
  const headers = () => table().children[0].children[0].children.map((th) => th.textContent);
  const rows = () => table().children[1].children.filter((row) => !row.querySelector('.verbatim-table__empty')).length;
  const filter = (label) => view.content.querySelectorAll('.verbatim-filter').find((select) => select.getAttribute('aria-label') === `Фильтр: ${label}`);
  const choose = (label, value) => { const select = filter(label); select.value = value; select.dispatch('change'); return select; };
  return { ...view, headers, rows, filter, choose, reset: view.content.querySelector('.verbatim-detail__reset') };
}

test('D-57 фильтр сужает строки, не пересобирая шапку, и КП выводится через справочник', () => {
  const table = render(ABM);
  assert.equal(table.rows(), 3);
  assert.ok(table.headers().includes('КП'));
  assert.ok(!render(ABM, null).headers().includes('КП'), 'positive control: без справочника колонка КП скрыта');

  const os = table.choose('ОС', 'Android');
  assert.equal(table.rows(), 2);
  assert.equal(table.filter('ОС'), os, 'select тот же узел — фокус остаётся на нём');
  assert.ok(os.classList.contains('verbatim-filter--active'));
  table.choose('Сегмент', 'СБ');
  assert.equal(table.rows(), 1);
  assert.equal(table.reset.hidden, false);
});

test('D-57 смена канала снимает недостижимый выбор и прячет пустые колонки; сброс снимает всё и ведёт в поиск', () => {
  const abm = render(ABM);
  assert.equal(abm.filter('ОС').value, 'Android', 'positive control: выбор с прошлой отрисовки на месте');
  assert.ok(abm.headers().includes('ОС'));

  const nib = render(NIB);
  assert.ok(!nib.headers().includes('ОС') && !nib.headers().includes('Версия приложения'));
  assert.equal(nib.filter('Сегмент').value, 'СБ', 'достижимый выбор сохраняется');
  assert.equal(nib.rows(), 1);

  nib.reset.dispatch('click');
  assert.equal(nib.rows(), 2);
  assert.equal(nib.filter('Сегмент').value, '');
  assert.equal(nib.reset.hidden, true);
  assert.equal(document.activeElement, nib.input);
  assert.equal(render(ABM).rows(), 3, 'после сброса фильтр ОС не возвращается');
});
