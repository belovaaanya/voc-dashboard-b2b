/** J-182: одно поле поиска на календарь событий, «Топ проблем» и таблицу детализации (components/search-field.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument, readableText } from './fake-dom.js';
import { searchField } from '../site/js/components/search-field.js';

installFakeDocument();
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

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

test('SF-3 поле поиска собирается в одном модуле: в блоках нет своих input type=search и aria-label поиска', () => {
  for (const path of ['site/js/blocks/insights.js', 'site/js/blocks/verbatim-cards.js', 'site/js/blocks/verbatim-table.js']) {
    const source = read(path);
    assert.match(source, /searchField\(/, path);
    assert.doesNotMatch(source, /type = 'search'|setAttribute\('aria-label', [^)]*Поиск/, path);
  }
  assert.match(read('site/js/components/search-field.js'), /type = 'search'/, 'positive control');
});
