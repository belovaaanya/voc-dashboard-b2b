/** Развёртка файла срабатываний (docs/data-model.md §3.8); разбор листа — tools/test_import.py. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandFirings } from '../site/js/core/firings.js';

test('файл срабатываний разворачивается в строки по дням, дни без срабатываний пропущены', () => {
  const rows = expandFirings({ dates: ['2026-05-10', '2026-05-12'], items: [
    { channel: 'АБМ', role: 'Бухгалтер', trigger: 'Платёж', scenario: 'Платежи', counts: [100, 7] },
    { channel: 'НИБ', role: 'Бухгалтер', trigger: 'Выписка', counts: [0, 5] },
  ] });
  assert.deepEqual(rows, [
    { channel: 'АБМ', role: 'Бухгалтер', trigger: 'Платёж', scenario: 'Платежи', date: '2026-05-10', os: null, count: 100 },
    { channel: 'АБМ', role: 'Бухгалтер', trigger: 'Платёж', scenario: 'Платежи', date: '2026-05-12', os: null, count: 7 },
    { channel: 'НИБ', role: 'Бухгалтер', trigger: 'Выписка', date: '2026-05-12', os: null, count: 5 },
  ]);
});
