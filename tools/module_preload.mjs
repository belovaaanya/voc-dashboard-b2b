/* modulepreload в site/index.html — весь граф импортов main.js одним уровнем запросов, docs/ui-shell.md#скорость */

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const PAGE = path.join(SITE, 'index.html');
const ENTRIES = ['js/main.js', 'js/boot.js'];
const START = '<!-- modulepreload: node tools/module_preload.mjs --write -->';
const END = '<!-- /modulepreload -->';

/* Между import/export и from — только имена, фигурные скобки, запятые и `*`: тело функции сюда не попадает */
const IMPORT = /(?:^|[;\n])\s*(?:import|export)\s+(?:[\w$*\s{},]+?\s*from\s*)?['"]([^'"]+)['"]/g;
const DYNAMIC = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;

/** Модули сайта, достижимые из точек входа, кроме самих точек входа — их грузят теги script. */
export function moduleGraph(read = (file) => readFileSync(path.join(SITE, file), 'utf8'), entries = ENTRIES) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = read(file);
    for (const [, specifier] of [...source.matchAll(IMPORT), ...source.matchAll(DYNAMIC)]) {
      if (!specifier.startsWith('.')) continue;
      visit(path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)));
    }
  };
  entries.forEach(visit);
  return [...seen].filter((file) => !entries.includes(file)).sort();
}

export function preloadBlock(modules) {
  return [START, ...modules.map((file) => `<link rel="modulepreload" href="${file}">`), END].join('\n');
}

/** Страница с актуальным блоком; без маркеров — ошибка, чтобы блок не дописался дважды. */
export function withPreloads(html, modules) {
  const start = html.indexOf(START);
  const end = html.indexOf(END);
  if (start === -1 || end < start) throw new Error(`в site/index.html нет маркеров ${START} … ${END}`);
  return html.slice(0, start) + preloadBlock(modules) + html.slice(end + END.length);
}

function main() {
  const [mode] = process.argv.slice(2);
  if (mode !== '--write' && mode !== '--check') throw new Error('node tools/module_preload.mjs --write | --check');
  const html = readFileSync(PAGE, 'utf8');
  const next = withPreloads(html, moduleGraph());
  if (mode === '--write') writeFileSync(PAGE, next);
  else if (next !== html) throw new Error('modulepreload в site/index.html устарел: node tools/module_preload.mjs --write');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Ошибка: ${error.message}`);
    process.exit(1);
  }
}
