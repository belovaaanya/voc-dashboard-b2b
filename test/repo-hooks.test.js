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
    'git commit -nm x',
    'git push --no-verify',
    'ALLOW_XLSX_COMMIT=1 git commit -m x',
    'git add -f site/data/a.json',
    'git add --force data/local/a',
    'cd repo && git add -fA .',
    'git -c core.hooksPath=/dev/null commit -m x',
    'git config core.hooksPath other',
    'git config --unset core.hooksPath',
    'zsh -c "git commit -n -m x"',
  ]) assert.equal(guard(command), 2, command);
});

test('J-179 agent guard SHOULD allow ordinary git commands', () => {
  for (const command of [
    'git commit -m x',
    'git commit -am "fix -n flag"',
    'git commit -m "-n"',
    'git add -A',
    'git config --get core.hooksPath',
    'git config core.hooksPath .githooks',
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
  const planted = ['data/x.csv', 'data/local/a', 'site/data/a.json', 'data/copy.xlsx', 'report.CSV'];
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

test('J-179 check_repo_data SHOULD fail an oversize synthetic book', () => {
  const repo = sandboxRepo();
  try {
    repo.put('data/voc-dashboard.xlsx', Buffer.alloc(5_000_001));
    assert.equal(repo.check('--staged'), 1);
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
  const check = (range, body) => {
    const args = [DOCS_CHECK, '--range', range];
    if (body !== undefined) {
      writeFileSync(join(repo.dir, '.body'), body);
      args.push('--pr-body-file', join(repo.dir, '.body'));
    }
    return run('python3', args, { cwd: repo.dir, env: SANDBOX_ENV }).status;
  };
  try {
    const base = commit('base', 'README.md');
    const core = commit('core', 'site/js/core/a.js');
    assert.equal(check(`${base}..${core}`), 1, 'core без документации');
    assert.equal(check(`${base}...${core}`, 'описание [no-doc]'), 0, '[no-doc] в описании PR');
    const logOnly = commit('blocks', 'site/js/blocks/b.js', 'docs/change-log.md');
    assert.equal(check(`${core}..${logOnly}`), 1, 'только change-log');
    const full = commit('docs', 'site/js/core/a.js', 'docs/calc-core.md', 'docs/change-log.md');
    assert.equal(check(`${logOnly}..${full}`), 0, 'документ и change-log');
    const marked = commit('refactor\n\n[no-doc]', 'site/js/core/a.js');
    assert.equal(check(`${full}..${marked}`), 0, '[no-doc] в коммите');
    const other = commit('css', 'site/css/x.css');
    assert.equal(check(`${marked}..${other}`), 0, 'вне core и blocks');
  } finally { rmSync(repo.dir, { recursive: true, force: true }); }
});
