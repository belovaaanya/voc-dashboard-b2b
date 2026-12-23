import test from 'node:test';
import assert from 'node:assert/strict';

import { confluenceStatus, dataImportControl, importHeader, importOutcome, isLocalHost, missingNotice, requestFailure } from '../site/js/shell/data-import.js';
import { AppRefused, request } from '../site/js/io/desktop.js';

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

test('сбой запроса: ответ приложения с ошибкой и молчание приложения — разные тексты', async () => {
  const fetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response('{"error":"bad-request"}', { status: 400 });
    const refused = await request('api/data/import').catch((error) => error);
    assert.ok(refused instanceof AppRefused);
    assert.equal(refused.status, 400);
    assert.match(requestFailure(refused), /^Приложение не приняло запрос/);

    globalThis.fetch = async () => { throw new TypeError('Load failed'); };
    const lost = await request('api/data/import').catch((error) => error);
    assert.equal(lost instanceof AppRefused, false);
    assert.match(requestFailure(lost), /^Приложение не ответило\. .*список листов/);

    globalThis.fetch = async () => new Response('{"errors":[{"code":"build-crashed","hint":"x"}]}', { status: 422 });
    assert.deepEqual(await request('api/data/import'), { failed: true, errors: [{ code: 'build-crashed', hint: 'x' }] });
  } finally {
    globalThis.fetch = fetch;
  }
});

test('итог загрузки: прежние оценки, которых нет в новом файле, — список по листам и кнопка с общим числом', () => {
  assert.equal(missingNotice(), null);
  assert.equal(missingNotice([]), null, 'нечего убирать — страница открывается как раньше');
  const notice = missingNotice([
    { sheet: 'АБМ', files: ['a.csv'], from: '2026-11-01', to: '2026-11-30', count: 1 },
    { sheet: 'НИБ', files: ['b.csv'], from: '2026-11-01', to: '2026-11-30', count: 4812 },
  ]);
  assert.match(notice.text, /Удалили в источнике — уберите/);
  assert.deepEqual(notice.items.map((item) => item.hint.replace(/\s/g, ' ')),
    ['АБМ за 01.11–30.11.26 — 1 оценка', 'НИБ за 01.11–30.11.26 — 4 812 оценок']);
  assert.equal(notice.button.replace(/\s/g, ' '), 'Убрать 4 813 оценок');
  assert.equal(missingNotice([{ sheet: 'АБМ', files: ['a.csv'], from: '2026-11-01', to: '2026-11-30', count: 1 }]).button, 'Убрать 1 оценку');
});

test('список ненайденных триггеров не попадает в строку состояния Confluence', () => {
  const text = confluenceStatus({ state: 'ok', checked_at: '2026-12-01T10:00:00Z', warnings: [
    { code: 'import-unmapped', hint: 'Часть операций не нашлась' }, { code: 'import-unmapped-list', hint: 'Нет в справочнике АБМ: «Т»' }] });
  assert.match(text, /Часть операций не нашлась/);
  assert.doesNotMatch(text, /Нет в справочнике/);
});
