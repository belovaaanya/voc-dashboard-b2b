/**
 * Guard'ы репозитория: pre-commit подключён, хук агента ловит обходы.
 * Каждый отказ проверяется вместе с корректным случаем, который обязан пройти.
 * Guard выгрузок и проверка документации — test/repo-data-guards.test.js.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const GUARD = join(ROOT, '.githooks/agent-bash-guard.py');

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

test('pre-commit SHOULD accept only authors listed in .githooks/authors', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'voc-hook-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  cpSync(join(ROOT, '.githooks/pre-commit'), join(repo, '.githooks/pre-commit'));
  writeFileSync(join(repo, '.githooks/authors'), '# комментарий\n\nfirst@example.com\n1+second@example.com\n');
  mkdirSync(join(repo, 'tools'));
  for (const file of ['check_repo_data.py', 'checks.py']) writeFileSync(join(repo, 'tools', file), '');
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  assert.equal(run('git', ['init', '-q', repo], { env: clean }).status, 0);
  const git = (...args) => assert.equal(run('git', ['-C', repo, '-c', 'user.name=x', '-c', 'user.email=x@example.com', '-c', 'commit.gpgsign=false', ...args], { env: clean }).status, 0);
  git('add', '-A');
  git('commit', '-qm', 'x');
  writeFileSync(join(repo, '.githooks/authors'), 'uncommitted@example.com\n');
  const hook = (email) => run('sh', ['.githooks/pre-commit'], {
    cwd: repo, env: { ...clean, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: email },
  });

  for (const email of ['first@example.com', '1+second@example.com']) {
    const result = hook(email);
    assert.equal(result.status, 0, `${email}: ${result.stderr}`);
  }
  for (const email of ['stranger@example.com', 'second@example.com', 'first@exampleXcom', 'uncommitted@example.com', '# комментарий', '']) {
    const result = hook(email);
    assert.equal(result.status, 1, `пропущен автор ${JSON.stringify(email)}`);
    assert.match(result.stderr, /нет в \.githooks\/authors/);
  }
});

const guard = (command) => new Promise((resolve, reject) => {
  const child = spawn('python3', [GUARD], { stdio: ['pipe', 'ignore', 'ignore'] });
  child.on('error', reject);
  child.on('close', resolve);
  child.stdin.end(JSON.stringify({ tool_name: 'Bash', tool_input: { command } }));
});

const expectGuard = (commands, expected) => Promise.all(
  commands.map(async (command) => assert.equal(await guard(command), expected, command)),
);

test('J-179 agent guard SHOULD deny commands that bypass hooks or the data guard', () => expectGuard([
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
  ], 2));

test('J-179 agent guard SHOULD allow ordinary commands that only mention a bypass', () => expectGuard([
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
  ], 0));
