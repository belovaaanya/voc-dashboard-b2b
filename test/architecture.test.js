/**
 * Слои `site/js/` и направление зависимостей — docs/architecture.md.
 * Каждая проверка отрицательная, поэтому матчер сначала обязан поймать заведомо ломаный образец.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';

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

/* Ядро — чистые функции: ни DOM, ни сети, ни хранилища браузера */
/* `history` и `location` — только через window: в расчётах так зовут окно сравнения */
const BROWSER_GLOBALS = /\b(document|window|globalThis|localStorage|sessionStorage|navigator)\s*\.|\bfetch\s*\(|\bnew\s+(Worker|XMLHttpRequest)\b/;
const SPECIFIER = /(?:\bimport\s*(?:[^'"()]*?\bfrom\s*)?|\bexport\s*[^'"]*?\bfrom\s*|\bimport\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

const layerOf = (file) => (file.includes('/') ? file.split('/')[0] : 'entry');
const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

function modules(dir = ROOT, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory()
    ? modules(posix.join(dir, entry.name), posix.join(prefix, entry.name))
    : entry.name.endsWith('.js') ? [posix.join(prefix, entry.name)] : []));
}

/** Нарушения направления: импорт из слоя, которого нет в ALLOWED у слоя файла. */
function layerViolations(file, source) {
  const layer = layerOf(file);
  return [...withoutComments(source).matchAll(SPECIFIER)]
    .map(([, specifier]) => posix.normalize(posix.join(posix.dirname(file), specifier)))
    .filter((target) => layerOf(target) !== layer && !ALLOWED[layer].includes(layerOf(target)))
    .map((target) => `${file} → ${target}`);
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

  const violations = FILES.flatMap((file) => layerViolations(file, sourceOf(file)));
  assert.deepEqual(violations, [], 'направление зависимостей — docs/architecture.md');
});

test('ARCH-3 ядро не трогает браузер', () => {
  for (const sample of ['document.createElement("div")', 'window.location.search', 'await fetch(url)', 'localStorage.getItem(key)']) {
    assert.ok(BROWSER_GLOBALS.test(sample), `positive control: ${sample}`);
  }
  assert.equal(BROWSER_GLOBALS.test('const fetched = rows.filter(isWindow); history.length;'), false);

  const impure = FILES.filter((file) => layerOf(file) === 'core' && BROWSER_GLOBALS.test(withoutComments(sourceOf(file))));
  assert.deepEqual(impure, [], 'DOM, сеть и хранилище — в ui, io, shell или state');
});
