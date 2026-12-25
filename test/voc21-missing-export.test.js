/** Дашборд без выгрузки VOC 2.1: страницы ролей говорят, чего нет, и не показывают оценки VOC 1.0 (docs/data-model.md §3.9). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startDashboard } from './helpers/dashboard-harness.js';

test('без выгрузки VOC 2.1: «Главная» и страница роли пусты с причиной, страница по всем ролям работает', async () => {
  const { document, go, settle } = await startDashboard({ hostname: 'localhost', voc21: false, search: '?page=roles&voc=2.1' });
  const text = () => document.body.textContent.replace(/\s/g, ' ');
  assert.match(text(), /Нет данных для VOC 2\.1Не загружены оценки для VOC 2\.1/);
  go('?page=role-owner&voc=2.1');
  await settle();
  assert.match(text(), /Не загружены оценки для VOC 2\.1: страница появится/);
  assert.equal(document.querySelectorAll('.state--error').length, 0);
  go('?page=voc-compare');
  await settle();
  assert.match(text(), /VOC 1\.0 и 2\.1/);
  assert.match(text(), /Не загружены оценки для VOC 2\.1/, 'сверка: сторона VOC 2.1 пуста с причиной');
  go('?page=voc&voc=2.1');
  await settle();
  assert.match(text(), /На этой странице VOC 1\.0/);
  assert.doesNotMatch(text(), /страница появится/, 'positive control: на странице по всем ролям пометки нет');
  for (const page of ['roles', 'role-owner']) {
    go(`?page=${page}`);
    await settle();
    assert.doesNotMatch(text(), /VOC 2\.1Не загружены|страница появится/, `${page}: без выбора VOC 2.1 её выгрузка не нужна`);
  }
});
