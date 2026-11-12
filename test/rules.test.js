/**
 * Правила исходников одной таблицей — docs/architecture.md#правила-исходников.
 * Новое правило — одна строка RULES: образцы нарушения и корректного кода обязательны,
 * исключения — только с причиной и только пока исключённое ещё нарушает (список не растёт молча).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { cssOnly, globToRegExp, pageStyles, readRepo, repoFiles, splitSource } from './helpers/source-scan.js';

const ARCHITECTURE = 'docs/architecture.md';

/* Что видит правило: код без комментариев (строки на месте), код без строк, стили страницы или файл как есть */
const TEXT = {
  code: (source) => splitSource(source).code,
  bare: (source) => splitSource(source).bare,
  css: (source, path) => cssOnly(path.endsWith('.html') ? pageStyles(source) : source),
  raw: (source) => source,
};

/** Модульные `let` блоков, записанные памятью UI в docs/architecture.md: ключ `файл#имя`. */
function documentedUiMemory() {
  const doc = readRepo(ARCHITECTURE);
  const section = doc.slice(doc.indexOf('### Память UI блоков'), doc.indexOf('\n## ', doc.indexOf('### Память UI блоков')));
  return Object.fromEntries([...section.matchAll(/^\| `(blocks\/[\w-]+\.js)` \| `([\w$]+)` \| (.+?) \|$/gm)]
    .map(([, file, name, reason]) => [`site/js/${file}#${name}`, reason]));
}

const COUNTED_NOUN = 'оцен|звёзд|звезд|отзыв|комментари|дн(?:ей|я)(?![а-яё])|день|клиент|упоминани|жалоб|строк|проблем|событи|инцидент|операци';
const COLOUR = /#[0-9a-fA-F]{3,8}(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/;
const STYLE_FILES = ['site/**/*.css', 'site/*.html'];

const RULES = [
  {
    id: 'html-sink',
    doc: 'docs/architecture.md#правила-исходников',
    files: ['site/js/**/*.js'],
    text: 'code',
    forbidden: /\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/,
    allow: { 'site/js/ui/motion.js': 'читает innerHTML, чтобы сравнить тело карточки до и после перерисовки; не пишет' },
    bad: 'row.innerHTML = `<b>${comment}</b>`;',
    good: "row.textContent = comment; row.append(element('b', 'name', title));",
  },
  {
    id: 'no-eval',
    doc: 'docs/architecture.md#правила-исходников',
    files: ['site/js/**/*.js', 'tools/**/*.{mjs,js}'],
    text: 'bare',
    forbidden: /(?<![\w$.])eval\s*\(|\bnew\s+Function\s*\(|(?<![\w$.])Function\s*\(/,
    allow: {},
    bad: "const read = new Function('row', 'return row.' + key);",
    good: "const evaluated = evaluate(rows); const note = 'eval(x)'; // new Function()",
  },
  {
    id: 'llm-provider',
    doc: 'docs/blocks-conclusion.md#llm',
    files: ['tools/**/*.{py,mjs,js}', 'app/**/*.{py,mjs,js}'],
    text: 'raw',
    forbidden: /anthropic|claude/i,
    allow: { 'tools/test_local_start.py': 'проверяет, что провайдера нет в коде запуска' },
    bad: 'import anthropic\nclient = anthropic.Anthropic()',
    good: 'from llm_gateway import complete  # внутренний шлюз банка, OpenAI-совместимый',
  },
  {
    id: 'colour-literal-css',
    doc: 'docs/visual-style.md#10-чек-лист-перед-сдачей',
    files: STYLE_FILES,
    except: ['site/css/tokens.css'],
    text: 'css',
    forbidden: COLOUR,
    allow: { 'site/css/blocks/metrics.css': 'маска рамки свечения: `#000` — альфа-канал маски, не цвет' },
    bad: '.x { color: #FF376B; } .y { background: rgba(0, 0, 0, 0.4); }',
    good: '.x { color: var(--color-negative); } #side-nav { color: color-mix(in srgb, var(--tone) 40%, transparent); }',
  },
  {
    id: 'colour-literal-js',
    doc: 'docs/visual-style.md#10-чек-лист-перед-сдачей',
    files: ['site/js/**/*.js'],
    text: 'code',
    forbidden: COLOUR,
    allow: {},
    bad: "path.setAttribute('fill', '#2DDA93');",
    good: "path.setAttribute('fill', 'var(--color-positive)'); host.querySelector('#filter-os-popover');",
  },
  {
    id: 'raw-px',
    doc: 'docs/ui-system.md#1-базовые-значения',
    files: STYLE_FILES,
    except: ['site/css/tokens.css'],
    text: 'css',
    forbidden: /(?<![\w-])(?:scroll-)?(?:padding|margin|gap|row-gap|column-gap|border-radius|border-[\w-]+-radius)[\w-]*\s*:[^;{}]*?(?<![\w.-])-?(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)px/,
    allow: {
      'site/css/blocks/antidrivers.css': 'ячейка heatmap: `padding: 1px` — волосяной зазор между ячейками, не шаг сетки',
      'site/css/shell.css': '.visually-hidden: `margin: -1px` — стандартный приём скрытия для screen reader',
    },
    bad: '.x { padding: 14px 16px; } .y { border-top-left-radius: 6px; }',
    good: '.x { padding: var(--space-3); margin: 0; scroll-padding-top: var(--header-height, 0px); width: 12px; }',
  },
  {
    id: 'plural',
    doc: 'docs/ui-texts.md#9-числа-даты-единицы',
    files: ['site/js/**/*.js'],
    text: 'code',
    forbidden: new RegExp(`\\$\\{\\s*(?:formatCount\\([^{}]*\\)|[\\w$]+(?:\\.[\\w$]+)*)\\s*\\}(?:\\s|\\u00a0)*(?:${COUNTED_NOUN})`, 'u'),
    allow: {
      'site/js/blocks/metric-card.js': 'порог малой выборки: «Меньше N оценок» — после «меньше» родительный множественного верен при любом N',
      'site/js/blocks/verbatim-cards.js': 'пороги-константы «меньше N жалоб», «от N жалоб»: форма верна для текущих значений FEW_COMPLAINTS и PEAK_RULE',
      'site/js/core/methodology.js': 'порог «меньше N оценок» в «Как считается» — как в карточке метрики',
    },
    bad: 'const note = `${formatCount(slice.length)} оценок`; const days = `${event.days.length} дней`;',
    good: 'const note = `${formatRatings(slice.length)} за период`; const share = `${formatShare(x)} оценок 1–4`; const d = `${plural(n, DAYS)}`;',
  },
  {
    id: 'blocks-module-let',
    doc: 'docs/architecture.md#память-ui-блоков',
    files: ['site/js/blocks/*.js'],
    text: 'bare',
    forbidden: /^(?:let|var)\s+([\w$]+)/gm,
    keys: (path, text, pattern) => [...text.matchAll(pattern)].map(([, name]) => `${path}#${name}`),
    allow: documentedUiMemory(),
    bad: "let selectedTab = 'all';\nexport function render(block, context) {}",
    good: "const PAGE = 20;\nexport function render(block, context) {\n  let shown = PAGE;\n}",
  },
];

const ALL_FILES = repoFiles();
const filesOf = (rule) => {
  const include = rule.files.map(globToRegExp);
  return ALL_FILES.filter((path) => include.some((glob) => glob.test(path)) && !(rule.except ?? []).includes(path));
};

/** Ключи нарушений: файл целиком или `файл#имя`, если правило различает места. */
function violations(rule, path, source) {
  const text = TEXT[rule.text](source, path);
  if (rule.keys) return rule.keys(path, text, rule.forbidden);
  rule.forbidden.lastIndex = 0;
  return rule.forbidden.test(text) ? [path] : [];
}

const sampleCaught = (rule, sample) => violations(rule, rule.text === 'css' ? 'sample.css' : 'sample.js', sample).length > 0;

const headingSlugs = (markdown) => [...markdown.matchAll(/^#{1,6}\s+(.+)$/gm)]
  .map(([, heading]) => heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-'));

test('RULES: у каждой строки — документ, образцы и обоснованные исключения', () => {
  const ruleTable = readRepo(ARCHITECTURE).split('### Правила исходников')[1]?.split('\n## ')[0] ?? '';
  assert.equal(new Set(RULES.map(({ id }) => id)).size, RULES.length, 'id правил уникальны');
  for (const rule of RULES) {
    const [path, anchor] = rule.doc.split('#');
    assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), `${rule.id}: нет ${path}`);
    assert.ok(headingSlugs(readRepo(path)).includes(anchor), `${rule.id}: в ${path} нет раздела #${anchor}`);
    assert.match(ruleTable, new RegExp(`\\| \`${rule.id}\` \\|`), `${rule.id}: нет строки в таблице «Правила исходников» ${ARCHITECTURE}`);
    assert.ok(filesOf(rule).length > 0, `${rule.id}: glob ${rule.files} не нашёл ни одного файла`);
    for (const [key, reason] of Object.entries(rule.allow)) assert.ok(reason.trim().length > 10, `${rule.id}: исключение ${key} без причины`);
  }
});

for (const rule of RULES) {
  test(`${rule.id}: positive control ловит нарушение, negative control пропускает корректный код`, () => {
    assert.equal(sampleCaught(rule, rule.bad), true, `${rule.id} не поймал: ${rule.bad}`);
    assert.equal(sampleCaught(rule, rule.good), false, `${rule.id} поймал корректный: ${rule.good}`);
  });

  test(`${rule.id}: в дереве нет нарушений вне исключений, исключения только сокращаются`, () => {
    const found = filesOf(rule).flatMap((path) => violations(rule, path, readRepo(path)));
    assert.deepEqual(found.filter((key) => !(key in rule.allow)), [], `${rule.id}: нарушение — ${rule.doc}`);
    assert.deepEqual(Object.keys(rule.allow).filter((key) => !found.includes(key)), [], `${rule.id}: исключение больше не нарушает — убрать его`);
  });
}

test('RULES positive control: исключение без нарушения и непокрытый файл ловятся', () => {
  const rule = { ...RULES.find(({ id }) => id === 'html-sink'), allow: { 'site/js/ui/dom.js': 'исключение, которому нечего исключать' } };
  const found = ['site/js/ui/dom.js', 'site/js/ui/motion.js'].flatMap((path) => violations(rule, path, readRepo(path)));
  assert.deepEqual(Object.keys(rule.allow).filter((key) => !found.includes(key)), ['site/js/ui/dom.js']);
  assert.deepEqual(found.filter((key) => !(key in rule.allow)), ['site/js/ui/motion.js']);
  const letRule = RULES.find(({ id }) => id === 'blocks-module-let');
  assert.deepEqual(violations(letRule, 'site/js/blocks/x.js', letRule.bad), ['site/js/blocks/x.js#selectedTab']);
});

test('RULES glob: `**`, `*` и `{a,b}`', () => {
  assert.ok(globToRegExp('site/**/*.css').test('site/css/blocks/a.css') && globToRegExp('site/**/*.css').test('site/a.css'));
  assert.equal(globToRegExp('site/js/blocks/*.js').test('site/js/blocks/x/y.js'), false);
  assert.ok(globToRegExp('tools/**/*.{py,mjs}').test('tools/fixtures/a.mjs'));
  assert.equal(globToRegExp('tools/**/*.{py,mjs}').test('tools/a.json'), false);
});
