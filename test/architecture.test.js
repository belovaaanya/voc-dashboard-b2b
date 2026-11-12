/**
 * Слои `site/js/` и направление зависимостей — docs/architecture.md.
 * Каждая проверка отрицательная, поэтому матчер сначала обязан поймать заведомо ломаный образец.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitSource } from './helpers/source-scan.js';

const ROOT = fileURLToPath(new URL('../site/js/', import.meta.url));
const ENTRIES = ['boot.js', 'main.js'];

/* Слой → слои, из которых он вправе импортировать; сам себя каждый слой импортирует всегда */
const ALLOWED = {
  core: [],
  state: ['core'],
  io: ['core', 'state'],
  ui: ['core'],
  components: ['core', 'state', 'ui'],
  shell: ['core', 'state', 'io', 'ui', 'components'],
  blocks: ['core', 'state', 'io', 'ui', 'components', 'shell'],
  entry: ['core', 'state', 'io', 'ui', 'components', 'shell', 'blocks'],
};
const LAYERS = Object.keys(ALLOWED).filter((layer) => layer !== 'entry');

/* Ядро — чистые функции: ни DOM, ни сети, ни хранилища, ни таймеров браузера */
/* `window` — только с точкой: в расчётах так зовут окно сравнения; `history` и `location` — по той же причине не проверяются */
const BROWSER_GLOBALS = /\bdocument\b|\b(window|localStorage|sessionStorage|navigator)\s*[.[]|\bglobalThis\b|\bself\s*[.[]|\bfetch\s*\(|\bnew\s+(Worker|XMLHttpRequest)\b|\bBlob\b|\bURL\s*\.\s*(create|revoke)ObjectURL\b|\b(requestAnimationFrame|setTimeout|setInterval|queueMicrotask)\b/;

/* Ищется по коду без строк: текст строки вроде 'api/data/import' импортом не считается */
const STATIC_SPECIFIER = /(?<![\w$.])(?:import\s*(?:[\w$*\s{},]+?\s*from\s*)?|export\s*[\w$*\s{},]+?\s*from\s*)(['"`])([^'"`]*)\1/g;
const DYNAMIC_IMPORT = /(?<![\w$.])import\s*\(/g;
const LITERAL_ARGUMENT = /^\s*(['"])([^'"`]+)\1\s*[,)]/;

const layerOf = (file) => (file.includes('/') ? file.split('/')[0] : 'entry');

function modules(dir = ROOT, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory()
    ? modules(posix.join(dir, entry.name), posix.join(prefix, entry.name))
    : entry.name.endsWith('.js') ? [posix.join(prefix, entry.name)] : []));
}

/** Specifier'ы модуля; `null` — динамический импорт, путь которого не литерал. */
function specifiers(source) {
  const { code, bare } = splitSource(source);
  const found = [...bare.matchAll(STATIC_SPECIFIER)].map((match) => {
    const start = match.index + match[0].length - match[2].length - 1;
    return code.slice(start, start + match[2].length);
  });
  for (const { index, 0: head } of bare.matchAll(DYNAMIC_IMPORT)) {
    found.push(code.slice(index + head.length).match(LITERAL_ARGUMENT)?.[2] ?? null);
  }
  return found;
}

/** Нарушения: путь не относительный или вычисляется, ведёт за site/js, импорт из слоя, которого нет в ALLOWED. */
function layerViolations(file, source) {
  const layer = layerOf(file);
  return specifiers(source).flatMap((specifier) => {
    if (specifier === null) return [`${file} → вычисляемый import()`];
    if (!/^\.{1,2}\//.test(specifier)) return [`${file} → ${specifier}: не относительный путь`];
    const target = posix.normalize(posix.join(posix.dirname(file), specifier));
    if (target.startsWith('../')) return [`${file} → ${specifier}: за пределами site/js`];
    return layerOf(target) !== layer && !ALLOWED[layer].includes(layerOf(target)) ? [`${file} → ${target}`] : [];
  });
}

const FILES = modules();
const sourceOf = (file) => readFileSync(posix.join(ROOT, file), 'utf8');

test('ARCH-1 модуль лежит в слое: в корне site/js только точки входа', () => {
  const unknown = FILES.filter((file) => !ENTRIES.includes(file) && !LAYERS.includes(layerOf(file)));
  assert.deepEqual(unknown, [], 'новый модуль кладётся в один из слоёв docs/architecture.md');
  for (const layer of LAYERS) assert.ok(FILES.some((file) => layerOf(file) === layer), `positive control: слой ${layer} не пуст`);
});

test('ARCH-2 зависимости идут только вниз по слоям', () => {
  assert.deepEqual(layerViolations('core/metrics.js', "import { element } from '../ui/dom.js';"), ['core/metrics.js → ui/dom.js']);
  assert.deepEqual(layerViolations('io/loader.js', "const m = await import('../blocks/insights.js');"), ['io/loader.js → blocks/insights.js']);
  assert.deepEqual(layerViolations('state/selection.js', "export { x } from '../shell/block.js';"), ['state/selection.js → shell/block.js']);
  assert.deepEqual(layerViolations('blocks/tally.js', "import { voc } from '../core/metrics.js';\nimport { card } from './metric-card.js';"), []);
  assert.deepEqual(layerViolations('core/metrics.js', "/* import { element } from '../ui/dom.js'; */"), [], 'закомментированный импорт не зависимость');
  assert.deepEqual(layerViolations('shell/data-import.js', "const API = 'api/data/import';\nconst url = `import ${x} from 'y'`;"), [], 'текст строки не импорт');
  assert.deepEqual(layerViolations('core/xlsx.js', "import JSZip from 'jszip';"), ['core/xlsx.js → jszip: не относительный путь']);
  assert.deepEqual(layerViolations('core/xlsx.js', "import a from './a.js'\nf()\nimport JSZip from 'jszip'"), ['core/xlsx.js → jszip: не относительный путь'], 'импорт без точки с запятой');
  assert.deepEqual(layerViolations('ui/dom.js', "import { x } from 'https://cdn.example/x.js';"), ['ui/dom.js → https://cdn.example/x.js: не относительный путь']);
  assert.deepEqual(layerViolations('io/loader.js', "const m = await import(`../blocks/${name}.js`);"), ['io/loader.js → вычисляемый import()']);
  assert.deepEqual(layerViolations('io/loader.js', 'const m = await import(path);'), ['io/loader.js → вычисляемый import()']);
  assert.deepEqual(layerViolations('core/a.js', "import {\n  x,\n  y,\n} from '../../tools/x.js';"), ['core/a.js → ../../tools/x.js: за пределами site/js']);
  assert.deepEqual(layerViolations('core/a.js', "export * from './b.js';\nimport './c.js';\nconst m = await import('./d.js');"), []);

  const violations = FILES.flatMap((file) => layerViolations(file, sourceOf(file)));
  assert.deepEqual(violations, [], 'направление зависимостей — docs/architecture.md');
});

test('ARCH-3 ядро не трогает браузер', () => {
  const impureSource = (source) => BROWSER_GLOBALS.test(splitSource(source).bare);
  for (const sample of ['document.createElement("div")', 'window.location.search', 'await fetch(url)', 'localStorage.getItem(key)',
    'export function downloadXlsx(name, sheets, doc = document) {}', 'self.postMessage(x)', "globalThis['local' + 'Storage']", 'new Blob([bytes])',
    'URL.createObjectURL(blob)', 'requestAnimationFrame(draw)', 'setTimeout(done, 10)', "const s = '/*'; document.title; // */", "window['localStorage']"]) {
    assert.ok(impureSource(sample), `positive control: ${sample}`);
  }
  assert.equal(impureSource("const fetched = rows.filter(isWindow); history.length; anomalyWindow(date, window = 7); const span = window ?? 7; const note = 'document';"), false);
  assert.equal(impureSource('/* document.title */ // setTimeout(x)'), false, 'комментарий не код');

  const impure = FILES.filter((file) => layerOf(file) === 'core' && impureSource(sourceOf(file)));
  assert.deepEqual(impure, [], 'DOM, сеть и хранилище — в ui, io, shell или state');
});
