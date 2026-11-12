import test from 'node:test';
import assert from 'node:assert/strict';

import { dataImportControl, importHeader, importOutcome, isLocalHost } from '../site/js/shell/data-import.js';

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

test('итог загрузки: отклонённые листы важнее предупреждений, без них страница открывается сразу', () => {
  const rejected = [{ code: 'schema', hint: 'Лист «НИБ»: нет колонок' }];
  const warnings = [{ code: 'import-unmapped', hint: 'Есть операции без пары' }];
  assert.equal(importOutcome({}, 'Готово.'), null);
  assert.equal(importOutcome({ rejected: [], warnings: [] }, 'Готово.'), null);
  assert.deepEqual(importOutcome({ warnings }, 'Готово.'), { text: 'Готово. Можно не исправлять:', items: warnings });
  const partial = importOutcome({ rejected, warnings }, 'Готово.');
  assert.match(partial.text, /кроме этих файлов/);
  assert.deepEqual(partial.items, rejected);
  assert.deepEqual(partial.more.items, warnings);
  assert.equal(importOutcome({ rejected }, 'Готово.').more, null);
});

test('итог загрузки: справочник без оценок сохранён, страницу открывать незачем', () => {
  const waiting = importOutcome({ waiting_for_ratings: true }, 'Готово.');
  assert.match(waiting.text, /^Сохранено\. Загрузите файлы с оценками/);
  assert.equal(waiting.waiting, true);
  assert.equal(waiting.more, null);
  const partly = importOutcome({ waiting_for_ratings: true, rejected: [{ hint: 'x' }] }, 'Готово.');
  assert.deepEqual(partly.more.items, [{ hint: 'x' }]);
});
