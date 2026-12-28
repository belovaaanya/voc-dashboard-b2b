/** Карточка VOC берёт формулу из записи показателя: подмена записи меняет число на экране только у своей страницы. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDashboard } from './helpers/dashboard-harness.js';

const { CHANNEL_VOC, ROLE_VOC } = await import('../site/js/core/calc/indicators.js');
const ratings = (rows) => rows.map((row, index) => ({ ...row, role: index % 2 ? 'Бухгалтер' : null }));
const { document, go, settle } = await startDashboard({ hostname: 'localhost', ratings });
const cardText = async (query) => {
  go(query);
  await settle();
  return document.body.querySelectorAll('.card').map((node) => node.textContent).find((text) => /^VOC /.test(text));
};

test('число карточки — из ROLE_VOC на странице роли и из CHANNEL_VOC на остальных', async () => {
  const [role, channel] = [ROLE_VOC.formula, CHANNEL_VOC.formula];
  try {
    ROLE_VOC.formula = () => 1.23;
    CHANNEL_VOC.formula = () => 3.21;
    assert.match(await cardText('?page=role-accountant&channel=АБМ'), /1,23/);
    assert.match(await cardText('?page=voc&channel=АБМ'), /3,21/);
  } finally {
    ROLE_VOC.formula = role;
    CHANNEL_VOC.formula = channel;
  }
  assert.doesNotMatch(await cardText('?page=role-accountant&channel=НИБ'), /1,23|3,21/);
});
