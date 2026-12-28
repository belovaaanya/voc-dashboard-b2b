/** Граница формул — .github/CODEOWNERS и docs/architecture.md, «Формулы и согласование». */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (path) => readFileSync(ROOT + path, 'utf8');

const CORE = '/site/js/core/';
const BOUNDARY = '/.github/CODEOWNERS';
/* Даты, подписи и кэш общие для расчётов и интерфейса */
const SHARED = ['dates.js', 'labels.js', 'recent.js'];

function parseOwners(text) {
  return text.split('\n').map((line) => line.replace(/#.*/, '').trim()).filter(Boolean).map((line) => {
    const [path, ...owners] = line.split(/\s+/);
    return { path, owners: owners.filter((owner) => owner.startsWith('@')) };
  });
}

const formulasOf = (entries) => entries.filter(({ path }) => path.startsWith(CORE)).map(({ path }) => path.slice(CORE.length));

function documentedFormulas(text) {
  const section = text.split('### Формулы и согласование')[1]?.split(/\n##+ /)[0] ?? '';
  const rows = section.split('\n').filter((line) => line.startsWith('| Формулы'));
  return rows.flatMap((row) => [...row.matchAll(/`([\w-]+)`/g)].map(([, name]) => `${name}.js`));
}

const foreignImports = (source, formulas) => [...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)]
  .map(([, path]) => path.replace(/^(\.\/|\.\.\/core\/)/, ''))
  .filter((name) => !formulas.includes(name) && !SHARED.includes(name));

const entries = parseOwners(read('.github/CODEOWNERS'));
const formulas = formulasOf(entries);

test('каждый путь из CODEOWNERS существует: переименование не снимает согласование молча', () => {
  assert.ok(formulas.length > 0);
  assert.ok(entries.some(({ path }) => path === BOUNDARY));
  assert.deepEqual(entries.filter(({ path }) => !existsSync(ROOT + path.slice(1))), []);
});

test('у каждой строки минимум два владельца: свой PR автор одобрить не может', () => {
  assert.deepEqual(entries.filter(({ owners }) => new Set(owners).size < 2), []);
});

test('список в документе совпадает с CODEOWNERS', () => {
  assert.deepEqual(documentedFormulas(read('docs/architecture.md')).sort(), [...formulas].sort());
});

test('формула не зависит от несогласуемого расчёта', () => {
  for (const broken of ["import { a } from './antidrivers.js';", "import './antidrivers.js';", "import('./antidrivers.js')",
    "import { a } from'../core/antidrivers.js';"]) {
    assert.deepEqual(foreignImports(broken, formulas), ['antidrivers.js'], broken);
  }
  assert.deepEqual(foreignImports("import { a } from './metrics.js';\nimport { b } from './dates.js';", formulas), []);
  for (const name of formulas) assert.deepEqual(foreignImports(read(`site/js/core/${name}`), formulas), [], name);
});
