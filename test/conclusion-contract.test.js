import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const MAIN = read('site/js/main.js');
const CSS = read('site/css/blocks/conclusion.css');

function assertSummaryRenderer(main) {
  assert.match(main, /import \{ (?:[\w]+, )*renderConclusion(?:, [\w]+)* \} from '\.\/blocks\/conclusion\.js';/);
  assert.match(main, /id: 'summary'.*modifier: 'card--summary'.*render: renderConclusion/);
}

function assertFigmaAccentComposition(source, css) {
  assert.match(source, /summary-row__factors/);
  /* J-70: текст и знак тона — `--tone-ink` (в тёмной теме он равен тону), заливка — доля самого тона */
  assert.match(css, /\.summary-row__icon[^}]*color:\s*var\(--tone-ink, var\(--tone\)\)[^}]*color-mix\([^;]*var\(--tone-tint\)/s);
  assert.match(css, /\.summary-row__factors[^}]*color:\s*var\(--tone-ink, var\(--tone\)\)/s);
}

test('SUM-4 summary placeholder SHOULD be replaced by a registered renderer', () => {
  assertSummaryRenderer(MAIN);
});

test('SUM-4 positive control: missing renderer MUST fail the registry guard', () => {
  assert.throws(() => assertSummaryRenderer(MAIN.replace(/render: renderConclusion/, 'render: missing')));
});

test('SUM-5 renderer SHOULD use shared period contribution and actual comparison slices', () => {
  const source = read('site/js/blocks/conclusion.js');
  /* Проекция по триггерам — одна на LLM-payload и расчётный вывод */
  assert.match(source, /conclusionGroups\(conclusionFactors\(context\)\)/);
  assert.match(read('site/js/core/conclusion-payload.js'), /conclusionFactors[\s\S]*TRIGGER\.values[\s\S]*export function conclusionPayload[\s\S]*conclusionFactors\(context\)/);
  assert.match(source, /formatImpact/);
  assert.match(read('site/js/core/conclusion-payload.js'), /function conclusionFactors\(\{ slice, previousSlice, reference, label \}\)[\s\S]*periodFactors\(previous, slice, .*, label\)/);
  assert.doesNotMatch(source, /insightsOf|damageOf|elementDamage/);
  assert.doesNotMatch(source, /\.filter\(|\.reduce\(|\.mark\b|toFixed|Intl\.|toLocaleString/);
  assert.doesNotMatch(source, /АЗОН|Лояльност|Выписк|Платеж/);
});

test('SUM-6 Figma composition SHOULD expose AI marker, two signal tones and focus feedback', () => {
  const source = read('site/js/blocks/conclusion.js');
  assert.match(source, /summary-row hover-row tone--\$\{tone\}/);
  assert.match(source, /tabindex/);
  assert.match(source, /aria-label/);
  assert.match(source, /summary-row hover-row/, 'наведение и фокус строки — общий hover-row (ui-library)');
  assert.match(CSS, /\.summary-row__icon[^}]*width:\s*var\(--space-8\)[^}]*height:\s*var\(--space-8\)/s);
  assertFigmaAccentComposition(source, CSS);
});

test('SUM-6 positive control: solid accent tile MUST fail the Figma composition guard', () => {
  const source = read('site/js/blocks/conclusion.js');
  assert.throws(() => assertFigmaAccentComposition(source, CSS.replace('var(--tone-tint)', '100%')));
});

/* Высоту верхней строки задают плитки метрик: вывод прокручивается в своей карточке (D-55, J-03) */
/* J-189: вывод — в сетке метрик; contain: size не даёт ему растянуть строку, текст прокручивается внутри */
const summaryIsBounded = (shell, css, js) => {
  assert.match(shell, /\.metrics-grid > \.card--summary\s*\{[^}]*contain:\s*size/s);
  assert.match(css, /\.card--summary \.card__body\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(js, /classList\.add\('scroll-area'\)/);
};

test('J-189 summary does not stretch the metrics row; summary scroll guard remains', () => {
  summaryIsBounded(read('site/css/shell.css'), read('site/css/blocks/conclusion.css'), read('site/js/blocks/conclusion.js'));
});

test('J-189 positive control: missing size containment and scroll guards MUST fail', () => {
  const args = [read('site/css/shell.css'), read('site/css/blocks/conclusion.css'), read('site/js/blocks/conclusion.js')];
  assert.throws(() => summaryIsBounded(args[0].replace(/(\.metrics-grid > \.card--summary\s*\{[^}]*)contain:\s*size;/, '$1'), args[1], args[2]));
  assert.throws(() => summaryIsBounded(args[0], args[1].replace(/overflow-y:\s*auto;/, ''), args[2]));
});

/* Высота вывода фиксирована каркасом: две причины по две строки помещаются, строка шапки не скачет при смене фильтров */
test('summary card height is fixed by the shell and both rule and LLM lines clamp at two lines', () => {
  const rule = read('site/css/shell.css').match(/\.metrics-grid > \.card--summary \{[^}]*\}/)?.[0] ?? '';
  assert.match(rule, /(?<![\w-])height:\s*calc\(var\(--space-10\) \* 4 \+ var\(--space-8\)\)/, 'фиксированная высота, а не минимум');
  const clamp = read('site/css/blocks/conclusion.css').match(/\.summary-group \.summary-insight,\s*\.summary-insight--llm \{[^}]*\}/)?.[0] ?? '';
  assert.match(clamp, /-webkit-line-clamp:\s*2/, 'строки правила и LLM — не больше двух, дальше многоточие');
});
