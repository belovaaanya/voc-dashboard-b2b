/**
 * `tools/new_block.mjs` в копии репозитория: заготовка блока сразу проходит контракт,
 * правила исходников и покрытие документацией — новый блок начинается с зелёных guard'ов.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from './helpers/source-scan.js';

const SKIPPED = new Set(['.git', '.claude', 'node_modules', 'dist', 'data', 'release-site']);
const GUARDS = [
  'blocks-contract', 'docs-coverage', 'rules', 'architecture', 'boundaries',
  'perf-cache', 'card-head', 'theme', 'url-state',
];

function repoCopy() {
  const copy = mkdtempSync(join(tmpdir(), 'new-block-'));
  cpSync(REPO, copy, { recursive: true, filter: (source) => !SKIPPED.has(source.slice(REPO.length).split('/')[0]) });
  return copy;
}

/* Без NODE_TEST_CONTEXT вложенный `node --test` печатает свой отчёт, а не отдаёт его внешнему прогону */
const { NODE_TEST_CONTEXT, ...ENV } = process.env;
const run = (cwd, args) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8', env: ENV });

test('new_block: заготовка demo проходит guard\'ы контракта, правил и документации', () => {
  const copy = repoCopy();
  try {
    const created = run(copy, ['tools/new_block.mjs', 'demo', '--title', 'Демо']);
    assert.equal(created.status, 0, created.stderr);
    assert.match(created.stdout, /\| `J-xx` \| \d\d\.\d\d\.\d{4} \| Демо \|/, 'шаблон строки журнала правок');
    assert.match(readFileSync(join(copy, 'site/js/main.js'), 'utf8'), /^ {2}\{ id: 'demo', title: 'Демо', host: 'full', modifier: 'card--demo', render: renderDemo, page: 'feedback' \},$/m);
    assert.match(readFileSync(join(copy, 'site/index.html'), 'utf8'), /<link rel="stylesheet" href="css\/blocks\/demo\.css">\n[\s\S]*<link rel="modulepreload" href="js\/blocks\/demo\.js">/);

    assert.match(readFileSync(join(copy, 'docs/ui-shell.md'), 'utf8'), /^\| `demo` \| `full` \| \[blocks-demo\]\(blocks-demo\.md\) \|$/m);

    const guards = run(copy, ['--test', ...GUARDS.map((name) => `test/${name}.test.js`), 'test/demo.test.js']);
    assert.equal(guards.status, 0, guards.stdout.split('\n').filter((line) => /^✖|Error|^\s+[+-] /.test(line)).join('\n'));
    assert.match(guards.stdout, /✔ demo: /, 'тест заготовки запускался');

    const again = run(copy, ['tools/new_block.mjs', 'demo']);
    assert.notEqual(again.status, 0, 'второй блок с тем же id не создаётся');
    assert.match(again.stderr, /уже есть/);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});

test('new_block positive control: заготовка без документа валит docs-coverage, неверный id и колонка отклоняются', () => {
  const copy = repoCopy();
  try {
    assert.equal(run(copy, ['tools/new_block.mjs', 'demo']).status, 0);
    rmSync(join(copy, 'docs/blocks-demo.md'));
    const guards = run(copy, ['--test', 'test/docs-coverage.test.js']);
    assert.notEqual(guards.status, 0);
    assert.match(guards.stdout, /'demo\.js'/);
    assert.notEqual(run(copy, ['tools/new_block.mjs', 'Bad_Id']).status, 0);
    assert.match(run(copy, ['tools/new_block.mjs', 'other', '--host', 'nowhere']).stderr, /нет колонки/);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});
