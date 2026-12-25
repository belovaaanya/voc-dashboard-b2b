/** Продакт с загруженной выгрузкой VOC 2.1 её не видит: ни расчёта, ни каналов только из неё (docs/blocks-digest.md#voc-10-и-voc-21). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startDashboard } from './helpers/dashboard-harness.js';

const only = (channel) => (rows) => rows.filter((row) => row.channel === channel).map((row) => ({ ...row, role: 'Бухгалтер' }));

test('вид продакта: ссылка с VOC 2.1 и каналом только из её выгрузки открывает VOC 1.0 канала из обычной', async () => {
  const { document, go, search, settle } = await startDashboard({ ratings: only('АБМ'), ratings21: only('НИБ'), search: '?page=roles&voc=2.1&channel=НИБ' });
  const params = () => new URLSearchParams(search());
  assert.deepEqual([params().get('channel'), params().get('voc')], ['АБМ', null]);
  for (const page of ['roles', 'role-accountant']) {
    go(`?page=${page}&voc=2.1`);
    await settle();
    assert.doesNotMatch(document.body.textContent, /VOC\s2\.1|Без\sвесов/, page);
    assert.ok(document.querySelectorAll('.metric__value').length, `${page}: positive control — VOC посчитан`);
  }
});
