/**
 * Guard выгрузок (tools/check_repo_data.py) и проверка «правка core/blocks — с документацией»
 * (tools/check_docs_touch.py) в песочных репозиториях: каждый отказ — вместе с корректным случаем.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DATA_CHECK = join(ROOT, 'tools/check_repo_data.py');

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opts });
const exitCode = (cmd, args, opts) => new Promise((resolve, reject) => {
  const child = spawn(cmd, args, { stdio: 'ignore', ...opts });
  child.on('error', reject);
  child.on('close', resolve);
});

// Под pre-commit git передаёт GIT_INDEX_FILE и GIT_DIR: без чистки песочница писала бы в индекс репозитория.
const SANDBOX_ENV = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));

function sandboxRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'repo-data-'));
  const git = (...args) => run('git', ['-C', dir, ...args], { env: SANDBOX_ENV });
  git('init', '-q');
  const put = (path, body = 'x') => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), body);
    git('add', '-f', path);
  };
  const check = (mode) => exitCode('python3', [DATA_CHECK, mode], { cwd: dir, env: SANDBOX_ENV });
  return { dir, put, check };
}

test('J-179 check_repo_data SHOULD pass the synthetic book and fail each leak path', async () => {
  const planted = [
    'data/x.csv', 'data/local/a', 'site/data/a.json', 'data/copy.xlsx', 'report.CSV',
    'data/export.json', 'data/dump.zip', 'tools/a.xlsb', 'tools/a.ods', 'docs/a.tsv', 'docs/a.parquet', 'docs/a.zip',
    'docs/a.7z', 'docs/a.gz', 'docs/a.tar', 'docs/a.rar',
  ];
  const clean = sandboxRepo();
  try {
    clean.put('data/voc-dashboard.xlsx');
    clean.put('site/index.html');
    assert.equal(await clean.check('--tree'), 0);
    assert.equal(await clean.check('--staged'), 0);
  } finally { rmSync(clean.dir, { recursive: true, force: true }); }

  await Promise.all(planted.map(async (path) => {
    const repo = sandboxRepo();
    try {
      repo.put('data/voc-dashboard.xlsx');
      repo.put(path);
      const [tree, staged] = await Promise.all([repo.check('--tree'), repo.check('--staged')]);
      assert.equal(tree, 1, `--tree ${path}`);
      assert.equal(staged, 1, `--staged ${path}`);
    } finally { rmSync(repo.dir, { recursive: true, force: true }); }
  }));
});

test('J-179 check_repo_data SHOULD fail an oversize blob anywhere and pass one under the cap', () => Promise.all([
  ['data/voc-dashboard.xlsx', 5_000_001, 1],
  ['docs/big.png', 5_000_001, 1],
  ['docs/big.png', 1_000_000, 0],
].map(async ([path, size, expected]) => {
  const repo = sandboxRepo();
  try {
    repo.put(path, Buffer.alloc(size));
    assert.equal(await repo.check('--staged'), expected, `${path} ${size}`);
  } finally { rmSync(repo.dir, { recursive: true, force: true }); }
})));

test('J-179 check_repo_data SHOULD scan a history range and commits absent from other branches', () => {
  const repo = sandboxRepo();
  const git = (...args) => run('git', ['-C', repo.dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { env: SANDBOX_ENV });
  const rangeStatus = (...args) => run('python3', [DATA_CHECK, ...args], { cwd: repo.dir, env: SANDBOX_ENV }).status;
  try {
    repo.put('README.md');
    git('commit', '-q', '-m', 'base');
    const base = git('rev-parse', 'HEAD').stdout.trim();
    repo.put('data/leak.csv');
    git('commit', '-q', '-m', 'leak');
    git('rm', '-q', 'data/leak.csv');
    git('commit', '-q', '-m', 'remove');
    const head = git('rev-parse', 'HEAD').stdout.trim();
    assert.equal(rangeStatus('--tree'), 0, 'дерево чистое');
    assert.equal(rangeStatus('--range', `${base}..${head}`), 1, 'утечка осталась в истории диапазона');
    git('update-ref', 'refs/remotes/origin/main', head);
    git('update-ref', 'refs/remotes/origin/HEAD', head);
    assert.equal(rangeStatus('--new-commits', head), 1, 'origin/main и origin/HEAD сами не считаются «другой веткой»');
    git('update-ref', 'refs/remotes/origin/other', head);
    assert.equal(rangeStatus('--new-commits', head), 0, 'коммиты уже есть в другой ветке');
  } finally { rmSync(repo.dir, { recursive: true, force: true }); }
});

const DOCS_CHECK = join(ROOT, 'tools/check_docs_touch.py');

test('J-179 check_docs_touch SHOULD require docs and change-log for core and blocks, or [no-doc]', () => {
  const repo = sandboxRepo();
  const git = (...args) => run('git', ['-C', repo.dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { env: SANDBOX_ENV });
  const commit = (message, ...paths) => {
    for (const path of paths) repo.put(path, `${message}\n`);
    git('commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD').stdout.trim();
  };
  const check = (range) => run('python3', [DOCS_CHECK, '--range', range], { cwd: repo.dir, env: SANDBOX_ENV }).status;
  try {
    const base = commit('base', 'README.md');
    const core = commit('core', 'site/js/core/a.js');
    assert.equal(check(`${base}..${core}`), 1, 'core без документации');
    assert.equal(check(`${base}...${core}`), 1, 'три точки: тот же результат');
    const logOnly = commit('blocks', 'site/js/blocks/b.js', 'docs/change-log.md');
    assert.equal(check(`${core}..${logOnly}`), 1, 'только change-log');
    const full = commit('docs', 'site/js/core/a.js', 'docs/calc-core.md', 'docs/change-log.md');
    assert.equal(check(`${logOnly}..${full}`), 0, 'документ и change-log');
    const marked = commit('refactor\n\n[no-doc]', 'site/js/core/a.js');
    assert.equal(check(`${full}..${marked}`), 0, '[no-doc] в коммите');
    const other = commit('css', 'site/css/x.css');
    assert.equal(check(`${marked}..${other}`), 0, 'вне core и blocks');
    git('mv', 'site/js/core/a.js', 'site/js/state-a.js');
    git('commit', '-q', '-m', 'move out of core');
    const moved = git('rev-parse', 'HEAD').stdout.trim();
    assert.equal(check(`${other}..${moved}`), 1, 'вынос файла из core виден без документации');
  } finally { rmSync(repo.dir, { recursive: true, force: true }); }
});
