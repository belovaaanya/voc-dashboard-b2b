#!/usr/bin/env node
/* Заготовка блока, сразу проходящая контракт и покрытие документацией — docs/architecture.md#новый-блок
   node tools/new_block.mjs <id> [--title "Название"] [--host <id колонки>] */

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
  const parsed = { id, title: id, host: 'analyst-top' };
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index].replace(/^--/, '');
    if (!['title', 'host'].includes(key) || rest[index + 1] === undefined) fail(`неизвестный или пустой параметр ${rest[index]}`);
    parsed[key] = rest[index + 1];
  }
  return parsed;
}

const KEBAB = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const { id, title, host } = options(process.argv.slice(2));
if (!KEBAB.test(id ?? '')) fail('id — латиница в kebab-case: node tools/new_block.mjs <id> [--title "…"] [--host …]');
/* Название попадает в JS-строку, комментарий, Markdown-таблицу и HTML: служебные символы этих форматов не принимаются */
if (!/^[^`'"\\|*<>{}$\n]+$/.test(title)) fail('в названии нельзя ` \' " \\ | * < > { } $ и перевод строки');

const files = {
  module: `site/js/blocks/${id}.js`,
  style: `site/css/blocks/${id}.css`,
  doc: `docs/blocks-${id}.md`,
  test: `test/${id}.test.js`,
};
for (const file of Object.values(files)) if (existsSync(at(file))) fail(`${file} уже есть`);

const MAIN = read('site/js/main.js');
const INDEX = read('site/index.html');
const SHELL_DOC = read('docs/ui-shell.md');
const FEATURES = read('site/js/core/features.js');

const rows = [...MAIN.matchAll(/^ *\{ id: '([\w-]+)'.*?\bhost: '([\w-]+)'.*\},\n/gm)];
if (rows.some(([, existing]) => existing === id)) fail(`в реестре уже есть блок ${id}`);
const hosts = new Set(rows.map(([, , known]) => known));
if (!KEBAB.test(host) || !hosts.has(host)) fail(`нет колонки ${host}; колонки реестра: ${[...hosts].join(', ')}`);

/* Страница блока — та, в чьём page-view лежит колонка host; главная «voc» в реестре не пишется */
const hostAt = INDEX.indexOf(`id="${host}"`);
if (hostAt === -1) fail(`в site/index.html нет колонки id="${host}"`);
const page = [...INDEX.slice(0, hostAt).matchAll(/data-page="([\w-]+)"/g)].at(-1)?.[1] ?? 'voc';
/* Колонка только режима аналитика (`data-mode="analyst"`, таблица прямой речи) — блок с `page: ANALYST_PAGE` */
const analystOnly = /^[^>]*data-mode="analyst"/.test(INDEX.slice(hostAt));

const lastStyle = [...INDEX.matchAll(/^<link rel="stylesheet" href="css\/blocks\/[\w-]+\.css">\n/gm)].at(-1);
const lastImport = [...MAIN.matchAll(/^import .* from '\.\/blocks\/[\w-]+\.js';\n/gm)].at(-1);
const lastRow = rows.at(-1);
const tableStart = SHELL_DOC.indexOf('#### Блоки реестра');
const lastDocRow = tableStart === -1 ? undefined : [...SHELL_DOC.slice(tableStart).matchAll(/^\| `[\w-]+` \| `[\w-]+` \| .*\|\n/gm)].at(-1);
if (!lastStyle) fail('в site/index.html нет стилей блоков, некуда добавить свой');
if (!lastImport || !lastRow || lastImport.index > lastRow.index) fail('не нашёл импорты блоков и строки BLOCKS в site/js/main.js');
const statusTable = /export const BLOCK_STATUS = \{\n(?:  .*\n)*/.exec(FEATURES);
if (!statusTable) fail('нет BLOCK_STATUS в site/js/core/features.js');
if (!lastDocRow) fail('нет таблицы «Блоки реестра» в docs/ui-shell.md');

const insertAfter = (text, match, offset, line) => {
  const end = offset + match.index + match[0].length;
  return `${text.slice(0, end)}${line}${text.slice(end)}`;
};
const renderName = `render${id.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('')}`;
const pageField = analystOnly ? ', page: ANALYST_PAGE' : page === 'voc' ? '' : `, page: '${page}'`;

/* Всё собрано до первой записи: ошибка выше не оставляет половины блока */
const writes = {
  [files.module]: `/* Блок «${title}» — docs/blocks-${id}.md */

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
`,
  [files.style]: `.${id}__body {
  margin: 0;
}
`,
  [files.doc]: `# Блок «${title}»

Отрисовка — \`site/js/blocks/${id}.js\`, стили — \`site/css/blocks/${id}.css\`,
строка реестра \`${id}\` в \`site/js/main.js\` (колонка \`${host}\`).

## Расчёт

Какие функции ядра считают блок; новой функции — место в \`site/js/core/\` с тестом.

## Композиция и состояния

Макет, пустое состояние по своему подсрезу, шапка через \`setHead\`.

## Проверка

\`test/${id}.test.js\`.
`,
  [files.test]: `import { test } from 'node:test';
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
`,
  'site/index.html': insertAfter(INDEX, lastStyle, 0, `<link rel="stylesheet" href="css/blocks/${id}.css">\n`),
  'site/js/main.js': insertAfter(
    insertAfter(MAIN, lastRow, 0, `  { id: '${id}', title: '${title}', host: '${host}', modifier: 'card--${id}', render: ${renderName}${pageField} },\n`),
    lastImport, 0, `import { ${renderName} } from './blocks/${id}.js';\n`,
  ),
  'site/js/core/features.js': insertAfter(FEATURES, statusTable, 0, `  '${id}': DEV,\n`),
  'docs/ui-shell.md': insertAfter(SHELL_DOC, lastDocRow, tableStart, `| \`${id}\` | \`${host}\` | [blocks-${id}](blocks-${id}.md) |\n`),
};
for (const [file, content] of Object.entries(writes)) writeFileSync(at(file), content);

execFileSync(process.execPath, [at('tools/module_preload.mjs'), '--write'], { stdio: 'inherit' });

const today = new Date().toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
console.log(`Создано: ${Object.values(files).join(', ')}; изменены site/index.html, site/js/main.js, site/js/core/features.js и docs/ui-shell.md.
Статус — «в разработке»: блок виден только в режиме разработчика. В прод — после явного подтверждения владельца (docs/ui-shell.md#в-проде-и-в-разработке).
Строка журнала правок — сверху таблицы docs/change-log.md, с новым J-id:

| \`J-xx\` | ${today} | <зона из AGENTS.md> | ${title} | Новый блок ${id} ([blocks-${id}](blocks-${id}.md)) | блока не было | ничего |`);
