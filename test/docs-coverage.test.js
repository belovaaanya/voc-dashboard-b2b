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

/** Объект вокруг позиции: от охватывающей `{` до её пары; `text` — код без строк. */
function enclosingObject(text, at) {
  let depth = 0;
  let open = at;
  for (; open >= 0; open -= 1) {
    if (text[open] === '}') depth += 1;
    if (text[open] === '{' && depth-- === 0) break;
  }
  let close = open;
  for (depth = 0; close < text.length; close += 1) {
    if (text[close] === '{') depth += 1;
    if (text[close] === '}' && --depth === 0) break;
  }
  return [open, close + 1];
}

/**
 * Записи `BLOCKS` как `id → host`, разобранные по объекту на каждое поле `id:` (запись в несколько строк — тоже);
 * нумерованные слоты (`role-${…}`, `voc-segment-2`) — одна запись `-N`. `host` не литералом — ошибка.
 */
function registryBlocks(source) {
  const from = source.indexOf('const BLOCKS = [');
  const { code, bare } = splitSource(source.slice(from, source.indexOf('\n];', from)));
  const blocks = {};
  const errors = [];
  for (const { index } of bare.matchAll(/(?<![\w$.])id\s*:/g)) {
    const [open, close] = enclosingObject(bare, index);
    const entry = code.slice(open, close);
    const id = entry.match(/(?<![\w$.])id\s*:\s*(['"`])([\w-]+?)(-\d+|-\$\{[^}]*\})?\1/);
    const host = entry.match(/(?<![\w$.])host\s*:\s*(['"])([\w-]+)\1/);
    if (!id || !host) { errors.push(`${entry.replace(/\s+/g, ' ').slice(0, 60)}: id и host — литералами`); continue; }
    blocks[id[3] ? `${id[2]}-N` : id[2]] = host[2];
  }
  return { blocks, errors };
}

/** Строки таблицы «Блоки реестра» в ui-shell.md как `id → host`. */
function documentedBlocks(doc) {
  const start = doc.indexOf('#### Блоки реестра');
  const section = doc.slice(start, doc.indexOf('\n#', start + 1));
  return Object.fromEntries([...section.matchAll(/^\| `([\w-]+)` \| `([\w-]+)` \| \[[^\]]+\]\(([\w-]+\.md)\) \|$/gm)]
    .map(([, id, host, file]) => [id, { host, file }]));
}

const registryMismatch = (registry, documented) => [
  ...Object.entries(registry).filter(([id, host]) => documented[id]?.host !== host).map(([id, host]) => `${id} → ${host}: нет строки в «Блоках реестра»`),
  ...Object.keys(documented).filter((id) => !(id in registry)).map((id) => `${id}: строка без записи в BLOCKS`),
];

const undocumentedKeys = (doc, keys) => keys.filter((key) => !new RegExp(`\\|\\s*\`${escape(key)}\``).test(doc));

/** Модуль блока назван полным путём `site/js/blocks/<файл>` — строкой «Отрисовка — …» своего документа. */
const unnamedBlocks = (doc, files) => files.filter((file) => !doc.includes(`site/js/blocks/${file}`));

test('DOC-1 каждый модуль blocks/ назван полным путём в своём docs/blocks-*.md', () => {
  assert.deepEqual(unnamedBlocks(BLOCK_DOCS, modulesIn('blocks')), []);
});

test('DOC-2 каждый модуль components/ и state/ назван в architecture.md или ui-shell.md', () => {
  assert.deepEqual(missing(LAYER_DOCS, [...modulesIn('components'), ...modulesIn('state')]), []);
});

test('DOC-3 каждое поле контекста блока — в таблице контракта ui-shell.md (обратная сторона AC-5)', () => {
  const keys = contextKeys(MAIN);
  for (const key of ['rows', 'slice', 'channelRows', 'periodControl', 'previewPeriod']) assert.ok(keys.includes(key), `positive control: разбор нашёл ${key}`);
  assert.deepEqual(undocumentedKeys(SHELL_DOC, keys), []);
});

test('DOC-4 таблица «Блоки реестра» в ui-shell.md совпадает с BLOCKS в обе стороны, документы существуют', () => {
  const { blocks: registry, errors } = registryBlocks(MAIN);
  for (const id of ['voc-channel', 'voc-segment-N', 'role-N', 'verbatim-table']) assert.ok(id in registry, `positive control: разбор нашёл ${id}`);
  const documented = documentedBlocks(SHELL_DOC);
  assert.deepEqual([...errors, ...registryMismatch(registry, documented)], []);
  assert.deepEqual(Object.values(documented).map(({ file }) => file).filter((file) => !FILES.includes(`docs/${file}`)), []);
});

test('DOC positive control: модуль и поле без описания ловятся, названные — нет', () => {
  assert.deepEqual(missing('Отрисовка — `site/js/blocks/tally.js`; `segmented` и `scale-tabs`.', ['tally.js', 'segmented.js', 'scale-tabs.js', 'demo.js']), ['demo.js']);
  assert.deepEqual(missing('`core/distribution.js`', ['tion.js']), ['tion.js'], 'часть имени — не имя');
  assert.deepEqual(unnamedBlocks('Отрисовка — `site/js/blocks/tally.js`; `demo` и demo.js', ['tally.js', 'demo.js']), ['demo.js'], 'блок — только полным путём');
  const source = "const context = {\n  rows: eligible,\n  slice,\n  extra: f(a, { b: 1 }),\n};\nconst x = { ...context, periodControl };\nconst head = { ...analysisContext.period, picker: 1 };\nanalysisContext.hidden = 1;";
  assert.deepEqual(contextKeys(source), ['extra', 'hidden', 'periodControl', 'rows', 'slice']);
  const { blocks: sampleRegistry, errors } = registryBlocks("const BLOCKS = [\n  { id: 'a', title: 'A', host: 'main', render },\n  { id: 'seg-1', host: 'metrics' },\n  { id: 'seg-2', host: 'metrics' },\n  {\n    title: 'X, { y }',\n    id: 'multi',\n    host: 'full',\n  },\n  { id: 'computed', host: HOSTS.full },\n  ...Array.from({ length: 2 }, (_, i) => ({ id: `role-${i + 1}`, host: 'roles' })),\n];");
  assert.deepEqual(sampleRegistry, { a: 'main', 'seg-N': 'metrics', multi: 'full', 'role-N': 'roles' });
  assert.deepEqual(errors, ["{ id: 'computed', host: HOSTS.full }: id и host — литералами"]);
  assert.deepEqual(registryMismatch(sampleRegistry, { a: { host: 'full' }, 'seg-N': { host: 'metrics' }, ghost: { host: 'main' } }),
    ['a → main: нет строки в «Блоках реестра»', 'multi → full: нет строки в «Блоках реестра»', 'role-N → roles: нет строки в «Блоках реестра»', 'ghost: строка без записи в BLOCKS']);
  assert.deepEqual(undocumentedKeys('| `rows` | все |\n| `slice` | срез |\nтекст `extra` вне таблицы', ['rows', 'slice', 'extra']), ['extra']);
});
