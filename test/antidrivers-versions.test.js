/** J-112: разрез версий приложения в антидрайверах — только АБМ. J-135: платформы — галочками, схлопывания версий нет. */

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
} = await import('../site/js/core/antidrivers.js');

installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderAntidrivers } = await import('../site/js/blocks/antidrivers.js');
const { channelDimensions } = await import('../site/js/core/dimensions.js');
const { createLabels } = await import('../site/js/core/labels.js');
const { customPeriod } = await import('../site/js/core/period.js');
const { createSelector } = await import('../site/js/state/selection.js');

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
const tabs = (block, label) => [...(group(block, label)?.children ?? [])].map((node) => node.dataset.label);
const click = (block, label, text) => [...group(block, label).children].find((node) => node.dataset.label === text).dispatch('click');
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
/* J-149: платформы — секциями карты с подзаголовками; локального фильтра нет */
const sectionTitles = (block) => block.element.querySelectorAll('.heatmap__section-title').map((node) => node.children[0].textContent);
const osList = (block) => (sectionTitles(block).length ? sectionTitles(block) : undefined);
const shownOf = (block, os) => withOs(block).filter((key) => key.startsWith(`${os} `)).map(stripOs);
const moreOf = (block, os) => block.element.querySelectorAll('.heatmap-more').find((node) => node.dataset.section === os);
const readable = (node) => (node?.textContent ?? '').replaceAll('\u00a0', ' ');

function openVersions(context = contextFor()) {
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, context);
  click(block, CUT, 'Версии');
  return block;
}

test('J-135 versionKey SHOULD keep the version as is: no collapsing', () => {
  assert.deepEqual(['12.3.0', '12.3.1', '12.3', ' 12.3.0 '].map((version) => versionKey(version)), ['12.3.0', '12.3.1', '12.3', '12.3.0']);
  for (const blank of [null, undefined, '', '  ']) assert.equal(versionKey(blank), NO_VERSION);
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

test('J-112 versionOsChoices SHOULD keep the order Android, iOS and list only what is in the slice', () => {
  assert.deepEqual(versionOsChoices(ROWS), ['and', 'ios']);
  assert.deepEqual(versionOsChoices([fact('And', '1.0.0', 5)]), ['and']);
  assert.deepEqual(versionOsChoices([fact('Win', '1.0.0', 5)]), []);
});

test('J-112 a version row SHOULD count its own ratings', () => {
  const rows = ROWS.filter((row) => row.device_os === 'ios' && row.channel === 'АБМ' && row.app_version?.startsWith('12.3'));
  const { rows: [exact] } = buildHeatmap(rows, PERIOD, 'day', (row) => [versionKey(row.app_version)], ['12.3.0']);
  assert.equal(exact.cells[0].mentions, 2);
  assert.equal(exact.cells[0].voc, 5);
});

test('J-112, J-149 АБМ SHOULD add «Версии» last; platforms are sections, not a local filter', () => {
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, contextFor());
  const cuts = tabs(block, CUT);
  assert.equal(cuts.at(-1), 'Версии');
  assert.equal(osList(block), undefined, 'в первом разрезе секций нет');
  click(block, CUT, 'Версии');
  assert.deepEqual(osList(block), ['Android', 'iOS'], 'секции — Android, затем iOS');
  assert.equal(block.element.querySelector('.os-checks'), null, 'J-149: галочек платформ нет');
  assert.equal(block.element.textContent.includes('Без последней цифры'), false, 'J-135: схлопывания нет');
  assert.deepEqual(cuts, ['Триггеры', 'Продукты', 'Версии'], 'J-128: ДКО в антидрайверах больше нет');
  click(block, CUT, 'Продукты');
  assert.equal(osList(block), undefined);
});

test('J-112, J-149 each platform section SHOULD list its versions by frequency and keep other OS out', () => {
  const block = openVersions();
  assert.deepEqual(shownOf(block, 'iOS'), ['12.3.0', '12.3.1', '12.4.0', NO_VERSION], 'частотность, затем ключ; пустая версия — явной строкой');
  assert.deepEqual(shownOf(block, 'Android'), ['7.1.0', '7.1.2'], 'код And считается Android');
  assert.equal(shown(block).includes('99.0.0') || shown(block).includes('98.0.0'), false, 'другая ОС и оценка без ОС не показаны');
  const labels = block.element.querySelectorAll('.heatmap__row-label').map((node) => node.textContent);
  assert.ok(labels.some((text) => text.startsWith('12.3.0')) && !labels.some((text) => /(iOS|Android)/.test(text)), 'у строки — номер, платформа — в подзаголовке секции');
  assert.deepEqual(block.element.querySelectorAll('.heatmap__section-count').map(readable), ['2 версии', '4 версии']);
});

test('J-112 damage SHOULD be measured inside the selected OS', () => {
  const block = openVersions();
  click(block, 'Подсветка тепловой карты', 'Урон');
  /* iOS: 5 оценок. Версия 12.3.1 с оценкой 1: 1 × (1 − 5) / 5. По всему срезу АБМ было бы −4 / 9 */
  assert.match(cellLabel(block, '12.3.1'), /урон −0,800/);
  click(block, 'Подсветка тепловой карты', 'План');
});

test('J-112 rows SHOULD follow frequency, not version order', () => {
  /* Частотность: 2.0.0 (3), затем 1.5.0 и 1.5.1 (по 2) */
  const rows = [
    ...['2.0.0', '2.0.0', '2.0.0', '1.5.0', '1.5.0', '1.5.1', '1.5.1'].map((version) => fact('ios', version, 5)),
    fact('ios', '0.9.0', 5),
  ];
  const block = openVersions(contextFor({}, 'АБМ', rows));
  assert.deepEqual(shown(block), ['2.0.0', '1.5.0', '1.5.1', '0.9.0']);
});

test('J-149 «Показать ещё» SHOULD expand only its own platform section', () => {
  const rows = [
    ...Array.from({ length: 12 }, (_, index) => fact('ios', `3.${index}.0`, 5)),
    ...Array.from({ length: 12 }, (_, index) => fact('and', `4.${index}.0`, 5)),
  ];
  const block = openVersions(contextFor({}, 'АБМ', rows));
  assert.deepEqual([shownOf(block, 'iOS').length, shownOf(block, 'Android').length], [10, 10]);
  moreOf(block, 'ios').dispatch('click');
  assert.deepEqual([shownOf(block, 'iOS').length, shownOf(block, 'Android').length], [12, 10], 'раскрыта только iOS');
  assert.match(readable(block.element.querySelector('.heatmap-pagination__status')), /Android: 10 из 12 · iOS: 12 из 12/);
});

test('J-112, J-149 the selected day SHOULD keep only platforms with ratings that day', () => {
  const two = customPeriod('2026-05-01', '2026-05-02');
  const rows = [
    rating({ appeal_date: '2026-05-01', device_os: 'ios', app_version: '1.0.0', mark: 5 }),
    rating({ appeal_date: '2026-05-02', device_os: 'and', app_version: '2.0.0', mark: 1 }),
    rating({ appeal_date: '2026-05-02', device_os: 'and', app_version: '2.1.0', mark: 5 }),
    rating({ appeal_date: '2026-05-03', device_os: 'Win', app_version: '3.0.0', mark: 5 }),
  ];
  const block = openVersions(contextFor({}, 'АБМ', rows, null, two));
  assert.deepEqual(osList(block), ['Android', 'iOS'], 'positive control: за период обе ОС');
  renderAntidrivers(block, contextFor({}, 'АБМ', rows, '2026-05-02', two));
  assert.deepEqual(osList(block), ['Android'], 'в выбранный день только Android');
  assert.deepEqual(shown(block).sort(), ['2.0.0', '2.1.0']);
  click(block, 'Подсветка тепловой карты', 'Урон');
  assert.match(cellLabel(block, '2.0.0'), /урон −2,000/, 'знаменатель — оценки ОС за день');
  click(block, 'Подсветка тепловой карты', 'План');
  renderAntidrivers(block, contextFor({}, 'АБМ', rows, '2026-05-03', two));
  assert.match(block.element.textContent.replaceAll('\u00a0', ' '), /Нет оценок iOS и Android/, 'в день нет ни одной из двух');
  renderAntidrivers(block, contextFor());
});

test('J-112, J-149 the header OS filter SHOULD leave one platform section', () => {
  const block = openVersions();
  renderAntidrivers(block, contextFor({ os: ['Android'] }));
  assert.deepEqual(osList(block), ['Android'], 'только ОС фильтра шапки');
  assert.deepEqual(shown(block), ['7.1.0', '7.1.2'], 'фильтр и секции считают and и And одной ОС');
  renderAntidrivers(block, contextFor({ os: ['iOS'] }));
  assert.deepEqual(osList(block), ['iOS']);
  renderAntidrivers(block, contextFor());
  assert.deepEqual(osList(block), ['Android', 'iOS'], 'снятый фильтр возвращает обе секции');
});

test('J-112 a slice without iOS and Android SHOULD say so instead of an empty map', () => {
  const block = openVersions();
  renderAntidrivers(block, contextFor({ os: ['Win'] }));
  assert.equal(osList(block), undefined);
  assert.match(block.element.textContent.replaceAll('\u00a0', ' '), /Нет оценок iOS и Android/);
  assert.equal(block.element.querySelector('.heatmap'), null);
  assert.equal(download(block), null, 'выгружать нечего');
  renderAntidrivers(block, contextFor());
});

test('J-112 НИБ SHOULD have no versions and SHOULD fall back to the first cut', () => {
  const block = openVersions();
  renderAntidrivers(block, contextFor({}, 'НИБ'));
  assert.equal(tabs(block, CUT).includes('Версии'), false);
  assert.equal(osList(block), undefined);
  assert.equal([...group(block, CUT).children].find((node) => node.getAttribute('aria-selected') === 'true').dataset.label, 'Триггеры');
  assert.equal(shown(block).includes('55.0.0'), false);

  renderAntidrivers(block, contextFor());
  assert.equal(tabs(block, CUT).includes('Версии'), true, 'positive control: у АБМ разрез снова есть');
  assert.equal(osList(block), undefined, 'возврат на АБМ — первый разрез, как после любого недоступного выбора');
});

test('J-112 an old build without the field SHOULD not show the cut', () => {
  const old = [rating({ channel: 'АБМ', device_os: 'ios' })];
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, contextFor({}, 'АБМ', old));
  assert.equal(tabs(block, CUT).includes('Версии'), false);
});

test('J-112, J-149 the download SHOULD match the screen: platforms of the slice and all version rows', async (t) => {
  const block = openVersions();
  renderAntidrivers(block, contextFor({ os: ['Android'] }));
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
  for (const expected of ['ОС версий', 'Android', 'Версии', 'Версия', '7.1.0', 'Влияние']) {
    assert.ok(text.includes(expected), `в книге есть «${expected}»`);
  }
  assert.equal(text.includes('12.3'), false, 'другой ОС в книге нет');
  renderAntidrivers(block, contextFor());
});

test('J-128, J-149 both platforms SHOULD be on screen at once, each row keyed with its platform', () => {
  const block = createBlock({ id: 'antidrivers', title: 'Антидрайверы' });
  renderAntidrivers(block, contextFor());
  click(block, CUT, 'Версии');
  const keys = withOs(block);
  assert.ok(keys.includes('iOS 12.3.0') && keys.includes('Android 7.1.0'), 'обе платформы на экране');
  assert.ok(keys.every((key) => /^(iOS|Android) /.test(key)), 'ключ строки — с платформой: выбор строки различает 12.4 iOS и Android');
  assert.ok(!keys.some((key) => key.includes('99.0.0') || key.includes('98.0.0')), 'другая ОС и оценка без ОС не входят');
  const androidRows = keys.filter((key) => key.startsWith('Android '));
  assert.deepEqual(keys.slice(0, androidRows.length), androidRows, 'сначала вся секция Android, затем iOS');
});

test('J-180 one OS map and one version key: heatmap row, driver pick and calendar «Релизы АБМ» agree', async () => {
  const { osCode, osName } = await import('../site/js/core/dimensions.js');
  const { numberedVersionKey, versionRowKey } = await import('../site/js/core/antidrivers.js');
  const { detectReleases } = await import('../site/js/core/calendar.js');
  assert.deepEqual([' IOS ', 'And', 'android', 'Win', null].map(osCode), ['ios', 'and', 'and', null, null]);
  assert.deepEqual(['ios', 'AND', 'Win', ''].map(osName), ['iOS', 'Android', 'Win', null]);
  const numbered = { device_os: 'And', app_version: ' 2.1.0 ' };
  assert.equal(versionRowKey(numbered), 'Android 2.1.0');
  assert.equal(numberedVersionKey(numbered), versionRowKey(numbered));
  assert.equal(versionRowKey({ device_os: 'ios', app_version: '' }), 'iOS Без версии', 'heatmap keeps a row for ratings without a version');
  assert.equal(numberedVersionKey({ device_os: 'ios', app_version: '' }), null, '«Без версии» is never a released version');
  const rows = [
    { appeal_date: '2026-05-01', mark: 5, voc_ccode: 'A', device_os: 'ios', app_version: '1.0', operations: [] },
    { appeal_date: '2026-05-05', mark: 4, voc_ccode: 'B', device_os: 'ios', app_version: '', operations: [] },
    { appeal_date: '2026-05-06', mark: 4, voc_ccode: 'C', device_os: 'IOS', app_version: '1.1', operations: [] },
  ];
  assert.deepEqual(detectReleases({ allRows: rows, period: { from: '2026-05-02', to: '2026-05-31' } }).map(({ key, status }) => [key, status]), [['iOS 1.1', 'no-date']]);
});
