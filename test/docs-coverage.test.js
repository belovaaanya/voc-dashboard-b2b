/**
 * Документация покрывает код: модуль, поле контекста или блок без описания валит тест.
 * Обратная сторона AC-5 (blocks-contract): там документ → код, здесь код → документ.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readRepo, repoFiles, splitSource } from './helpers/source-scan.js';

const FILES = repoFiles();
const docsMatching = (pattern) => FILES.filter((path) => pattern.test(path)).map((path) => readRepo(path)).join('\n');
const modulesIn = (dir) => FILES.filter((path) => path.startsWith(`site/js/${dir}/`) && path.endsWith('.js')).map((path) => path.split('/').pop());

const BLOCK_DOCS = docsMatching(/^docs\/blocks-[\w-]+\.md$/);
const LAYER_DOCS = ['docs/architecture.md', 'docs/ui-shell.md'].map((path) => readRepo(path)).join('\n');
const SHELL_DOC = readRepo('docs/ui-shell.md');
const MAIN = readRepo('site/js/main.js');

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Модуль назван файлом (`dynamics.js`) или в обратных кавычках (`dynamics`). */
const named = (doc, file) => new RegExp(`(?<![\\w-])${escape(file)}(?![\\w-])|\`${escape(file.replace(/\.js$/, ''))}\``).test(doc);
const missing = (doc, files) => files.filter((file) => !named(doc, file));

/** Поля объекта контекста: литерал `const context`, объекты с `...context` и присваивания `xContext.key =`. */
function contextKeys(source) {
  const code = splitSource(source).bare;
  const keys = new Set();
  for (const match of code.matchAll(/const context = \{|\{\s*\.\.\.(?:context\b(?!\s*\.)|\w+Context\b(?!\s*\.)|localContext\()/g)) {
    let depth = 0;
    let segment = '';
    for (let index = match.index + match[0].indexOf('{'); index < code.length; index += 1) {
      const char = code[index];
      if ('{(['.includes(char)) depth += 1;
      if ('})]'.includes(char)) depth -= 1;
      if (depth === 0) { keys.add(segment.match(/^\s*([\w$]+)\s*$|^\s*([\w$]+)\s*:/)?.slice(1).find(Boolean)); break; }
      if (depth === 1 && (char === ',' || char === '{')) {
        if (char === ',') keys.add(segment.match(/^\s*([\w$]+)\s*$|^\s*([\w$]+)\s*:/)?.slice(1).find(Boolean));
        segment = '';
      } else if (depth >= 1) segment += depth === 1 ? char : ' ';
    }
  }
  for (const [, key] of code.matchAll(/\b\w*[cC]ontext\.([\w$]+)\s*=(?!=)/g)) keys.add(key);
  keys.delete(undefined);
  return [...keys].sort();
}

const undocumentedKeys = (doc, keys) => keys.filter((key) => !new RegExp(`\\|\\s*\`${escape(key)}\``).test(doc));

test('DOC-1 каждый модуль blocks/ назван в своём docs/blocks-*.md', () => {
  assert.deepEqual(missing(BLOCK_DOCS, modulesIn('blocks')), []);
});

test('DOC-2 каждый модуль components/ и state/ назван в architecture.md или ui-shell.md', () => {
  assert.deepEqual(missing(LAYER_DOCS, [...modulesIn('components'), ...modulesIn('state')]), []);
});

test('DOC-3 каждое поле контекста блока — в таблице контракта ui-shell.md (обратная сторона AC-5)', () => {
  const keys = contextKeys(MAIN);
  for (const key of ['rows', 'slice', 'channelRows', 'periodControl', 'previewPeriod']) assert.ok(keys.includes(key), `positive control: разбор нашёл ${key}`);
  assert.deepEqual(undocumentedKeys(SHELL_DOC, keys), []);
});

test('DOC positive control: модуль и поле без описания ловятся, названные — нет', () => {
  assert.deepEqual(missing('Отрисовка — `site/js/blocks/tally.js`; `segmented` и `scale-tabs`.', ['tally.js', 'segmented.js', 'scale-tabs.js', 'demo.js']), ['demo.js']);
  assert.deepEqual(missing('`core/distribution.js`', ['tion.js']), ['tion.js'], 'часть имени — не имя');
  const source = "const context = {\n  rows: eligible,\n  slice,\n  extra: f(a, { b: 1 }),\n};\nconst x = { ...context, periodControl };\nconst head = { ...analysisContext.period, picker: 1 };\nanalysisContext.hidden = 1;";
  assert.deepEqual(contextKeys(source), ['extra', 'hidden', 'periodControl', 'rows', 'slice']);
  assert.deepEqual(undocumentedKeys('| `rows` | все |\n| `slice` | срез |\nтекст `extra` вне таблицы', ['rows', 'slice', 'extra']), ['extra']);
});
