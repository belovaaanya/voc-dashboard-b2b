/** Выбор периода карточки ограничен датами той выгрузки, по которой считается страница (docs/data-model.md §3.9). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { startDashboard } from './helpers/dashboard-harness.js';

test('страница роли: границы дат карточек — из выгрузки VOC 2.1, страница по всем ролям — из обычной', async () => {
  const period21 = { from: '2026-05-05', to: '2026-05-10', current: '2026-05' };
  const { document, go, settle } = await startDashboard({ hostname: 'localhost', period21, search: '?page=role-accountant&voc=2.1' });
  const bounds = () => new Set(document.querySelectorAll('input').filter((input) => input.attributes?.max ?? input.max)
    .map((input) => `${input.attributes?.min ?? input.min}…${input.attributes?.max ?? input.max}`));
  assert.deepEqual([...bounds()], ['2026-05-05…2026-05-10']);
  go('?page=voc&voc=2.1');
  await settle();
  assert.equal(bounds().has('2026-05-05…2026-05-10'), false);
  assert.ok(bounds().size, 'positive control');
});
