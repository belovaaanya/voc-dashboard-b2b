/** J-182: одно поле поиска на календарь событий, «Топ проблем» и таблицу детализации (components/search-field.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, readableText } from './fake-dom.js';
import { searchField } from '../site/js/components/search-field.js';

installFakeDocument();

test('SF-1 имя одно — скрытым текстом label, без aria-label поверх; placeholder и значение на месте', () => {
  const { field, input } = searchField({ className: 'x-search', inputClass: 'x-input', label: 'Поиск по событиям', placeholder: 'Поиск…', value: 'ммб', onInput: () => {} });
  assert.equal(field.tag, 'label');
  assert.equal(input.parentElement, field, 'input внутри label — связь без id');
  assert.equal(readableText(field), 'Поиск по событиям');
  assert.equal(input.getAttribute('aria-label'), null);
  assert.equal(input.type, 'search');
  assert.equal(input.placeholder, 'Поиск…');
  assert.equal(input.value, 'ммб');
});

test('SF-2 ввод отдаёт значение поля', () => {
  const values = [];
  const { input } = searchField({ className: 'x', inputClass: 'y', label: 'L', placeholder: 'P', onInput: (value) => values.push(value) });
  input.value = 'платежи';
  input.dispatch('input');
  assert.deepEqual(values, ['платежи']);
});

test('SF-3 общие классы вида всегда на месте, класс блока — только если задан', () => {
  const own = searchField({ className: 'x-search', inputClass: 'x-input', label: 'L', placeholder: 'P', onInput: () => {} });
  assert.equal(own.field.getAttribute('class'), 'search-field x-search');
  assert.equal(own.input.getAttribute('class'), 'search-field__input x-input');
  const bare = searchField({ label: 'L', placeholder: 'P', onInput: () => {} });
  assert.equal(bare.field.getAttribute('class'), 'search-field');
  assert.equal(bare.input.getAttribute('class'), 'search-field__input');
});

test('SF-4 Escape при непустом запросе не уходит к развёрнутой карточке, при пустом — уходит', () => {
  const { input } = searchField({ label: 'L', placeholder: 'P', value: 'ммб', onInput: () => {} });
  let stopped = 0;
  const escape = () => input.dispatch('keydown', { key: 'Escape', stopPropagation: () => { stopped += 1; } });
  escape();
  assert.equal(stopped, 1);
  input.value = '';
  escape();
  assert.equal(stopped, 1);
});
