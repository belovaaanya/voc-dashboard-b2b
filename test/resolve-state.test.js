/** J-182: разрешение состояния из URL — чистая функция без DOM (state/resolve-state.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pageChannel, resolveLocalPeriods, resolveState } from '../site/js/state/resolve-state.js';
import { defaultPeriod } from '../site/js/core/period.js';
import { rating } from './helpers/ratings.js';

const manifestPeriod = { from: '2026-01-01', to: '2026-05-31', current: '2026-05' };
const fallbackPeriod = defaultPeriod(manifestPeriod);
const reference = { operations: { АБМ: { A: { kp: 'D1' } }, НИБ: { B: { kp: 'D2' } } } };
const rows = [
  rating({ channel: 'АБМ', segment: 'ММБ', operations: ['A'], appeal_date: '2026-05-10' }),
  rating({ channel: 'АБМ', segment: 'СБ', operations: ['A'], appeal_date: '2026-05-11' }),
  rating({ channel: 'НИБ', segment: 'КИБ', operations: ['B'], appeal_date: '2026-05-12' }),
];
const channels = ['АБМ', 'НИБ'];
/* Те же оценки в обеих выгрузках: разбор состояния от версии VOC не зависит; разные выгрузки — в voc-version.test.js */
const resolve = (requested) => resolveState(requested, { rows, voc21: { rows, fallbackPeriod, manifestPeriod }, reference, channels, fallbackPeriod, manifestPeriod });
const event = (overrides = {}) => ({ channel: 'АБМ', dimension: 'segment', key: 'ММБ', days: ['2026-05-10'], ...overrides });

test('RS-1 модуль без DOM и истории браузера: его можно звать из Node', () => {
  const source = readFileSync(new URL('../site/js/state/resolve-state.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\b(window|document|history|location)\./);
  assert.equal(typeof globalThis.window, 'undefined', 'positive control: тест идёт без window');
});

test('RS-2 канал из URL, неизвестный — первый из данных; страница — из списка, иначе «Главная» (роли канала)', () => {
  assert.equal(resolve({ channel: 'НИБ' }).state.channel, 'НИБ');
  assert.equal(resolve({ channel: 'XXX' }).state.channel, 'АБМ');
  assert.equal(resolve({}).state.channel, 'АБМ');
  assert.equal(resolveState({}, { rows: [], reference, channels: [], fallbackPeriod, manifestPeriod }).state.channel, null);
  assert.equal(resolve({ page: 'role-boss' }).state.page, 'role-boss');
  assert.equal(resolve({ page: 'nope' }).state.page, 'roles');
});

test('RS-3 фильтры: скрытые ФО и дирекция снимаются, значения чужого канала — тоже (J-26)', () => {
  const kept = resolve({ channel: 'АБМ', filters: { segment: ['ММБ'], cp: ['D1'], domain: ['Платежи'] } });
  assert.deepEqual(kept.state.filters, { segment: ['ММБ'] });
  const foreign = resolve({ channel: 'АБМ', filters: { segment: ['КИБ'] } });
  assert.deepEqual(foreign.state.filters, {}, 'сегмента КИБ у АБМ нет — фильтр снят, а не сужает молча');
  assert.deepEqual(resolve({ channel: 'НИБ', filters: { segment: ['КИБ'] } }).state.filters, { segment: ['КИБ'] }, 'positive control');
});

test('RS-4 период: без дат — по умолчанию из манифеста, даты preset — preset, иначе custom; вывернутый бросает', () => {
  assert.deepEqual(resolve({}).period, fallbackPeriod);
  const custom = resolve({ preset: 'custom', from: '2026-05-05', to: '2026-05-20' });
  assert.equal(custom.state.preset, 'custom');
  assert.equal(custom.state.from, '2026-05-05');
  assert.throws(() => resolve({ preset: 'custom', from: '2026-05-20', to: '2026-05-05' }));
});

test('RS-5 local period: валидный сохраняется, вывернутый гасит только себя', () => {
  const local = { dynamics: { preset: 'custom', from: '2026-03-01', to: '2026-05-31' } };
  const resolved = resolve({ local });
  assert.deepEqual(Object.keys(resolved.localPeriods), ['dynamics']);
  assert.deepEqual(resolved.state.local, { dynamics: { preset: 'custom', from: '2026-03-01', to: '2026-05-31' } });
  const inverted = resolve({ local: { dynamics: { preset: 'custom', from: '2026-05-31', to: '2026-05-01' } } });
  assert.deepEqual(inverted.localPeriods, {}, 'вывернутый local гасит только себя, дашборд живёт');
  assert.deepEqual(resolveLocalPeriods({}, manifestPeriod), {});
});

test('RS-6 день и дни: вне общего периода и периода аналитики снимаются, внутри любого из них — живут', () => {
  assert.equal(resolve({ focus: '2026-05-10' }).state.focus, '2026-05-10');
  assert.equal(resolve({ focus: '2026-03-10' }).state.focus, null);
  const local = { dynamics: { preset: 'custom', from: '2026-03-01', to: '2026-05-31' } };
  assert.equal(resolve({ focus: '2026-03-10', local }).state.focus, '2026-03-10', 'период аналитики продлевает выбор дня');
  const verbatimOnly = { verbatim: { preset: 'custom', from: '2026-03-01', to: '2026-05-31' } };
  assert.equal(resolve({ focus: '2026-03-10', local: verbatimOnly }).state.focus, null, 'период прямой речи день не продлевает');
  assert.deepEqual(resolve({ days: ['2026-05-11', '2026-03-01', '2026-05-10'] }).state.days, ['2026-05-10', '2026-05-11']);
  assert.equal(Object.hasOwn(resolve({}).state, 'days'), false, 'без дней в запросе поле не появляется');
});

test('RS-7 антидрайвер: версия держится только на АБМ, мусор снимается', () => {
  const version = { cut: 'app_version', key: 'ios 1.0' };
  assert.deepEqual(resolve({ channel: 'АБМ', driver: version }).state.driver, version);
  assert.equal(Object.hasOwn(resolve({ channel: 'НИБ', driver: version }).state, 'driver'), false);
  assert.deepEqual(resolve({ channel: 'НИБ', driver: { cut: 'trigger', key: 'B' } }).state.driver, { cut: 'trigger', key: 'B' });
  assert.equal(Object.hasOwn(resolve({ driver: { cut: 'nope', key: 'x' } }).state, 'driver'), false);
});

test('RS-8 событие календаря: держится при своём канале и выбранном дне из его дней', () => {
  const kept = resolve({ channel: 'АБМ', focus: '2026-05-10', detailEvent: event() });
  assert.deepEqual(kept.state.detailEvent, event());
  assert.equal(resolve({ channel: 'НИБ', focus: '2026-05-10', detailEvent: event() }).state.detailEvent, null, 'чужой канал');
  assert.equal(resolve({ channel: 'АБМ', focus: '2026-05-11', detailEvent: event() }).state.detailEvent, null, 'день не из события');
  assert.equal(resolve({ channel: 'АБМ', detailEvent: event() }).state.detailEvent, null, 'без выбранного дня');
  assert.equal(Object.hasOwn(resolve({ channel: 'АБМ' }).state, 'detailEvent'), false, 'без события в запросе поле не появляется');
});

test('RS-9 кэшбек сужает строки до разрешения измерений; запрос не мутируется', () => {
  const requested = { channel: 'АБМ', filters: { segment: ['ММБ'], cp: ['D1'] }, includeCashback: true };
  const snapshot = structuredClone(requested);
  const resolved = resolve(requested);
  assert.equal(resolved.eligible, rows, 'с кэшбеком — те же строки');
  assert.ok(resolved.dimensions.some(({ key }) => key === 'segment'));
  assert.deepEqual(requested, snapshot);
});

test('RS-10 «Раскатки АБМ» — только канал АБМ: НИБ из ссылки или с прошлой страницы переключается на АБМ', () => {
  assert.equal(resolve({ page: 'features', channel: 'НИБ' }).state.channel, 'АБМ');
  assert.equal(resolve({ page: 'features' }).state.channel, 'АБМ');
  assert.equal(resolve({ page: 'roles', channel: 'НИБ' }).state.channel, 'НИБ', 'positive control: на других страницах канал из ссылки');
  assert.equal(pageChannel('features', channels), 'АБМ');
  assert.equal(pageChannel('roles', channels), null);
  /* Выгрузка без АБМ: страница не держит несуществующий канал, канал выбирается как обычно */
  assert.equal(pageChannel('features', ['НИБ']), null);
  assert.equal(resolveState({ page: 'features', channel: 'НИБ' }, { rows, reference, channels: ['НИБ'], fallbackPeriod, manifestPeriod }).state.channel, 'НИБ');
});
