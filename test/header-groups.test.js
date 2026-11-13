import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeElement, installFakeDocument } from './fake-dom.js';
import { DIMENSIONS, channelDimensions } from '../site/js/core/dimensions.js';
import { renderHeader } from '../site/js/shell/header.js';

installFakeDocument();
const period = { from: '2026-05-01', to: '2026-05-31' };
const reference = { operations: { 'АБМ': { one: { product: 'Product A', kp: 'Direction' }, two: { product: 'Product A', kp: 'Direction' } } } };
const rows = [{ channel: 'АБМ', segment: 'S', role: 'R', operations: ['one', 'two'], domain: 'Domain', device_os: 'ios' }];
const label = (dimension, value) => `${dimension}:${value}`;
function render(overrides = {}, host = new FakeElement('div')) {
  const context = {
    channels: ['АБМ'], dimensions: channelDimensions(rows, 'АБМ', reference), state: { channel: 'АБМ', filters: {} },
    period, label, reference, manifest: { period, generated_at: '2026-06-01T00:00:00Z' },
    source: 'data', rowsInSlice: 1, onChannelChange() {}, onPeriodChange() {}, onFilterChange() {}, ...overrides,
  };
  renderHeader(host, context);
  return { host, context };
}

test('J-26 header hides direction and domain while preserving both data dimensions', () => {
  const { host } = render();
  assert.deepEqual(host.querySelectorAll('.filters__control').map((node) => node.dataset.dimension).filter(Boolean), ['segment', 'role', 'product', 'trigger', 'os']);
  assert.ok(channelDimensions(rows, 'АБМ', reference).some(({ key }) => key === 'domain'));
  assert.ok(DIMENSIONS.some(({ key }) => key === 'domain'));
  assert.equal(host.querySelector('#filter-cp-popover'), null);
  assert.deepEqual(channelDimensions(rows, 'АБМ', reference).find(({ key }) => key === 'cp').options, ['Direction']);
  assert.equal(DIMENSIONS.find(({ key }) => key === 'cp').title, 'Дирекции');
  assert.equal(host.querySelector('#filter-os-popover').querySelector('.control-popover__title').textContent, 'Опер. система');
  assert.ok(host.querySelector('#filter-os-0'), 'чекбоксы фильтра — `filter-<ключ>-<i>`, как до J-182');
  assert.ok(!host.textContent.includes('Все дирекции'));
  assert.ok(host.textContent.includes('Все опер. системы'));
});

test('J-21 переключатель «С кэшбеком» — в настройках шапки, а не в строке фильтров: включён по умолчанию, сообщает состояние и держит фокус', () => {
  const changes = [];
  const { host, context } = render({ onCashbackChange: (checked) => changes.push(checked) });
  const checkbox = host.querySelectorAll('.filters__switch-input').find((node) => node.dataset.action === 'cashback');
  assert.ok(checkbox, 'cashback native switch must be present');
  assert.equal(checkbox.type, 'checkbox');
  assert.equal(checkbox.getAttribute('role'), 'switch');
  assert.equal(checkbox.checked, true);
  assert.equal(checkbox.parentElement.textContent, 'С кэшбеком');
  const filters = host.querySelectorAll('.filters').find((node) => node.getAttribute('aria-label') === 'Фильтры среза');
  assert.ok(!filters.contains(checkbox), 'переключатель — не в строке фильтров среза');
  assert.ok(host.querySelector('#settings-popover').contains(checkbox), 'переключатель — в popover настроек');
  assert.ok(checkbox.parentElement.querySelector('.filters__switch-track'), 'дорожка переключателя рядом с подписью');
  const panel = host.querySelector('#settings-popover');
  host.querySelector('[data-action="settings"]').click();
  checkbox.focus();
  checkbox.checked = false;
  checkbox.dispatch('change');
  assert.deepEqual(changes, [false]);
  const latest = [];
  renderHeader(host, { ...context, state: { ...context.state, includeCashback: false }, onCashbackChange: (checked) => latest.push(checked) });
  assert.equal(host.querySelector('#settings-popover'), panel, 'перерисовка не пересоздаёт popover: иначе он проявляется заново');
  assert.equal(panel.hidden, false, 'настройки остаются открытыми');
  assert.equal(document.activeElement, checkbox, 'фокус остаётся на переключателе');
  assert.equal(checkbox.checked, false);
  assert.ok(host.contains(checkbox));
  checkbox.checked = true;
  checkbox.dispatch('change');
  assert.deepEqual([changes, latest], [[false], [true]], 'переключатель зовёт обработчик последней перерисовки, а не устаревший');
  renderHeader(host, { ...context, state: { ...context.state, includeCashback: true } });
  assert.equal(checkbox.checked, true, 'состояние приходит из state, а не только из клика');
  assert.equal(host.querySelectorAll('.shell-head').length, 1);
  assert.equal(host.querySelectorAll('.filters__switch-input').filter((node) => node.dataset.action === 'cashback').length, 1, 'переключатель не дублируется');
});

test('J-21 trigger product selection stays a draft until Apply; Escape and Reset preserve existing popover behavior', () => {
  const changes = [];
  const { host } = render({ onFilterChange: (...args) => changes.push(args) });
  const panel = host.querySelector('#filter-trigger-popover');
  const product = panel.querySelector('.trigger-choices__product-checkbox');
  assert.ok(product, 'trigger filter should use grouped choices');
  const trigger = host.querySelectorAll('.filters__control').find((node) => node.dataset.dimension === 'trigger');
  trigger.dispatch('click');
  product.checked = true;
  product.dispatch('change');
  assert.deepEqual(changes, []);
  panel.parentElement.dispatch('keydown', { key: 'Escape', stopPropagation() {} });
  assert.equal(panel.hidden, true);
  assert.equal(document.activeElement, trigger);
  assert.deepEqual(changes, []);
  trigger.dispatch('click');
  panel.querySelector('.control-popover__apply').dispatch('click');
  assert.deepEqual(changes, [['trigger', ['one', 'two']]]);
  trigger.dispatch('click');
  panel.querySelector('.control-popover__reset').dispatch('click');
  assert.deepEqual(changes, [['trigger', ['one', 'two']], ['trigger', []]]);
  assert.equal(panel.hidden, true);
});

for (const action of ['apply', 'reset']) {
  test(`J-21 header ${action} returns keyboard focus to its filter after synchronous rerender`, () => {
    const host = new FakeElement('div');
    const { context } = render({
      state: { channel: 'АБМ', filters: { trigger: ['one'] } },
      onFilterChange(key, values) {
        context.state = { ...context.state, filters: { ...context.state.filters, [key]: values } };
        renderHeader(host, context);
      },
    }, host);
    const trigger = host.querySelectorAll('.filters__control').find((node) => node.dataset.dimension === 'trigger');
    trigger.dispatch('click');
    const panel = host.querySelector('#filter-trigger-popover');
    if (action === 'apply') {
      const product = panel.querySelector('.trigger-choices__product-checkbox');
      product.checked = true;
      product.dispatch('change');
    }
    const button = panel.querySelector(`.control-popover__${action}`);
    button.focus();
    button.dispatch('click');
    assert.ok(host.contains(document.activeElement), 'focus must remain in the new header');
    assert.equal(document.activeElement.dataset.dimension, 'trigger');
    assert.notEqual(document.activeElement, trigger, 'rerender must replace the old filter button');
    assert.equal(host.querySelector('#filter-trigger-popover').hidden, true);
    assert.deepEqual(context.state.filters.trigger, action === 'apply' ? ['one', 'two'] : []);
  });
}

test('J-61 the period SHOULD be its own header group, apart from the slice filters, with dated shortcuts', () => {
  const { host } = render();
  const groups = host.querySelectorAll('.filters');
  assert.equal(groups.length, 2);
  assert.equal(groups[0].getAttribute('aria-label'), 'Период');
  assert.ok(groups[0].querySelector('.filters__control--period'));
  assert.equal(groups[0].querySelectorAll('.filters__divider').length, 0);
  assert.equal(groups[1].getAttribute('aria-label'), 'Фильтры среза');
  assert.equal(groups[1].querySelector('.filters__control--period'), null);
  assert.equal(groups[1].children[0].attributes.class, 'filters__item', 'фильтры начинаются с контрола, без точки-разделителя');
  const shortcuts = groups[0].querySelectorAll('.control-popover__preset');
  assert.deepEqual(shortcuts.map((node) => node.textContent), ['Q2’26', 'Q1’26', 'Май', 'Апрель']);
  assert.equal(shortcuts[3].getAttribute('aria-label'), 'Прошлый месяц: апрель 2026');
});

test('«Ещё фильтры»: роли и ОС за одной кнопкой, раскрываются в той же строке; выбранный редкий фильтр виден всегда', () => {
  const visible = (host) => host.querySelectorAll('.filters__item')
    .filter((item) => !item.hidden && item.querySelector('.filters__control')?.dataset.dimension)
    .map((item) => item.querySelector('.filters__control').dataset.dimension);
  const { host } = render();
  const more = host.querySelector('[data-action="more-filters"]');
  assert.ok(more, 'positive control: кнопка есть');
  assert.deepEqual(visible(host), ['segment', 'product', 'trigger'], 'на виду — сегмент, продукт, триггер');
  assert.equal(more.getAttribute('aria-expanded'), 'false');
  more.dispatch('click');
  assert.deepEqual(visible(host), ['segment', 'role', 'product', 'trigger', 'os'], 'кнопка раскрывает роли и ОС');
  assert.equal(more.getAttribute('aria-expanded'), 'true');
  more.dispatch('click');
  const { host: chosen } = render({ state: { channel: 'АБМ', filters: { role: ['R'] } } });
  assert.ok(visible(chosen).includes('role'), 'выбранная роль — чипом на виду');
  assert.ok(!visible(chosen).includes('os'), 'невыбранная ОС — за кнопкой');
});
