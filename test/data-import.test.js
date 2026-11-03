import test from 'node:test';
import assert from 'node:assert/strict';

import { dataImportControl, importHeader, isLocalHost } from '../site/js/data-import.js';

test('загрузка CSV: кнопка только у локального сервера, на Pages шапка прежняя', () => {
  assert.equal(isLocalHost('127.0.0.1'), true);
  assert.equal(isLocalHost('localhost'), true);
  assert.equal(isLocalHost('belovaaanya.github.io'), false);
  /* Вне браузера location нет — как и на чужом хосте, контрола нет и запроса api/data тоже */
  assert.equal(dataImportControl(), null);
});

test('загрузка CSV: имена и размеры файлов — в заголовке ASCII, кириллица переживает кодирование', () => {
  const files = [{ name: 'Справочник АБМ.csv', size: 12 }, { name: 'plan.csv', size: 3 }];
  const header = importHeader(files);
  assert.match(header, /^[\x20-\x7e]+$/);
  assert.deepEqual(JSON.parse(decodeURIComponent(header)), files);
});
