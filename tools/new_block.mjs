#!/usr/bin/env node
/**
 * Заготовка нового блока, которая сразу проходит контракт и покрытие документацией:
 *   node tools/new_block.mjs <id> [--title "Название"] [--host <id колонки>]
 * Создаёт модуль, стили, документ и тест блока, подключает стили, строку реестра и её строку в ui-shell.md,
 * обновляет modulepreload и печатает шаблон строки журнала правок.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (file) => path.join(ROOT, file);
const read = (file) => readFileSync(at(file), 'utf8');

function fail(message) {
  console.error(`new_block: ${message}`);
  process.exit(1);
}

function options(argv) {
  const [id, ...rest] = argv;
  const parsed = { id, title: id, host: 'full' };
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index].replace(/^--/, '');
    if (!['title', 'host'].includes(key) || rest[index + 1] === undefined) fail(`неизвестный или пустой параметр ${rest[index]}`);
    parsed[key] = rest[index + 1];
  }
  return parsed;
}

const { id, title, host } = options(process.argv.slice(2));
if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id ?? '')) fail('id — латиница в kebab-case: node tools/new_block.mjs <id> [--title "…"] [--host …]');

const files = {
  module: `site/js/blocks/${id}.js`,
  style: `site/css/blocks/${id}.css`,
  doc: `docs/blocks-${id}.md`,
  test: `test/${id}.test.js`,
};
for (const file of Object.values(files)) if (existsSync(at(file))) fail(`${file} уже есть`);

const MAIN = read('site/js/main.js');
if (new RegExp(`\\{ id: '${id}'`).test(MAIN)) fail(`в реестре уже есть блок ${id}`);

const INDEX = read('site/index.html');
/* Страница блока — та, в чьём page-view лежит колонка host; главная «voc» в реестре не пишется */
const hostAt = INDEX.search(new RegExp(`id="${host}"`));
if (hostAt === -1) fail(`в site/index.html нет колонки id="${host}"`);
const page = [...INDEX.slice(0, hostAt).matchAll(/data-page="([\w-]+)"/g)].at(-1)?.[1] ?? 'voc';

const renderName = `render${id.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('')}`;

writeFileSync(at(files.module), `/* Блок «${title}» — docs/blocks-${id}.md */

import { EMPTY } from '../shell/block.js';
import { element } from '../ui/dom.js';
import { formatRatings } from '../core/format.js';

export function ${renderName}(block, context) {
  const { slice } = context;

  block.setHead();
  if (slice.length === 0) {
    block.setState(EMPTY);
    return;
  }

  block.setContent(element('p', '${id}__body', formatRatings(slice.length)));
}
`);

writeFileSync(at(files.style), `.${id}__body {
  margin: 0;
}
`);

writeFileSync(at(files.doc), `# Блок «${title}»

Отрисовка — \`site/js/blocks/${id}.js\`, стили — \`site/css/blocks/${id}.css\`,
строка реестра \`${id}\` в \`site/js/main.js\` (колонка \`${host}\`).

## Расчёт

Какие функции ядра считают блок; новой функции — место в \`site/js/core/\` с тестом.

## Композиция и состояния

Макет, пустое состояние по своему подсрезу, шапка через \`setHead\`.

## Проверка

\`test/${id}.test.js\`.
`);

writeFileSync(at(files.test), `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

test('${id}: пустой срез — состояние EMPTY, непустой — содержимое блока', async () => {
  installFakeDocument();
  const { EMPTY } = await import('../site/js/shell/block.js');
  const { ${renderName} } = await import('../site/js/blocks/${id}.js');
  const calls = [];
  const block = { setHead() {}, setState(state) { calls.push(state); }, setContent(node) { calls.push(node.getAttribute('class')); } };
  ${renderName}(block, { slice: [] });
  ${renderName}(block, { slice: [rating({ mark: 5 })] });
  assert.deepEqual(calls, [EMPTY, '${id}__body']);
});
`);

const lastStyle = [...INDEX.matchAll(/^<link rel="stylesheet" href="css\/blocks\/[\w-]+\.css">\n/gm)].at(-1);
if (!lastStyle) fail('в site/index.html нет стилей блоков, некуда добавить свой');
const styleEnd = lastStyle.index + lastStyle[0].length;
writeFileSync(at('site/index.html'), `${INDEX.slice(0, styleEnd)}<link rel="stylesheet" href="css/blocks/${id}.css">\n${INDEX.slice(styleEnd)}`);

const lastImport = [...MAIN.matchAll(/^import .* from '\.\/blocks\/[\w-]+\.js';\n/gm)].at(-1);
const lastRow = [...MAIN.matchAll(/^ *\{ id: '[\w-]+'.*\},\n/gm)].at(-1);
if (!lastImport || !lastRow || lastImport.index > lastRow.index) fail('не нашёл импорты блоков и строки BLOCKS в site/js/main.js');
const importEnd = lastImport.index + lastImport[0].length;
const rowEnd = lastRow.index + lastRow[0].length;
const pageField = page === 'voc' ? '' : `, page: '${page}'`;
const row = `  { id: '${id}', title: '${title.replaceAll("'", "\\'")}', host: '${host}', modifier: 'card--${id}', render: ${renderName}${pageField} },\n`;
writeFileSync(at('site/js/main.js'), [
  MAIN.slice(0, importEnd),
  `import { ${renderName} } from './blocks/${id}.js';\n`,
  MAIN.slice(importEnd, rowEnd),
  row,
  MAIN.slice(rowEnd),
].join(''));

const SHELL_DOC = read('docs/ui-shell.md');
const tableStart = SHELL_DOC.indexOf('#### Блоки реестра');
const lastDocRow = [...SHELL_DOC.slice(tableStart).matchAll(/^\| `[\w-]+` \| `[\w-]+` \| .*\|\n/gm)].at(-1);
if (tableStart === -1 || !lastDocRow) fail('нет таблицы «Блоки реестра» в docs/ui-shell.md');
const docRowEnd = tableStart + lastDocRow.index + lastDocRow[0].length;
writeFileSync(at('docs/ui-shell.md'), `${SHELL_DOC.slice(0, docRowEnd)}| \`${id}\` | \`${host}\` | [blocks-${id}](blocks-${id}.md) |\n${SHELL_DOC.slice(docRowEnd)}`);

execFileSync(process.execPath, [at('tools/module_preload.mjs'), '--write'], { stdio: 'inherit' });

const today = new Date().toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
console.log(`Создано: ${Object.values(files).join(', ')}; изменены site/index.html, site/js/main.js и docs/ui-shell.md.
Строка журнала правок — сверху таблицы docs/change-log.md, с новым J-id:

| \`J-xx\` | ${today} | ${title} | Новый блок ${id} ([blocks-${id}](blocks-${id}.md)) | блока не было | ничего |`);
