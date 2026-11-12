/** Приложение без листов: сервер отвечает пустым манифестом, сайт показывает пустой дашборд, фикстуру не запрашивает. */

import test from 'node:test';
import assert from 'node:assert/strict';

test('пустой манифест приложения: нет ни строк, ни запросов к фикстуре', async () => {
  const requested = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    requested.push(String(url));
    return { ok: true, status: 200, json: async () => ({ empty: true, files: [] }) };
  };
  try {
    const { SOURCE_EMPTY, startLoading } = await import('../site/js/io/loader.js');
    const { source, rows, reference } = await startLoading();
    assert.equal(source.source, SOURCE_EMPTY);
    assert.deepEqual(rows, []);
    assert.equal(reference, null);
    assert.deepEqual(requested, ['data/manifest.json']);
  } finally {
    globalThis.fetch = original;
  }
});
