/** Весь main.js на синтетической выгрузке: большая карточка VOC при одном выбранном сегменте — на странице роли и на главной. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { startDashboard } from './helpers/dashboard-harness.js';

const root = path.resolve(import.meta.dirname, '..');

/* site/data в git не лежит: выгрузка собирается тем же конвертером, что и deploy */
function convertSample() {
  const out = mkdtempSync(path.join(tmpdir(), 'voc-role-card-'));
  try {
    const result = spawnSync('python3', [path.join(root, 'tools/xlsx_to_json.py'), '--source', path.join(root, 'data/voc-dashboard.xlsx'), '--out', out], { encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`xlsx_to_json.py: ${result.error?.message ?? result.stderr}`);
    const read = (name) => JSON.parse(readFileSync(path.join(out, name), 'utf8'));
    const { files } = read('manifest.json');
    const fileFor = (role) => read(files.find((file) => file.role === role).name);
    return { rows: fileFor('ratings'), reference: fileFor('reference') };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const { rows, reference } = convertSample();
const { document, go, settle } = await startDashboard({ hostname: 'localhost', ratings: () => rows, reference: () => reference });
const MAY = 'channel=АБМ&from=2026-05-01&to=2026-05-31';

async function cardAt(query) {
  go(`?${query}&${MAY}`);
  await settle();
  const card = document.body.querySelector('.card--metric-big');
  return {
    title: card.querySelector('.card__title').childNodes[0].textContent,
    value: card.querySelector('.metric__value').textContent,
    count: card.querySelector('.metric__count').querySelector('.metric__meta').textContent.replace(/\D/g, ''),
  };
}

test('J-95 на странице роли: один выбранный сегмент сужает большую карточку, и заголовок его называет', async () => {
  const card = await cardAt('page=role-accountant&segment=ММБ');
  assert.deepEqual([card.title, card.value, card.count], ['VOC АБМ, ММБ', '4,90', '1566']);
});

test('J-95 на главной остаётся: с одним сегментом карточка считает весь канал', async () => {
  const card = await cardAt('page=voc&segment=ММБ');
  assert.deepEqual([card.title, card.count], ['VOC АБМ', '10459']);
});

/* Плитки на странице роли только спрятаны и могут остаться нажатыми с главной — серой карточку делает CSS */
test('J-95 серая карточка канала — только вне страницы роли', () => {
  const css = readFileSync(path.join(root, 'site/css/blocks/metrics.css'), 'utf8');
  const rules = [...css.matchAll(/^\.metrics-grid[^{]*\.card--metric-big[^{]*(?=\{)/gm)].map(([selector]) => selector);
  assert.equal(rules.length, 2, 'оба правила J-95 найдены');
  for (const selector of rules) assert.ok(selector.startsWith('.metrics-grid:not(.metrics-grid--role):has('), selector);
});
