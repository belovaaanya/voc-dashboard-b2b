import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { installFakeDocument } from './fake-dom.js';

installFakeDocument();
const moduleUrl = new URL('../site/js/components/trigger-choices.js', import.meta.url);
async function component() {
  assert.ok(existsSync(moduleUrl), 'reusable grouped trigger component must exist');
  return import(moduleUrl);
}
const reference = { operations: {
  A: { a: { product: 'Product A' }, b: { product: 'Product A' }, c: { product: 'Product B' }, hidden: { product: 'Unavailable product' }, blank: { product: '  ' } },
  B: { a: { product: 'Other channel product' } },
} };
const options = ['a', 'b', 'c', 'unknown', 'blank'];

test('J-21 product groups use channel-specific reference and only the available unique triggers', async () => {
  const { triggerGroups } = await component();
  const groups = triggerGroups([...options, 'a'], reference, 'A');
  assert.deepEqual(groups, [
    { key: 'Product A', values: ['a', 'b'] },
    { key: 'Product B', values: ['c'] },
    { key: 'Без продукта', values: ['unknown', 'blank'] },
  ]);
  assert.deepEqual(triggerGroups(['a'], reference, 'B'), [{ key: 'Other channel product', values: ['a'] }]);
  assert.deepEqual(triggerGroups(['a'], null, 'A'), [{ key: 'Без продукта', values: ['a'] }]);
  assert.deepEqual(triggerGroups([], reference, 'A'), []);
});

test('J-21 group checkboxes show mixed selection, select available members and keep other groups', async () => {
  const { triggerChoices } = await component();
  const initial = ['a', 'c'];
  const changes = [];
  const choices = triggerChoices({ options, selected: initial, reference, channel: 'A', label: (dimension, value) => `${dimension}:${value}`, onChange: (values) => changes.push(values) });
  const groups = choices.querySelectorAll('.trigger-choices__group');
  const product = groups[0].querySelector('.trigger-choices__product-checkbox');
  const individual = groups[0].querySelectorAll('.trigger-choices__value');
  assert.equal(product.type, 'checkbox');
  assert.equal(product.indeterminate, true);
  assert.equal(product.checked, false);
  assert.equal(product.parentElement.textContent, 'product:Product A', 'подпись продукта берётся тем же label, что у глобального фильтра');
  assert.equal(individual[0].parentElement.textContent, 'trigger:a');
  product.checked = true;
  product.dispatch('change');
  assert.deepEqual(changes[0], ['a', 'b', 'c']);
  assert.notEqual(changes[0], initial);
  assert.equal(product.indeterminate, false);
  assert.ok(individual.every((input) => input.checked));
  individual[0].checked = false;
  individual[0].dispatch('change');
  assert.deepEqual(changes[1], ['b', 'c']);
  assert.notEqual(changes[0], changes[1]);
  assert.equal(product.indeterminate, true);
  product.checked = false;
  product.dispatch('change');
  assert.deepEqual(changes[2], ['c']);
  assert.equal(product.indeterminate, false);
  assert.ok(individual.every((input) => !input.checked));
  assert.deepEqual(initial, ['a', 'c']);
});

test('J-21 accordion button toggles accessible disclosure separately from product selection', async () => {
  const { triggerChoices } = await component();
  const changes = [];
  const make = () => triggerChoices({ options: ['a'], selected: [], reference, channel: 'A', label: (_, value) => value, onChange: (values) => changes.push(values) });
  const choices = make();
  const expand = choices.querySelector('.trigger-choices__toggle');
  const values = choices.querySelector('.trigger-choices__values');
  assert.equal(expand.type, 'button');
  assert.equal(expand.getAttribute('aria-expanded'), 'false');
  assert.equal(values.hidden, true);
  assert.equal(expand.getAttribute('aria-controls'), values.attributes.id);
  expand.dispatch('click');
  assert.equal(expand.getAttribute('aria-expanded'), 'true');
  assert.equal(values.hidden, false);
  assert.deepEqual(changes, []);
  expand.dispatch('click');
  assert.equal(values.hidden, true);
  assert.notEqual(make().querySelector('.trigger-choices__values').attributes.id, values.attributes.id);
});

test('категории ДКО по группам: группа выбирает свои категории, частичный выбор, поиск по группе и по категории', async () => {
  const { groupedChoices } = await component();
  const { categoryGroups } = await import('../site/js/blocks/verbatim-table.js');
  const rows = [
    { category: 'Долго', categoryGroup: 'Сервис' }, { category: 'Грубо', categoryGroup: 'Сервис' },
    { category: 'Зависает', categoryGroup: 'Техника' }, { category: 'Прочее', categoryGroup: null },
  ];
  const groups = categoryGroups(['Долго', 'Грубо', 'Зависает', 'Прочее'], rows);
  assert.deepEqual(groups, [{ key: 'Сервис', values: ['Долго', 'Грубо'] }, { key: 'Техника', values: ['Зависает'] }, { key: 'Без группы', values: ['Прочее'] }]);
  const changes = [];
  const choices = groupedChoices({ groups, selected: ['Долго'], legend: 'Категории', search: { label: 'Поиск', placeholder: 'Поиск…' }, onChange: (values) => changes.push(values) });
  const group = choices.querySelectorAll('.trigger-choices__group');
  const service = group[0].querySelector('.trigger-choices__product-checkbox');
  assert.equal(service.indeterminate, true, 'выбрана часть категорий группы');
  service.checked = true;
  service.dispatch('change');
  assert.deepEqual(changes.at(-1), ['Долго', 'Грубо'], 'группа выбирает все свои категории');
  const input = choices.querySelector('input[type="search"]') ?? choices.querySelectorAll('input').find((node) => node.type === 'search');
  assert.ok(input, 'поле поиска есть');
  input.value = 'техн';
  input.dispatch('input');
  assert.deepEqual(group.map((node) => node.hidden), [true, false, true], 'по группе — группа целиком');
  input.value = 'груб';
  input.dispatch('input');
  assert.deepEqual(group.map((node) => node.hidden), [false, true, true], 'по категории — её группа');
  const options = group[0].querySelectorAll('.control-popover__option').filter((node) => !node.classList.contains('trigger-choices__product'));
  assert.deepEqual(options.map((node) => node.hidden), [true, false], 'видна совпавшая категория');
  assert.equal(group[0].querySelector('.trigger-choices__values').hidden, false, 'группа раскрыта');
  input.value = '';
  input.dispatch('input');
  assert.ok(group.every((node) => !node.hidden), 'пустой запрос — все группы');
  assert.deepEqual(changes.at(-1), ['Долго', 'Грубо'], 'поиск выбор не меняет');
});
