/**
 * Границы слайса, проверяемые по исходникам расчётных модулей.
 *
 * Каждая проверка отрицательная («в модулях этого нет»), поэтому у каждой есть
 * positive control: тот же матчер обязан срабатывать на заведомо ломаном
 * образце. Иначе «ничего не найдено» означает лишь то, что матчер не работает.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { codeOnly } from './helpers/source-scan.js';

/** Модули этого слайса перечислены явно: соседние файлы в `site/js/core/` — чужие. */
const CALC_MODULES = [
  'period.js',
  'dates.js',
  'metrics.js',
  'breakdown.js',
  'impact.js',
  'sufficiency.js',
  'round.js',
  'calc/formulas.js',
];

const sourceOf = (module) =>
  readFileSync(new URL(`../site/js/core/${module}`, import.meta.url), 'utf8');

const FORMATTING = /\btoLocale\w*String\b|\bIntl\s*\.|\.toFixed\s*\(|\.toPrecision\s*\(/;
/* Ядро целиком, кроме самих функций вывода: формата (D-20) и округления (D-21) */
const OUTPUT_MODULES = ['format.js', 'round.js'];
const CORE_MODULES = readdirSync(new URL('../site/js/core/', import.meta.url), { recursive: true }).filter((name) => name.endsWith('.js') && !OUTPUT_MODULES.includes(name));
const METHODOLOGY = /markEffect|mixEffect/;
const ANY_IMPORT = /import\s(?:[^;]*?from\s*)?'([^']+)'/g;
const ALLOWED_IMPORTS = CALC_MODULES.map((module) => `./${module}`);

/** Любой specifier, которого нет в списке модулей слайса, — чужая зависимость. */
function foreignImports(source) {
  return [...source.matchAll(ANY_IMPORT)]
    .map(([, specifier]) => specifier)
    .filter((specifier) => !ALLOWED_IMPORTS.includes(specifier));
}

test('AC-22 ядро SHOULD оставлять форматирование строк функции формата (D-20)', () => {
  const formatting = CORE_MODULES.filter((module) => FORMATTING.test(codeOnly(sourceOf(module))));
  assert.deepEqual(formatting, [], 'форматирование строк — дело core/format.js (D-20)');
  assert.ok(CORE_MODULES.includes('calendar.js') && CORE_MODULES.includes('calc/filters.js') && CORE_MODULES.length > CALC_MODULES.length, 'positive control: проверяется всё ядро');

  for (const sample of ["value.toLocaleString('ru-RU')", 'new Intl.NumberFormat("ru")', 'Number((x / 10).toFixed(1))', 'date.toLocaleDateString()', 'x.toPrecision(3)']) {
    assert.equal(FORMATTING.test(codeOnly(sample)), true, `positive control: ${sample}`);
  }
  assert.equal(FORMATTING.test(codeOnly("roundShare(x); const note = 'toFixed(1)'; // Intl.NumberFormat")), false, 'negative control: строка и комментарий');
});

test('AC-15 the impact methodology SHOULD live in impact.js only', () => {
  assert.equal(
    METHODOLOGY.test(sourceOf('impact.js')),
    true,
    'positive control: матчер обязан находить методику там, где она есть',
  );

  for (const module of CALC_MODULES.filter((name) => name !== 'impact.js')) {
    assert.equal(
      METHODOLOGY.test(sourceOf(module)),
      false,
      `${module}: методика D-10 обязана заменяться правкой одного файла`,
    );
  }
});

test('AC-20 sufficiency SHOULD keep its threshold in one constant', () => {
  const source = sourceOf('sufficiency.js');
  assert.match(source, /export const MINIMUM_RATINGS = 400;/);
});

test('calc modules SHOULD depend only on each other', () => {
  for (const module of CALC_MODULES) {
    assert.deepEqual(
      foreignImports(sourceOf(module)),
      [],
      `${module}: зависимостей и bundler в этом стеке нет`,
    );
  }

  assert.deepEqual(
    foreignImports(
      [
        "import { readFileSync } from 'node:fs';",
        "import d3 from 'd3-array';",
        "import { x } from '../vendor/lodash.js';",
        "import './side-effect.js';",
        "import { voc } from './metrics.js';",
      ].join('\n'),
    ),
    ['node:fs', 'd3-array', '../vendor/lodash.js', './side-effect.js'],
    'positive control: матчер обязан видеть и внешний пакет, и путь наружу',
  );
});
