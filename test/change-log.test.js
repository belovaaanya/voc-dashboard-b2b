/**
 * Структура журнала правок docs/change-log.md: зоны — из таблицы «Работа в чатах» AGENTS.md.
 * Каждая проверка отрицательная, поэтому матчер сначала обязан поймать заведомо ломаный образец.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function agentZones(agents) {
  const start = agents.indexOf('| Зона | Что входит | Документы |');
  assert.ok(start >= 0, 'в AGENTS.md нет таблицы зон');
  const table = agents.slice(start).split('\n\n')[0].split('\n').slice(2);
  return new Set(table.map((row) => row.split(' | ')[0].replace(/^\| /, '')));
}

function journalProblems(text, zones) {
  const problems = [];
  let previous = Infinity;
  for (const row of text.split('\n').filter((line) => line.startsWith('| `J-'))) {
    const cells = row.slice(1, -1).split('|').map((cell) => cell.trim());
    const id = cells[0];
    const number = Number(id.slice(3, -1));
    if (cells.length !== 7) problems.push(`${id}: ${cells.length} ячеек вместо 7`);
    if (!(number < previous)) problems.push(`${id}: номер не меньше записи выше`);
    previous = number;
    const rowZones = (cells[2] ?? '').split(', ');
    const unknown = rowZones.filter((zone) => !zones.has(zone));
    if (unknown.length) problems.push(`${id}: зоны нет в AGENTS.md — ${unknown.join(', ')}`);
    if (new Set(rowZones).size !== rowZones.length) problems.push(`${id}: зона повторяется`);
  }
  return problems;
}

const zones = agentZones(read('AGENTS.md'));

test('проверка журнала ловит ломаные строки', () => {
  const broken = [
    '| `J-3` | 01.01.2026 | Роли | VOC ролей | стало | было | — |',
    '| `J-4` | 01.01.2026 | Шапка | Шапка | стало | было | — |',
    '| `J-2` | 01.01.2026 | | Главная | «Для аналитика» |',
  ].join('\n');
  assert.deepEqual(journalProblems(broken, zones), [
    '`J-4`: номер не меньше записи выше',
    '`J-4`: зоны нет в AGENTS.md — Шапка',
    '`J-2`: 5 ячеек вместо 7',
    '`J-2`: зоны нет в AGENTS.md — ',
  ]);
  assert.deepEqual(journalProblems('| `J-1` | 01.01.2026 | Роли, Роли | VOC ролей | стало | было | — |', zones),
    ['`J-1`: зона повторяется']);
  const correct = '| `J-2` | 01.01.2026 | Роли, Общее | VOC ролей | стало | было | — |';
  assert.deepEqual(journalProblems(correct, zones), []);
});

test('у каждой записи журнала семь ячеек, известная зона и номер по убыванию', () => {
  const journal = read('docs/change-log.md');
  assert.ok(journal.split('\n').filter((line) => line.startsWith('| `J-')).length > 0, 'в журнале не найдено ни одной записи');
  assert.deepEqual(journalProblems(journal, zones), []);
});
