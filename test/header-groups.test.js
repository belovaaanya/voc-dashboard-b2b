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
  assert.deepEqual(host.querySelectorAll('.filters__control').map((node) => node.dataset.dimension).filter(Boolean), ['segment', 'role', 'trigger', 'os'], 'продукта в шапке нет: дублирует триггеры');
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

test('J-21 переключатель «С кэшбеком» — отдельным элементом сразу после пилюли фильтров (редизайн): включён по умолчанию, держит фокус', () => {
  const changes = [];
  const { host, context } = render({ onCashbackChange: (checked) => changes.push(checked) });
  const cashback = () => host.querySelectorAll('.filters__switch-input').find((node) => node.dataset.action === 'cashback');
  const checkbox = cashback();
  assert.ok(checkbox, 'cashback native switch must be present');
  assert.equal(checkbox.type, 'checkbox');
  assert.equal(checkbox.getAttribute('role'), 'switch');
  assert.equal(checkbox.checked, true, 'по умолчанию включён');
  assert.equal(checkbox.parentElement.textContent, 'С кэшбеком');
  assert.ok(checkbox.parentElement.querySelector('.filters__switch-track'), 'дорожка переключателя рядом с подписью');
  const filters = host.querySelectorAll('.filters').find((node) => node.getAttribute('aria-label') === 'Фильтры среза');
  assert.ok(!filters.contains(checkbox), 'переключатель — не в пилюле фильтров');
  const row = [...filters.parentElement.children];
  assert.equal(row[row.indexOf(filters) + 1], checkbox.parentElement, 'переключатель — сразу после пилюли фильтров');
  assert.ok(!([...filters.children].at(-1).getAttribute('class') ?? '').includes('filters__divider'), 'точки-разделителя перед ним нет');
  assert.equal(host.querySelector('[data-action="settings"]'), null, 'кнопки настроек больше нет: в ней ничего не осталось');
  checkbox.focus();
  checkbox.checked = false;
  checkbox.dispatch('change');
  assert.deepEqual(changes, [false]);
  renderHeader(host, { ...context, state: { ...context.state, includeCashback: false } });
  assert.equal(document.activeElement, cashback(), 'фокус остаётся на переключателе после перерисовки');
  assert.equal(cashback().checked, false, 'состояние приходит из state (URL cashback=0)');
  assert.equal(host.querySelectorAll('.filters__switch-input').filter((node) => node.dataset.action === 'cashback').length, 1, 'переключатель не дублируется');
  const onRoles = (options) => render({ ...options, state: { channel: 'АБМ', filters: {}, includeCashback: false } }).host.querySelector('[data-action="cashback"]');
  assert.equal(onRoles({ slim: true })?.checked, false, '«VOC ролей»: переключатель есть и показывает состояние');
  assert.equal(onRoles({ periodOnly: true })?.checked, false, '«Роли 2»: тоже');
  assert.equal(render({ channelOnly: true }).host.querySelector('[data-action="cashback"]'), null, 'positive control: «Подбор инцидентов» без него');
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
  assert.deepEqual(shortcuts.map((node) => node.textContent),
    ['7 дней', '30 дней', 'Прошлая неделя', 'Май', 'Апрель', 'Март', 'Q2’26 · по 31.05', 'Q1’26', 'Q4’25']);
  assert.equal(shortcuts[4].getAttribute('aria-label'), 'Прошлый месяц: апрель 2026');
  assert.deepEqual(groups[0].querySelectorAll('.control-popover__preset-row').map((row) => row.getAttribute('aria-label')), ['Быстро', 'Месяцы', 'Кварталы']);
  assert.ok(shortcuts.filter((node) => node.disabled).every((node) => node.title.endsWith('нет данных в выгрузке')), 'недоступный период — с причиной');
});

test('«Ещё фильтры»: роли за кнопкой, раскрываются в той же строке, ОС на виду; выбранный редкий фильтр виден всегда', () => {
  const visible = (host) => host.querySelectorAll('.filters__item')
    .filter((item) => !item.hidden && item.querySelector('.filters__control')?.dataset.dimension)
    .map((item) => item.querySelector('.filters__control').dataset.dimension);
  const { host } = render();
  const more = host.querySelector('[data-action="more-filters"]');
  assert.ok(more, 'positive control: кнопка есть');
  assert.deepEqual(visible(host), ['segment', 'trigger', 'os'], 'на виду — сегмент, триггер и ОС');
  assert.equal(more.getAttribute('aria-expanded'), 'false');
  more.dispatch('click');
  assert.deepEqual(visible(host), ['segment', 'role', 'trigger', 'os'], 'кнопка раскрывает роли');
  assert.equal(more.getAttribute('aria-expanded'), 'true');
  assert.equal(more.getAttribute('aria-label'), 'Свернуть фильтры', 'раскрытая — кнопка-иконка с именем: подпись не помещалась рядом с «С кэшбеком»');
  assert.equal(more.textContent, '', 'без видимой подписи');
  more.dispatch('click');
  const { host: chosen } = render({ state: { channel: 'АБМ', filters: { role: ['R'] } } });
  assert.ok(visible(chosen).includes('role'), 'выбранная роль — чипом на виду');
  const { host: withOs } = render({ state: { channel: 'АБМ', filters: { os: ['iOS'] } } });
  assert.ok(!visible(withOs).includes('role'), 'невыбранная роль — за кнопкой');
});

test('Показан срез: над карточками метрик — чипы выбранных фильтров; продукт целиком назван продуктом, крестик снимает одно измерение', () => {
  const changes = [];
  const pageTitle = { text: 'Для продакта' };
  const { host } = render({
    pageTitle, homeView: true,
    state: { channel: 'АБМ', filters: { segment: ['S'], trigger: ['one', 'two'] } },
    onFilterChange: (key, values) => changes.push([key, values]),
  });
  const chips = host.querySelector('.shell-head__slice').querySelectorAll('.focus-chip');
  assert.deepEqual(chips.map((chip) => [chip.querySelector('.focus-chip__caption').textContent, chip.querySelector('.focus-chip__value').textContent]), [['Сегмент', 'S'], ['Продукт', 'Product A']]);
  assert.equal(chips[0].getAttribute('aria-label'), 'Снять фильтр «Сегмент»: S — segment:S');
  chips[0].dispatch('click');
  assert.deepEqual(changes, [['segment', []]]);

  const partial = render({ pageTitle, homeView: true, state: { channel: 'АБМ', filters: { trigger: ['one'] } } }).host;
  assert.equal(partial.querySelector('.shell-head__slice').querySelector('.focus-chip__value').textContent, 'trigger:one', 'часть триггеров продукта — триггерами');
  assert.equal(render({ pageTitle, homeView: true }).host.querySelector('.shell-head__slice'), null, 'без фильтров строки нет');
  assert.equal(render({ state: { channel: 'АБМ', filters: { segment: ['S'] } } }).host.querySelector('.shell-head__slice'), null, 'не на виде главной — строки нет');
});

test('Показан срез: снятая крестиком роль прячется за «Ещё фильтры» — фокус на кнопку, а не в никуда', () => {
  const host = new FakeElement('div');
  const { context } = render({
    pageTitle: { text: 'Для продакта' }, homeView: true,
    state: { channel: 'АБМ', filters: { role: ['R'] } },
    onFilterChange: (key, values) => renderHeader(host, { ...context, state: { ...context.state, filters: { [key]: values } } }),
  }, host);
  const chip = host.querySelector('.shell-head__slice').querySelector('.focus-chip');
  assert.equal(chip.querySelector('.focus-chip__caption').textContent, 'Роль');
  chip.dispatch('click');
  assert.equal(document.activeElement, host.querySelector('[data-action="more-filters"]'));
});

test('«С кэшбеком» на «Главной» скрыт, только если страница считает VOC 2.1: этот расчёт кэшбек не исключает', () => {
  const cashback = (weighted) => render({ slim: true, state: { channel: 'АБМ', filters: {}, vocVersion: '2.1', ...(weighted ? { weighted } : {}) } }).host.querySelector('[data-action="cashback"]');
  assert.equal(cashback(true), null);
  assert.ok(cashback(false), 'positive control: страница считает VOC 1.0');
});
