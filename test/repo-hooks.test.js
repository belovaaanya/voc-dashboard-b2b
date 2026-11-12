/**
 * Guard'ы репозитория: pre-commit подключён, guard выгрузок и хук агента ловят обходы.
 * Каждый отказ проверяется вместе с корректным случаем, который обязан пройти.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { accessSync, constants, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const GUARD = join(ROOT, '.githooks/agent-bash-guard.py');
const DATA_CHECK = join(ROOT, 'tools/check_repo_data.py');

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opts });

test('J-179 core.hooksPath SHOULD point to .githooks in a local checkout', (t) => {
  if (process.env.CI) {
    t.diagnostic('CI: хуки не подключаются, проверки идут job check');
    t.skip('CI');
    return;
  }
  const value = run('git', ['-C', ROOT, 'config', '--get', 'core.hooksPath']).stdout.trim();
  assert.equal(value, '.githooks',
    `pre-commit не подключён (core.hooksPath=${JSON.stringify(value)}): git config core.hooksPath .githooks`);
});

test('J-179 hooks SHOULD be executable', () => {
  for (const file of ['.githooks/pre-commit', '.githooks/agent-bash-guard.py', 'tools/check_repo_data.py', 'tools/check_docs_touch.py']) {
    accessSync(join(ROOT, file), constants.X_OK);
  }
});

test('J-179 .claude/settings.json SHOULD run the agent guard before every Bash call', () => {
  const settings = JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8'));
  const bash = settings.hooks.PreToolUse.find((entry) => entry.matcher === 'Bash');
  assert.ok(bash, 'нет PreToolUse с matcher Bash');
  assert.ok(bash.hooks.some((hook) => hook.command.includes('.githooks/agent-bash-guard.py')));
});

const guard = (command) => run('python3', [GUARD], {
  input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
}).status;

test('J-179 agent guard SHOULD deny commands that bypass hooks or the data guard', () => {
  for (const command of [
    'git commit --no-verify -m x',
    'git commit --no-verif',
    'git commit -nm x',
    'git push --no-verify',
    '/usr/bin/git commit -n -m x',
    'zsh -c "git commit -n -m x"',
    'ALLOW_XLSX_COMMIT=1 git commit -m x',
    'git add -f site/data/a.json',
    'git add --force data/local/a',
    'git add --forc data/local/a',
    'git stage -f data/local/a',
    'cd repo && git add -fA .',
    'git -c core.hooksPath=/dev/null commit -m x',
    'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git commit -m x',
    'export GIT_CONFIG_COUNT=1',
    'git config core.hooksPath other',
    'git config core.hooksPath "/x=.githooks"',
    'git config --global core.hooksPath .githooks',
    'git config --unset core.hooksPath',
    'git config alias.ci "commit -n"',
    'git -c alias.ci=commit commit -m x',
    'chmod -x .githooks/pre-commit',
    'rm .githooks/pre-commit',
    "echo $'it\\'s'; git commit --no-verify -m x",
    "cat <<EOF\n'\nEOF\ngit commit --no-verify -m x",
    'timeout 5 git commit -n -m x',
    'nice -n 5 git commit --no-verify -m x',
    '`git commit -n -m x`',
    'watch git add -f data/local/a',
    'git --config-env=core.hooksPath=HOOKS commit -m x',
    'git -c core.hooksPath=.githooks -c core.hooksPath=/dev/null commit -m x',
    'git config --unset-all core.hooksPath',
  ]) assert.equal(guard(command), 2, command);
});

test('J-179 agent guard SHOULD allow ordinary commands that only mention a bypass', () => {
  for (const command of [
    'git commit -m x',
    'git commit -am "fix -n flag"',
    'git commit -m "-n"',
    'git commit -m "docs: never use --no-verify"',
    'git commit -m "--no-verify"',
    'grep -rn ALLOW_XLSX_COMMIT docs',
    'echo "git commit -n" | wc -l',
    'git add -A',
    'git config user.email x@y',
    'git config --get core.hooksPath',
    'git config core.hooksPath .githooks',
    'git config --worktree core.hooksPath .githooks',
    'git -c core.hooksPath=.githooks commit -m x',
    'chmod +x .githooks/pre-commit',
    'git config core.hooksPath',
    'git config get core.hooksPath',
    'nice -n 5 git status',
    'timeout 5 git log -1',
    'node --test',
  ]) assert.equal(guard(command), 0, command);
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
  const check = (mode) => run('python3', [DATA_CHECK, mode], { cwd: dir, env: SANDBOX_ENV }).status;
  return { dir, put, check };
}

test('J-179 check_repo_data SHOULD pass the synthetic book and fail each leak path', () => {
  const planted = [
    'data/x.csv', 'data/local/a', 'site/data/a.json', 'data/copy.xlsx', 'report.CSV',
    'data/export.json', 'data/dump.zip', 'tools/a.xlsb', 'tools/a.ods', 'docs/a.tsv', 'docs/a.parquet', 'docs/a.zip',
    'docs/a.7z', 'docs/a.gz', 'docs/a.tar', 'docs/a.rar',
  ];
  const clean = sandboxRepo();
  try {
    clean.put('data/voc-dashboard.xlsx');
    clean.put('site/index.html');
    assert.equal(clean.check('--tree'), 0);
    assert.equal(clean.check('--staged'), 0);
  } finally { rmSync(clean.dir, { recursive: true, force: true }); }

  for (const path of planted) {
    const repo = sandboxRepo();
    try {
      repo.put('data/voc-dashboard.xlsx');
      repo.put(path);
      assert.equal(repo.check('--tree'), 1, `--tree ${path}`);
      assert.equal(repo.check('--staged'), 1, `--staged ${path}`);
    } finally { rmSync(repo.dir, { recursive: true, force: true }); }
  }
});

test('J-179 check_repo_data SHOULD fail an oversize blob anywhere and pass one under the cap', () => {
  for (const [path, size, expected] of [
    ['data/voc-dashboard.xlsx', 5_000_001, 1],
    ['docs/big.png', 5_000_001, 1],
    ['docs/big.png', 1_000_000, 0],
  ]) {
    const repo = sandboxRepo();
    try {
      repo.put(path, Buffer.alloc(size));
      assert.equal(repo.check('--staged'), expected, `${path} ${size}`);
    } finally { rmSync(repo.dir, { recursive: true, force: true }); }
  }
});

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
