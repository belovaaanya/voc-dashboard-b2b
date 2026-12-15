import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const MAIN = read('site/js/main.js');
const CSS = read('site/css/blocks/conclusion.css');

function assertSummaryRenderer(main) {
  assert.match(main, /import \{ (?:[\w]+, )*renderConclusion(?:, [\w]+)* \} from '\.\/blocks\/conclusion\.js';/);
  assert.match(main, /id: 'summary'.*modifier: 'card--summary[ '].*render: renderConclusion/);
}

/* Тон направления — атрибут карточки и слой под содержимым, цвет — доля токена тона, а не литерал (C-02, J-67) */
function assertToneComposition(source, css) {
  assert.match(source, /dataset\.conclusionTone/);
  assert.match(css, /\.card--summary\[data-conclusion-tone\][^{]*::before[^}]*radial-gradient\(var\(--summary-shape\) at var\(--summary-at\), var\(--summary-core\), var\(--summary-mid\) var\(--summary-mid-at, 22%\),\s*var\(--summary-soft\) var\(--summary-soft-at, 44%\), var\(--summary-end, transparent\)\)/s);
  assert.match(css, /--summary-mid:\s*color-mix\(in srgb, var\(--summary-tone\) var\(--summary-glow-mid\)/, 'снижение и нейтральный — доля токена тона');
  assert.match(css, /data-conclusion-tone='negative'[^}]*--summary-tone:\s*var\(--color-negative\)/s);
}

test('SUM-4 summary placeholder SHOULD be replaced by a registered renderer', () => {
  assertSummaryRenderer(MAIN);
});

test('SUM-4 positive control: missing renderer MUST fail the registry guard', () => {
  assert.throws(() => assertSummaryRenderer(MAIN.replace(/render: renderConclusion/, 'render: missing')));
});

test('SUM-5 renderer SHOULD use one candidate pool for the computed and the LLM conclusion', () => {
  const source = read('site/js/blocks/conclusion.js');
  /* Пул кандидатов — один на LLM-payload и расчётный вывод */
  assert.match(source, /mainConclusion\(conclusionFactors\(context\)\)/);
  assert.match(read('site/js/core/conclusion-payload.js'), /function conclusionFactors\(\{ slice, previousSlice, reference, label \}\)[\s\S]*candidatePool\(previous, slice, \{ reference, label \}\)[\s\S]*export function conclusionPayload[\s\S]*directionCandidates/);
  assert.match(source, /formatImpact/);
  assert.doesNotMatch(source, /insightsOf|damageOf|elementDamage/);
  assert.doesNotMatch(source, /\.reduce\(|\.mark\b|toFixed|Intl\.|toLocaleString/);
  assert.doesNotMatch(source, /АЗОН|Лояльност|Выписк|Платеж/);
});

test('SUM-6 one cause: direction headline, type, large cause, focus and the card tinted by direction', () => {
  const source = read('site/js/blocks/conclusion.js');
  assert.match(source, /'VOC вырос — драйвер'/);
  assert.match(source, /'VOC снизился — антидрайвер'/);
  assert.match(source, /tabindex/);
  assert.match(source, /aria-label/);
  assert.match(CSS, /\.summary-cause__name[^}]*font:\s*var\(--type-cause\)/s, 'причина — крупнее текста, но в две строки (16 px, не 24 px заголовка страницы)');
  assert.match(CSS, /\.summary-cause__name[^}]*-webkit-line-clamp:\s*2/s, 'запас — две строки с многоточием');
  assert.match(CSS, /data-conclusion-tone\][^{]*::before\s*\{[^}]*radial-gradient\(var\(--summary-shape\) at var\(--summary-at\)/s, 'тон — куполом от нижней кромки, а не заливкой всей карточки');
  const tokens = read('site/css/tokens.css');
  assert.match(tokens, /--summary-glow-shape:\s*ellipse 62% 89%;\s*--summary-glow-x:\s*50%;\s*--summary-glow-y:\s*114%;/, 'тёмная — купол из-под кромки по макету 5362:4101');
  assert.match(tokens, /--summary-glow-shape:\s*ellipse 76% 83%;\s*--summary-glow-x:\s*50%;\s*--summary-glow-y:\s*100%;/, 'светлая — по макету 5366:8610');
  assert.match(tokens, /--summary-glow-positive-core:\s*#45CE65;[\s\S]*--summary-glow-positive-mid:\s*#6DD77C;[\s\S]*--summary-glow-positive-soft:\s*#95DF93;/, 'светлые стопы роста — 1 в 1');
  assertToneComposition(source, CSS);
});

test('SUM-6 positive control: a literal tone share MUST fail the composition guard', () => {
  const source = read('site/js/blocks/conclusion.js');
  assert.throws(() => assertToneComposition(source, CSS.replace('var(--summary-tone) var(--summary-glow-mid)', 'var(--summary-tone) 40%')));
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

/* Высота вывода фиксирована каркасом: причина не длиннее двух строк, вторая строка — одной, строка шапки не скачет */
test('summary card height is fixed by the shell; cause clamps at two lines, context at one', () => {
  const rule = read('site/css/shell.css').match(/\.metrics-grid > \.card--summary \{[^}]*\}/)?.[0] ?? '';
  assert.match(rule, /(?<![\w-])height:\s*calc\(var\(--space-10\) \* 4 \+ var\(--space-8\)\)/, 'фиксированная высота, а не минимум');
  const name = CSS.match(/\.summary-cause__name \{[^}]*\}/)?.[0] ?? '';
  assert.match(name, /-webkit-line-clamp:\s*2/);
  const detail = CSS.match(/\.summary-cause__detail \{[^}]*\}/)?.[0] ?? '';
  assert.match(detail, /text-overflow:\s*ellipsis/);
});

test('SUM-7 вертикаль: подпись и причина — группа по центру, вторая строка — у нижнего поля, тело на всю высоту', () => {
  assert.match(CSS, /\.card--summary \.card__body\s*\{[^}]*flex:\s*1 1 auto/, 'тело на всю высоту под шапкой — есть из чего центрировать');
  assert.match(CSS, /\.summary-cause__lead\s*\{[^}]*margin-block-start:\s*auto/, 'сверху — половина свободного места');
  assert.match(CSS, /\.summary-cause__detail\s*\{[^}]*margin-block-start:\s*auto/, 'вторая строка — у нижнего поля');
  assert.match(CSS, /\.summary-cause__name:not\(:has\(\+ \.summary-cause__detail\)\)\s*\{\s*margin-block-end:\s*auto/, 'без второй строки — по центру всей высоты');
  assert.match(CSS, /\.summary-cause__name\s*\{[^}]*-webkit-line-clamp:\s*2/, 'причина — не длиннее двух строк');
});

test('редизайн: обводка «Главного вывода» — 1 px от цвета рамки к тону в обеих темах', () => {
  const rule = CSS.match(/\.card--summary\[data-conclusion-tone\]:not\(:has\(\.state\)\)::after\s*\{([^}]*)\}/);
  assert.ok(rule, 'кольцо рамки — свой слой');
  assert.match(rule[1], /padding:\s*var\(--summary-border-width\)/, 'толщина — своя, 1 px');
  assert.match(rule[1], /linear-gradient\(var\(--color-card-border\) 5%, var\(--summary-border-end\) 82%\)/, 'по контуру сверху вниз: цвет рамки → тон');
  assert.match(rule[1], /mask:\s*linear-gradient\(currentColor 0 0\) content-box exclude/, 'только кольцо, середина не закрашена');
  assert.match(CSS, /--summary-border-end:\s*color-mix\(in srgb, var\(--summary-tone\) var\(--summary-border-tone\), transparent\)/, 'к низу — тон направления на долю токена');
  assert.doesNotMatch(CSS, /:root\[data-theme='light'\] \.card--summary\[data-conclusion-tone\]:not\(:has\(\.state\)\)::after\s*\{\s*content:\s*none/, 'в светлой кольцо тоже есть: белая рамка на белом крае не читалась');
  const tokens = readFileSync(new URL('../site/css/tokens.css', import.meta.url), 'utf8');
  assert.match(tokens, /--summary-border-width:\s*1px/);
  assert.match(tokens, /--summary-border-tone:\s*50%/);
});

test('снижение — свои токены свечения: в светлой мягче по макету 5408:2, центр ниже кромки', () => {
  assert.match(CSS, /\.card--summary\[data-conclusion-tone='negative'\]:not\(:has\(\.state\)\)\s*\{[^}]*--summary-shape:\s*var\(--summary-glow-negative-shape\)/);
  assert.match(CSS, /radial-gradient\(var\(--summary-shape\) at var\(--summary-at\), var\(--summary-core\), var\(--summary-mid\) var\(--summary-mid-at, 22%\)/);
  const tokens = readFileSync(new URL('../site/css/tokens.css', import.meta.url), 'utf8');
  assert.match(tokens, /--summary-glow-negative-shape:\s*ellipse 62% 89%;\s*--summary-glow-negative-x:\s*50%;\s*--summary-glow-negative-y:\s*114%/, 'в тёмной — как у остальных тонов');
  assert.match(tokens, /--summary-glow-negative-shape:\s*ellipse 59% 109%;\s*--summary-glow-negative-x:\s*50%;\s*--summary-glow-negative-y:\s*122%/, 'в светлой — по макету 5408:2');
  assert.match(tokens, /--summary-glow-negative-soft:\s*#F15D8F/);
  assert.match(tokens, /--summary-glow-negative-soft-at:\s*24%/);
});
