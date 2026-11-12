/** J-112: разрез версий приложения в антидрайверах — только АБМ, одна ОС, схлопывание без последней цифры. */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

const {
  buildHeatmap,
  NO_VERSION,
  offersVersions,
  versionKey,
  versionOs,
  versionOsChoices,
  versionProjection,
} = await import('../site/js/antidrivers.js');

installFakeDocument();
const { createBlock } = await import('../site/js/block.js');
const { renderAntidrivers } = await import('../site/js/blocks/antidrivers.js');
const { channelDimensions } = await import('../site/js/dimensions.js');
const { createLabels } = await import('../site/js/labels.js');
const { customPeriod } = await import('../site/js/period.js');
const { createSelector } = await import('../site/js/selection.js');

const PERIOD = customPeriod('2026-05-01', '2026-05-01');
const fact = (os, version, mark, channel = 'АБМ') => rating({ device_os: os, app_version: version, mark, channel });

const ROWS = [
  fact('ios', '12.3.0', 5),
  fact('ios', '12.3.0', 5),
  fact('ios', '12.3.1', 1),
  fact('ios', '12.4.0', 2),
  fact('ios', null, 4),
  /* Код Android бывает в другом регистре: выгрузка пишет его как есть */
  fact('And', '7.1.0', 3),
  fact('and', '7.1.2', 5),
  /* Другая ОС и оценка без ОС не входят ни в одну из двух */
  fact('Win', '99.0.0', 1),
  fact(null, '98.0.0', 1),
  /* У НИБ версии тоже бывают, но разреза там нет */
  fact('ios', '55.0.0', 1, 'НИБ'),
];

function contextFor(filters = {}, channel = 'АБМ', rows = ROWS, focus = null, period = PERIOD) {
  const state = { channel, filters, focus };
  const eligible = rows.filter((row) => row.channel === channel);
  const dimensions = channelDimensions(rows, channel, null);
  const select = createSelector({ rows: eligible, state, period, dimensions, reference: null });
  const current = select();
  return {
    rows: eligible,
    slice: current.rows,
    previousSlice: current.previous,
    state,
    period,
    previousPeriod: current.previousPeriod,
    reference: null,
    label: createLabels(null),
    select,
    setState() {},
  };
}

const group = (block, label) => block.element.querySelectorAll('.segmented').find((node) => node.attributes['aria-label'] === label);
const tabs = (block, label) => group(block, label)?.children.map((node) => node.dataset.label);
const click = (block, label, text) => group(block, label).children.find((node) => node.dataset.label === text).dispatch('click');
/*
  Подпись строки хранит и видимый текст, и подсказку (R-47), поэтому ключ — из имени ячейки.
  J-128: ключ строки — «платформа номер»; при одной ОС проверки ниже сравнивают номер, платформу — отдельный тест
*/
const withOs = (block) => [...new Set(block.element.querySelectorAll('.heatmap-cell').map((node) => node.attributes['aria-label'].split(', ')[0]))];
const stripOs = (key) => key.replace(/^(iOS|Android) /, '');
const shown = (block) => withOs(block).map(stripOs);
const download = (block) => block.element.querySelectorAll('.card__action').find((node) => node.dataset.action === 'download') ?? null;
const cellLabel = (block, key) => block.element.querySelectorAll('.heatmap-cell')
  .map((node) => stripOs(node.attributes['aria-label'].replaceAll(' ', ' ')))
  .find((text) => text.startsWith(`${key},`));

const CUT = 'Разрез антидрайверов';
const OS = 'Платформа версий';
const COLLAPSE = 'Схлопывание версий';

function openVersions(context = contextFor()) {
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, context);
  click(block, CUT, 'Версии');
  return block;
}

/* Выбор живёт в модуле, как разрез: каждый тест начинает с iOS и всех версий */
function reset(block) {
  if (group(block, COLLAPSE)) click(block, COLLAPSE, 'Все версии');
  if (tabs(block, OS)?.includes('iOS')) click(block, OS, 'iOS');
}

test('J-112 versionKey SHOULD drop only the last part of a three-part version', () => {
  assert.deepEqual(['12.3.0', '12.3.1', '12.3', '12', '12.3.0.7', ' 12.3.0 '].map((version) => versionKey(version, true)),
    ['12.3', '12.3', '12.3', '12', '12.3.0', '12.3']);
  assert.equal(versionKey('12.3.0'), '12.3.0', 'positive control: без схлопывания версия не меняется');
  for (const blank of [null, undefined, '', '  ']) {
    assert.equal(versionKey(blank), NO_VERSION);
    assert.equal(versionKey(blank, true), NO_VERSION);
  }
});

test('J-112 versionOs SHOULD ignore case and leave any other OS out', () => {
  assert.deepEqual(['ios', 'iOS', ' IOS ', 'and', 'And', 'AND', 'Android'].map((os) => versionOs({ device_os: os })),
    ['ios', 'ios', 'ios', 'and', 'and', 'and', 'and']);
  assert.deepEqual(['Win', 'constructor', '', null, undefined].map((os) => versionOs({ device_os: os })),
    [null, null, null, null, null]);
});

test('J-112 the cut SHOULD be offered only for АБМ with versions, not whenever versions exist', () => {
  assert.equal(offersVersions(ROWS, 'АБМ'), true);
  assert.equal(ROWS.some((row) => row.channel === 'НИБ' && row.app_version), true, 'positive control: у НИБ версии есть');
  assert.equal(offersVersions(ROWS, 'НИБ'), false);
  assert.equal(offersVersions([rating({ channel: 'АБМ' }), rating({ channel: 'АБМ', app_version: ' ' })], 'АБМ'), false, 'старая сборка без поля');
});

test('J-112 versionOsChoices SHOULD keep the order iOS, Android and list only what is in the slice', () => {
  assert.deepEqual(versionOsChoices(ROWS), ['ios', 'and']);
  assert.deepEqual(versionOsChoices([fact('And', '1.0.0', 5)]), ['and']);
  assert.deepEqual(versionOsChoices([fact('Win', '1.0.0', 5)]), []);
});

test('J-112 a collapsed row SHOULD recompute VOC from ratings, not average the versions', () => {
  const rows = ROWS.filter((row) => row.device_os === 'ios' && row.channel === 'АБМ' && row.app_version?.startsWith('12.3'));
  const keys = ['12.3'];
  const { rows: [merged] } = buildHeatmap(rows, PERIOD, 'day', versionProjection(true), keys);
  assert.equal(merged.cells[0].mentions, 3);
  assert.equal(merged.cells[0].voc, 11 / 3, 'оценки 5, 5, 1, а не среднее версий (5 + 1) / 2');
  const { rows: [exact] } = buildHeatmap(rows, PERIOD, 'day', versionProjection(false), ['12.3.0']);
  assert.equal(exact.cells[0].voc, 5, 'positive control: без схлопывания версии раздельно');
});

test('J-112 АБМ SHOULD add «Версии» last, and other cuts SHOULD not get version controls', () => {
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, contextFor());
  const cuts = tabs(block, CUT);
  assert.equal(cuts.at(-1), 'Версии');
  assert.equal(group(block, OS), undefined, 'в первом разрезе переключателя ОС нет');
  assert.equal(group(block, COLLAPSE), undefined);
  click(block, CUT, 'Версии');
  assert.deepEqual(tabs(block, OS), ['iOS и Android', 'iOS', 'Android']);
  assert.deepEqual(tabs(block, COLLAPSE), ['Все версии', 'Без последней цифры']);
  assert.deepEqual(cuts, ['Триггеры', 'Продукты', 'Версии'], 'J-128: ДКО в антидрайверах больше нет');
  click(block, CUT, 'Продукты');
  assert.equal(group(block, OS), undefined);
});

test('J-112 the OS switch SHOULD show one OS by frequency and keep other OS out', () => {
  const block = openVersions();
  reset(block);
  assert.deepEqual(shown(block), ['12.3.0', '12.3.1', '12.4.0', NO_VERSION], 'частотность, затем ключ; пустая версия — явной строкой');
  click(block, OS, 'Android');
  assert.deepEqual(shown(block), ['7.1.0', '7.1.2'], 'код And считается Android');
  assert.equal(shown(block).includes('99.0.0') || shown(block).includes('98.0.0'), false, 'другая ОС и оценка без ОС не показаны');
  assert.equal(shown(block).includes('12.3.0'), false, 'positive control: iOS пропал');
  reset(block);
});

test('J-112 damage SHOULD be measured inside the selected OS', () => {
  const block = openVersions();
  reset(block);
  click(block, 'Подсветка тепловой карты', 'Урон');
  /* iOS: 5 оценок. Версия 12.3.1 с оценкой 1: 1 × (1 − 5) / 5. По всему срезу АБМ было бы −4 / 9 */
  assert.match(cellLabel(block, '12.3.1'), /урон −0,800/);
  click(block, 'Подсветка тепловой карты', 'План');
});

test('J-112 collapse SHOULD merge rows, reorder them by frequency and reset the row limit', () => {
  const many = Array.from({ length: 12 }, (_, index) => fact('ios', `3.${index}.0`, 5));
  const block = openVersions(contextFor({}, 'АБМ', many));
  reset(block);
  assert.equal(shown(block).length, 10);
  block.element.querySelector('.heatmap-more').dispatch('click');
  assert.equal(shown(block).length, 12, 'positive control: раскрыто');
  click(block, COLLAPSE, 'Без последней цифры');
  assert.equal(shown(block).length, 10, 'схлопывание меняет состав строк и сбрасывает лимит');
  reset(block);

  const merged = openVersions();
  reset(merged);
  click(merged, COLLAPSE, 'Без последней цифры');
  assert.deepEqual(shown(merged), ['12.3', '12.4', NO_VERSION]);
  assert.match(cellLabel(merged, '12.3'), /VOC 3,67, 3 оценки с упоминанием/);
  reset(merged);
});

test('J-112 rows SHOULD follow frequency, not version order, and collapse SHOULD re-rank them', () => {
  /* Точная частотность: 2.0.0 (3), затем 1.5.0 и 1.5.1 (по 2); схлопнутая: 1.5 (4) выше 2.0 (3) */
  const rows = [
    ...['2.0.0', '2.0.0', '2.0.0', '1.5.0', '1.5.0', '1.5.1', '1.5.1'].map((version) => fact('ios', version, 5)),
    fact('ios', '0.9.0', 5),
  ];
  const block = openVersions(contextFor({}, 'АБМ', rows));
  reset(block);
  assert.deepEqual(shown(block), ['2.0.0', '1.5.0', '1.5.1', '0.9.0']);
  click(block, COLLAPSE, 'Без последней цифры');
  assert.deepEqual(shown(block), ['1.5', '2.0', '0.9']);
  reset(block);
});

test('J-112 changing the OS SHOULD reset the row limit', () => {
  const rows = [
    ...Array.from({ length: 12 }, (_, index) => fact('ios', `3.${index}.0`, 5)),
    ...Array.from({ length: 12 }, (_, index) => fact('and', `4.${index}.0`, 5)),
  ];
  const block = openVersions(contextFor({}, 'АБМ', rows));
  reset(block);
  block.element.querySelector('.heatmap-more').dispatch('click');
  assert.equal(shown(block).length, 12, 'positive control: раскрыто');
  click(block, OS, 'Android');
  assert.equal(shown(block).length, 10);
  reset(block);
});

test('J-112 the selected day SHOULD narrow the switch and keep the preference', () => {
  const two = customPeriod('2026-05-01', '2026-05-02');
  const rows = [
    rating({ appeal_date: '2026-05-01', device_os: 'ios', app_version: '1.0.0', mark: 5 }),
    rating({ appeal_date: '2026-05-02', device_os: 'and', app_version: '2.0.0', mark: 1 }),
    rating({ appeal_date: '2026-05-02', device_os: 'and', app_version: '2.1.0', mark: 5 }),
    rating({ appeal_date: '2026-05-03', device_os: 'Win', app_version: '3.0.0', mark: 5 }),
  ];
  const block = openVersions(contextFor({}, 'АБМ', rows, null, two));
  reset(block);
  assert.deepEqual(tabs(block, OS), ['iOS и Android', 'iOS', 'Android'], 'positive control: за период обе ОС');
  renderAntidrivers(block, contextFor({}, 'АБМ', rows, '2026-05-02', two));
  assert.deepEqual(tabs(block, OS), ['Android'], 'в выбранный день только Android');
  assert.deepEqual(shown(block).sort(), ['2.0.0', '2.1.0']);
  click(block, 'Подсветка тепловой карты', 'Урон');
  assert.match(cellLabel(block, '2.0.0'), /урон −2,000/, 'знаменатель — оценки ОС за день');
  click(block, 'Подсветка тепловой карты', 'План');
  renderAntidrivers(block, contextFor({}, 'АБМ', rows, '2026-05-03', two));
  assert.match(block.element.textContent.replaceAll('\u00a0', ' '), /Нет оценок iOS и Android/, 'в день нет ни одной из двух');
  renderAntidrivers(block, contextFor({}, 'АБМ', rows, null, two));
  assert.equal(group(block, OS).children.find((node) => node.getAttribute('aria-selected') === 'true').dataset.label, 'iOS', 'снятая дата возвращает выбор');
  renderAntidrivers(block, contextFor());
});

test('J-112 the header OS filter SHOULD narrow the switch, and the preference SHOULD survive it', () => {
  const block = openVersions();
  reset(block);
  renderAntidrivers(block, contextFor({ os: ['Android'] }));
  assert.deepEqual(tabs(block, OS), ['Android'], 'только ОС фильтра шапки');
  assert.deepEqual(shown(block), ['7.1.0', '7.1.2'], 'фильтр и вкладка считают and и And одной ОС');
  renderAntidrivers(block, contextFor({ os: ['iOS'] }));
  assert.deepEqual(tabs(block, OS), ['iOS']);
  renderAntidrivers(block, contextFor());
  assert.equal(group(block, OS).children.find((node) => node.getAttribute('aria-selected') === 'true').dataset.label, 'iOS', 'снятый фильтр возвращает выбор');
});

test('J-112 a slice without iOS and Android SHOULD say so instead of an empty map', () => {
  const block = openVersions();
  renderAntidrivers(block, contextFor({ os: ['Win'] }));
  assert.equal(group(block, OS), undefined);
  assert.match(block.element.textContent.replaceAll('\u00a0', ' '), /Нет оценок iOS и Android/);
  assert.equal(block.element.querySelector('.heatmap'), null);
  assert.equal(download(block), null, 'выгружать нечего');
  renderAntidrivers(block, contextFor());
});

test('J-112 НИБ SHOULD have no versions and SHOULD fall back to the first cut', () => {
  const block = openVersions();
  renderAntidrivers(block, contextFor({}, 'НИБ'));
  assert.equal(tabs(block, CUT).includes('Версии'), false);
  assert.equal(group(block, OS), undefined);
  assert.equal(group(block, COLLAPSE), undefined);
  assert.equal(group(block, CUT).children.find((node) => node.getAttribute('aria-selected') === 'true').dataset.label, 'Триггеры');
  assert.equal(shown(block).includes('55.0.0'), false);

  renderAntidrivers(block, contextFor());
  assert.equal(tabs(block, CUT).includes('Версии'), true, 'positive control: у АБМ разрез снова есть');
  assert.equal(group(block, OS), undefined, 'возврат на АБМ — первый разрез, как после любого недоступного выбора');
});

test('J-112 an old build without the field SHOULD not show the cut', () => {
  const old = [rating({ channel: 'АБМ', device_os: 'ios' })];
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, contextFor({}, 'АБМ', old));
  assert.equal(tabs(block, CUT).includes('Версии'), false);
});

test('J-112 the download SHOULD match the screen: OS, collapse and version rows', async (t) => {
  const block = openVersions();
  reset(block);
  click(block, OS, 'Android');
  click(block, COLLAPSE, 'Без последней цифры');
  let blob;
  t.mock.method(URL, 'createObjectURL', (value) => {
    blob = value;
    return 'blob:test';
  });
  t.mock.method(URL, 'revokeObjectURL', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  /* В fake DOM ссылка не умеет click: скачивание проверяется по содержимому книги */
  const create = document.createElement.bind(document);
  t.mock.method(document, 'createElement', (tag) => Object.assign(create(tag), { click() {} }));
  download(block).dispatch('click');
  const text = new TextDecoder().decode(await blob.arrayBuffer());
  for (const expected of ['ОС версий', 'Android', 'Без последней цифры', 'Версии', 'Версия', '7.1']) {
    assert.ok(text.includes(expected), `в книге есть «${expected}»`);
  }
  assert.equal(text.includes('7.1.0'), false, 'строки схлопнуты, как на экране');
  assert.equal(text.includes('12.3'), false, 'другой ОС в книге нет');
  reset(block);
});

test('J-128 «iOS и Android» SHOULD list both platforms with the platform in the row key', () => {
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, contextFor());
  click(block, CUT, 'Версии');
  click(block, OS, 'iOS и Android');
  const keys = withOs(block);
  assert.ok(keys.includes('iOS 12.3.0') && keys.includes('Android 7.1.0'), 'обе платформы в одном списке');
  assert.ok(keys.every((key) => /^(iOS|Android) /.test(key)), 'у каждой строки — её платформа');
  assert.ok(!keys.some((key) => key.includes('99.0.0') || key.includes('98.0.0')), 'другая ОС и оценка без ОС не входят');
  const labels = block.element.querySelectorAll('.heatmap__os').map((node) => node.textContent);
  assert.ok(labels.includes('iOS') && labels.includes('Android'), 'платформа — меткой у строки');
  click(block, OS, 'Android');
  assert.ok(withOs(block).every((key) => key.startsWith('Android ')), 'positive control: одна ОС сужает список');
  click(block, OS, 'iOS');
});
