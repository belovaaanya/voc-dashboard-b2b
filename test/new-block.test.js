/* `tools/new_block.mjs` в копии репозитория: заготовка сразу проходит контракт, правила и покрытие документацией */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from './helpers/source-scan.js';

/* Данные заказчика в копию не попадают: guard'ам нужен код и документы */
const SKIPPED = ['.git', '.claude', 'node_modules', 'dist', 'data', 'release-site', 'site/data'];
const GUARDS = [
  'blocks-contract', 'docs-coverage', 'rules', 'architecture', 'boundaries',
  'perf-cache', 'card-head', 'theme', 'url-state', 'features',
];

function repoCopy() {
  const copy = mkdtempSync(join(tmpdir(), 'new-block-'));
  cpSync(REPO, copy, { recursive: true, filter: (source) => !SKIPPED.some((skipped) => `${source.slice(REPO.length)}/`.startsWith(`${skipped}/`)) });
  return copy;
}

/* Без NODE_TEST_CONTEXT вложенный `node --test` печатает свой отчёт, а не отдаёт его внешнему прогону */
const { NODE_TEST_CONTEXT, ...ENV } = process.env;
/* Отчёт spec задан явно: до Node 23 вложенный прогон без TTY печатает TAP, и строки «✔ …» в нём нет */
const run = (cwd, args) => spawnSync(process.execPath, args[0] === '--test' ? ['--test-reporter=spec', ...args] : args, { cwd, encoding: 'utf8', env: ENV });

test('new_block: заготовка demo проходит guard\'ы контракта, правил и документации', () => {
  const copy = repoCopy();
  try {
    assert.equal(existsSync(join(copy, 'site/data')) || existsSync(join(copy, 'data')), false, 'данные не копируются');
    const created = run(copy, ['tools/new_block.mjs', 'demo', '--title', 'Демо']);
    assert.equal(created.status, 0, created.stderr);
    assert.match(created.stdout, /\| `J-xx` \| \d\d\.\d\d\.\d{4} \| <зона из AGENTS\.md> \| Демо \|/, 'шаблон строки журнала правок');
    assert.match(readFileSync(join(copy, 'site/js/main.js'), 'utf8'), /^ {2}\{ id: 'demo', title: 'Демо', host: 'analyst-top', modifier: 'card--demo', render: renderDemo, page: ANALYST_PAGE \},$/m);
    assert.match(readFileSync(join(copy, 'site/index.html'), 'utf8'), /<link rel="stylesheet" href="css\/blocks\/demo\.css">\n[\s\S]*<link rel="modulepreload" href="js\/blocks\/demo\.js">/);

    assert.match(readFileSync(join(copy, 'site/js/core/features.js'), 'utf8'), /^ {2}'demo': DEV,$/m, 'новый блок — в разработке');
    assert.match(readFileSync(join(copy, 'docs/ui-shell.md'), 'utf8'), /^\| `demo` \| `analyst-top` \| \[blocks-demo\]\(blocks-demo\.md\) \|$/m);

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
    for (const host of ['nowhere', 'rail.*', 'page-voc']) assert.match(run(copy, ['tools/new_block.mjs', 'other', '--host', host]).stderr, /нет колонки/, host);
    for (const title of ['a */ b', 'Конец \\', 'A | B', "It's"]) assert.match(run(copy, ['tools/new_block.mjs', 'other', '--title', title]).stderr, /в названии нельзя/, title);
    assert.equal(existsSync(join(copy, 'site/js/blocks/other.js')), false, 'отклонённый вызов ничего не пишет');
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});

test('new_block: без якоря в ui-shell.md не пишет ни одного файла', () => {
  const copy = repoCopy();
  try {
    const shell = join(copy, 'docs/ui-shell.md');
    writeFileSync(shell, readFileSync(shell, 'utf8').replace('#### Блоки реестра', '#### Другое'));
    const before = readFileSync(join(copy, 'site/js/main.js'), 'utf8') + readFileSync(join(copy, 'site/index.html'), 'utf8');
    const result = run(copy, ['tools/new_block.mjs', 'demo']);
    assert.match(result.stderr, /нет таблицы «Блоки реестра»/);
    assert.deepEqual(['site/js/blocks/demo.js', 'site/css/blocks/demo.css', 'docs/blocks-demo.md', 'test/demo.test.js'].filter((file) => existsSync(join(copy, file))), []);
    assert.equal(readFileSync(join(copy, 'site/js/main.js'), 'utf8') + readFileSync(join(copy, 'site/index.html'), 'utf8'), before);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});
