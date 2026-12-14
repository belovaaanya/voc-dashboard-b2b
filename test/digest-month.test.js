/** Страница дайджеста (неделя 16–22.11): шапка — канал и «Месяц», без фильтров; месяц — явный выбор, старые ссылки — по периоду. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeElement, installFakeDocument } from './fake-dom.js';
import { channelDimensions } from '../site/js/core/dimensions.js';

const document = installFakeDocument();
const { renderHeader } = await import('../site/js/shell/header.js');
const { monthRows, monthTitle } = await import('../site/js/components/month-picker.js');
const { selectedMonth, digestMonthControl } = await import('../site/js/blocks/digest.js');
const { renderSideNav } = await import('../site/js/shell/side-nav.js');

const period = { from: '2026-04-01', to: '2026-06-30' };
const rows = [{ channel: 'АБМ', segment: 'S', role: 'R', operations: [], device_os: 'ios' }];
const manifest = { period: { from: '2026-01-01', to: '2026-06-30' }, generated_at: '2026-07-01T00:00:00Z' };
const at = (date) => ({ channel: 'АБМ', appeal_date: date, score: 5 });
const channelRows = [at('2025-12-10'), at('2026-04-02'), at('2026-05-03'), at('2026-06-30')];

function header(overrides = {}) {
  const host = new FakeElement('div');
  renderHeader(host, {
    channels: ['АБМ'], dimensions: channelDimensions(rows, 'АБМ', null), state: { channel: 'АБМ', filters: {} }, period,
    label: (_d, value) => value, reference: null, manifest, source: 'data', rowsInSlice: 1,
    comparedTo: { from: '2026-01-01', to: '2026-03-31' },
    onChannelChange() {}, onPeriodChange() {}, onFilterChange() {}, onCashbackChange() {}, ...overrides,
  });
  return host;
}

test('дайджест: в шапке канал и «Месяц» вместо периода; фильтров среза, кэшбека и строки базы дельт нет', () => {
  const chosen = [];
  const host = header({ month: { value: '2026-05', months: ['2025-12', '2026-04', '2026-05', '2026-06'], onChange: (month) => chosen.push(month) } });
  const trigger = host.querySelector('[data-action="digest-month"]');
  assert.ok(trigger, 'positive control: выбор месяца есть');
  assert.equal(trigger.querySelector('.filters__control-label').textContent, 'Май 2026');
  assert.equal(host.querySelector('#period-popover'), null, 'периода шапки на дайджесте нет');
  assert.equal(host.querySelectorAll('.filters__control').filter((node) => node.dataset.dimension).length, 0, 'фильтров среза нет');
  assert.equal(host.querySelector('[data-action="cashback"]'), null);
  assert.equal(host.querySelector('[data-action="more-filters"]'), null);
  assert.equal(host.querySelector('.shell-head__compared'), null, 'строка «Изменения в карточках метрик» не про дайджест');
  const june = host.querySelectorAll('.control-popover__preset').find((node) => node.dataset.month === '2026-06');
  june.dispatch('click');
  assert.deepEqual(chosen, ['2026-06']);
  const main = header();
  assert.ok(main.querySelector('#period-popover') && main.querySelector('[data-action="cashback"]') && main.querySelector('.shell-head__compared'),
    'positive control: на главной период, кэшбек и база дельт на месте');
});

test('месяцы — по годам, новые сверху; выбранный подсвечен', () => {
  assert.deepEqual(monthRows(['2025-12', '2026-04', '2026-06', '2026-05']), [['2026', ['2026-06', '2026-05', '2026-04']], ['2025', ['2025-12']]]);
  assert.equal(monthTitle('2026-05'), 'Май 2026');
  const host = header({ month: { value: '2026-04', months: ['2026-04', '2026-05'], onChange() {} } });
  const pressed = host.querySelectorAll('.control-popover__preset').filter((node) => node.getAttribute('aria-pressed') === 'true');
  assert.deepEqual(pressed.map((node) => node.dataset.month), ['2026-04']);
});

test('месяц дайджеста: выбранный в URL важнее периода; старая ссылка без month — месяц конца периода, как раньше', () => {
  const context = (state, to = '2026-06-30') => ({ channelRows, state: { channel: 'АБМ', ...state }, period: { from: '2026-04-01', to } });
  assert.equal(selectedMonth(context({ month: '2026-04' })), '2026-04', 'явный выбор не перебивается периодом 01.04–30.06');
  assert.equal(selectedMonth(context({})), '2026-06', 'без month — месяц конца периода');
  assert.equal(selectedMonth(context({ month: '2024-01' })), '2026-06', 'месяц без оценок канала — как без выбора');
  assert.deepEqual(digestMonthControl(context({ month: '2026-05' }), () => {}).months, ['2025-12', '2026-04', '2026-05', '2026-06']);
});

test('на странице дайджеста есть «Поделиться» (канал и месяц — в адресе), чисел среза нет', () => {
  const host = document.createElement('nav');
  const context = { manifest, source: 'export', rowsInSlice: 1, onNavigate() {} };
  renderSideNav(host, { ...context, page: 'digest' });
  assert.ok(host.querySelector('[data-action="copy-link"]'));
  assert.ok(!host.querySelector('.side-nav__data').textContent.includes('Оценок в срезе'), 'числа среза у дайджеста нет');
  assert.ok(host.querySelector('[data-action="methodology"]'), 'методика на месте');
  renderSideNav(host, { ...context, page: 'voc' });
  assert.ok(host.querySelector('.side-nav__data').textContent.includes('Оценок в срезе'), 'positive control: на главной число среза есть');
});

test('пустой блок дайджеста — «Нет данных за этот месяц», без совета снять фильтры', async () => {
  const { createBlock, EMPTY } = await import('../site/js/shell/block.js');
  const { renderDigestStability } = await import('../site/js/blocks/digest.js');
  const block = createBlock({ id: 'digest-stability', title: 'Категории негатива: стабильность' });
  renderDigestStability(block, { channelRows: [], state: { channel: 'АБМ' }, period: { from: '2026-05-01', to: '2026-05-31' }, reference: null });
  const text = block.element.textContent;
  assert.match(text.replace(/\s/g, " "), /Нет данных за этот месяц/);
  assert.doesNotMatch(text, /фильтр/);
  const plain = createBlock({ id: 'x', title: 'X' });
  plain.setState(EMPTY);
  assert.match(plain.element.textContent, /снимите часть фильтров/, 'positive control: у остальных блоков совет прежний');
});

test('сегмент без оценок — тихая строка состояния, а не высокая панель, и без ссылки на срез', async () => {
  const { createBlock } = await import('../site/js/shell/block.js');
  const { digestSegment } = await import('../site/js/blocks/digest.js');
  const block = createBlock({ title: 'Сегмент' });
  digestSegment(2)(block, { channelRows: [{ channel: 'НИБ', segment: 'ММБ', mark: 5, appeal_date: '2026-05-31' }], state: { channel: 'НИБ' }, period: { to: '2026-05-31' }, reference: null });
  assert.match(block.element.querySelector('.state--quiet').textContent.replace(/\s/g, ' '), /Нет данных за этот месяц/);
  assert.equal(block.element.querySelector('.digest-segment__link'), null);
});
