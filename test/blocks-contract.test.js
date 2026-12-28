/**
 * Контракт блока — docs/ui-shell.md. Блоки следующих слайсов пишутся
 * параллельно, поэтому проверяется не поведение карточек, а сам интерфейс:
 * реестр, состав контекста и границы, которые блоку нельзя переходить.
 *
 * Проверки статические: `main.js` и `blocks/*` трогают DOM, а ядро — нет,
 * и тянуть сюда браузер ради формы реестра было бы дороже пользы.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoFiles, splitSource } from './helpers/source-scan.js';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

const MAIN = read('site/js/main.js');
const CONTRACT_DOC = read('docs/ui-shell.md');

const BLOCK_FILES = readdirSync(fileURLToPath(new URL('site/js/blocks/', root)));

/** Строки реестра BLOCKS: одна запись — одна строка, ради тривиального merge. */
const REGISTRY_ROWS = MAIN.slice(MAIN.indexOf('const BLOCKS = ['), MAIN.indexOf('];'))
  .split('\n')
  .filter((line) => line.trim().startsWith('{ id:'));

const REQUIRED_CONTEXT_KEYS = [
  'rows',
  'slice',
  'previousSlice',
  'state',
  'period',
  'previousPeriod',
  'reference',
  'label',
  'dimensions',
  'select',
  'setState',
  'verbatim',
  'requestVerbatim',
  'audience',
];

test('AC-1 каждая запись реестра с рендерером ссылается на существующий модуль blocks/', () => {
  const imported = [...MAIN.matchAll(/from '\.\/blocks\/([\w-]+\.js)'/g)].map((m) => m[1]);

  assert.ok(imported.length > 0, 'main.js не импортирует ни одного блока');
  for (const file of imported) {
    assert.ok(BLOCK_FILES.includes(file), `в site/js/blocks/ нет модуля ${file}`);
  }
});

const REGISTERED = [
  { id: 'antidrivers', file: 'antidrivers', render: 'renderAntidrivers' },
  { id: 'distribution', file: 'distribution', render: 'renderDistribution', host: 'metrics' },
  { id: 'summary', file: 'conclusion', render: 'renderConclusion' },
  { id: 'dynamics', file: 'dynamics', render: 'renderDynamics' },
  { id: 'insights', file: 'insights', render: 'renderInsights' },
];

function assertRegistered(main, { id, file, render, host = '[\\w-]+' }) {
  assert.match(main, new RegExp(`import \\{ (?:\\w+, )*${render}(?:, \\w+)* \\} from '\\./blocks/${file}\\.js';`), id);
  assert.match(main, new RegExp(`id: '${id}'.*host: '${host}'.*modifier: 'card--${id}[ '].*render: ${render}\\b`), id);
}

test('ключевые блоки подключены к реестру своим рендерером (ANTI-5, DIST-3, SUM-4, DYN-1, INS-5, J-189)', () => {
  for (const block of REGISTERED) assertRegistered(MAIN, block);
});

test('positive control: блок без рендерера или без импорта ловится', () => {
  for (const block of REGISTERED) {
    assert.throws(() => assertRegistered(MAIN.replace(`render: ${block.render}`, 'render: missing'), block), `${block.id}: без рендерера`);
    assert.throws(() => assertRegistered(MAIN.replace(`./blocks/${block.file}.js`, './blocks/missing.js'), block), `${block.id}: без импорта`);
  }
  const distribution = REGISTERED.find(({ id }) => id === 'distribution');
  assert.throws(() => assertRegistered(MAIN.replace(/(id: 'distribution'.*host: )'metrics'/, "$1'metrics-old'"), distribution), 'чужое место на странице');
});

/* metrics.js исключён намеренно: groupBy нужен каркасу для порядка сегментных карточек */
test('AC-1 каркас не считает метрики сам: расчётные модули нужны блокам, а не main.js', () => {
  for (const module of ['sufficiency', 'plan', 'impact', 'breakdown']) {
    assert.equal(
      new RegExp(`from '\\./core/${module}\\.js'`).test(MAIN),
      false,
      `main.js импортирует ${module}.js — расчёт уехал в каркас`,
    );
  }
});

test('AC-6 выборка global/local period живёт в selection.js, а не дублируется в каркасе', () => {
  assert.match(MAIN, /import \{ createSelector \} from '\.\/state\/selection\.js';/);
  assert.doesNotMatch(MAIN, /function (matchesFilters|sliceRows)\b/);
});

test('AC-3 контекст несёт все обязательные поля контракта', () => {
  const literal = MAIN.slice(MAIN.indexOf('const context = {'), MAIN.indexOf('};', MAIN.indexOf('const context = {')));

  for (const key of REQUIRED_CONTEXT_KEYS) {
    assert.match(literal, new RegExp(`\\b${key}\\b`), `в объекте контекста нет поля ${key}`);
  }
});

test('AC-5 состав контекста описан в docs/ui-shell.md — документация не расходится с кодом', () => {
  for (const key of REQUIRED_CONTEXT_KEYS) {
    assert.match(
      CONTRACT_DOC,
      new RegExp(`\\|\\s*\`${key}\``),
      `поле контекста ${key} не описано в таблице контракта ui-shell.md`,
    );
  }
});

test('AC-6 результат select документирует effective local period и его сравнение', () => {
  assert.match(
    CONTRACT_DOC,
    /`select` \| `\(overrides\) => \{ rows, previous, period, previousPeriod \}`/,
  );
});

test('AC-4 реестр — плоский список по строке на блок: добавление блока не трогает соседей', () => {
  assert.ok(REGISTRY_ROWS.length >= 7, `в реестре ${REGISTRY_ROWS.length} строк, ожидалось не меньше семи`);
  for (const row of REGISTRY_ROWS) {
    assert.match(row, /^\s*\{ id: '[\w-]+'.*\},$/, `запись реестра не умещается в одну строку: ${row.trim()}`);
  }
});

test('AC-19 вторая строка метрик — только считаемое из выгрузки (D-15)', () => {
  assert.match(MAIN, /title: 'Дни относительно плана'/, 'в реестре нет карточки «Дни относительно плана»');
  /* J-189: «Доля оценок 1–3» из шапки убрана */
  assert.equal(MAIN.includes("title: 'Доля оценок 1–3'"), false, 'в шапке осталась «Доля оценок 1–3»');
  for (const absent of ['Стабильность', 'Конверсия в опрос', 'Покрытие']) {
    assert.equal(MAIN.includes(absent), false, `в реестре есть «${absent}», у которой нет источника`);
  }
});

/* Отрисовка и состояние экрана — всё, что выше ядра; io/ форматирует только запрос, а не экран */
const VIEW_LAYERS = ['blocks', 'components', 'shell', 'ui', 'state'];
const VIEW_FILES = repoFiles('site/js').filter((path) => VIEW_LAYERS.includes(path.split('/')[2]) && path.endsWith('.js'));
/* Не ядро: расчёт VOC и урона живёт только в core/ */
const OUTSIDE_CORE = repoFiles('site/js').filter((path) => path.endsWith('.js') && !path.startsWith('site/js/core/'));

/** Своё форматирование мимо format.js (`D-20`). */
function formattingOffences(source) {
  const code = splitSource(source).bare;
  return [['toLocaleString', /\btoLocale\w*String\b/], ['Intl.', /\bIntl\s*\./], ['toFixed', /\.to(?:Fixed|Precision)\s*\(/]]
    .filter(([, pattern]) => pattern.test(code)).map(([token]) => token);
}

/* J-181: в блоках и компонентах запрещён любой множитель gap */
const IN_BLOCK = /^site\/js\/(?:blocks|components)\//;

/** VOC и урон, пересчитанные вне ядра (`damageOf` — core/verbatim.js): `mark` в любой форме, деление на длину среза, формула урона. */
function arithmeticOffences(source, path = '') {
  const { code, bare } = splitSource(source);
  const checks = [
    ['обращение к mark', bare, /\.mark\b|\?\.\s*mark\b/],
    /* Колбэк метода массива, цикл, объявление; параметр функции вывода (`distributionRow({ mark } = DEFAULTS)`) — не расчёт */
    ['деструктуризация mark', bare, /\.\w+\(\s*\(\s*(?:\w+\s*,\s*)?\{[^{}]*\bmark\b|for\s*\(\s*(?:const|let|var)\s*\{[^{}]*\bmark\b[^{}]*\}\s*of\b|\b(?:const|let|var)\s*\{[^{}]*\bmark\b[^{}]*\}\s*=/],
    ['mark по ключу', code, /\[\s*(['"`])mark\1\s*\]/],
    ['деление на длину среза', bare, /\/\s*\w*([Rr]atings|rows|slice)\.length/],
    /* Урон — доля негатива на разрыв: `i * gap` раскладки не расчёт */
    ['формула урона', bare, /negativeShare\s*\*|\*\s*(?:[\w$]+\??\.)*negativeShare\b|[sS]hare\s*\*\s*(?:[\w$]+\??\.)*gap\b|\bgap\s*\*\s*(?:[\w$]+\??\.)*\w*[sS]hare\b|\bmentions\s*\*\s*\(/],
    ['множитель gap в блоке', IN_BLOCK.test(path) ? bare : '', /\*\s*(?:base\??\.)?gap\b/],
  ];
  return checks.filter(([, text, pattern]) => pattern.test(text)).map(([name]) => name);
}

/* Исходник, нарушающий обе границы: на нём обе проверки обязаны срабатывать */
const OFFENDER = 'const value = rows.reduce((sum, r) => sum + r.mark, 0) / rows.length;\nvalue.toFixed(2);';

test('AC-26 отрисовка и состояние экрана не форматируют мимо format.js (D-20)', () => {
  assert.ok(VIEW_FILES.includes('site/js/blocks/dynamics.js') && VIEW_FILES.includes('site/js/components/filter-popover.js'), 'positive control: обход рекурсивный');
  const offenders = VIEW_FILES.filter((path) => formattingOffences(read(path)).length);
  assert.deepEqual(offenders, [], 'форматирование — только core/format.js');
});

test('AC-27 вне ядра не считают VOC и урон: ни mark, ни деления на длину среза, ни формулы урона', () => {
  assert.ok(OUTSIDE_CORE.includes('site/js/state/selection.js') && OUTSIDE_CORE.includes('site/js/main.js'), 'positive control: обход рекурсивный');
  const offenders = OUTSIDE_CORE.flatMap((path) => arithmeticOffences(read(path), path).map((offence) => `${path}: ${offence}`));
  assert.deepEqual(offenders, [], 'расчёт — только ядром (контракт блока, ui-shell.md)');
});

/* Positive control: обе проверки прогоняются тем же кодом по заведомо нарушающему исходнику */
test('AC-26/AC-27 positive control: нарушающий исходник обязан быть пойман обеими проверками', () => {
  assert.deepEqual(formattingOffences(OFFENDER), ['toFixed']);
  assert.deepEqual(arithmeticOffences(OFFENDER), ['обращение к mark', 'деление на длину среза']);
  assert.deepEqual(formattingOffences("new Intl.NumberFormat('ru-RU'); date.toLocaleDateString();"), ['toLocaleString', 'Intl.']);
  assert.deepEqual(formattingOffences('x.toPrecision(3)'), ['toFixed']);
  for (const [sample, offence] of [
    ['const total = slice.reduce((sum, { mark }) => sum + mark, 0);', 'деструктуризация mark'],
    ['const { mark, count } = rating;', 'деструктуризация mark'],
    ['for (const { mark: value } of rows) sum += value;', 'деструктуризация mark'],
    ["const value = row['mark'];", 'mark по ключу'],
    ['const damage = item.negativeShare * base.gap;', 'формула урона'],
    ['return share * gap;', 'формула урона'],
    ['const damage = base.gap * item.negativeShare;', 'формула урона'],
    ['return share * base?.gap;', 'формула урона'],
    ['const damage = bucket.negativeShare * gap;', 'формула урона'],
    ['const loss = (group.mentions * (group.voc - 5));', 'формула урона'],
    ['const low = slice.filter(({ mark }) => mark <= 4).length;', 'деструктуризация mark'],
    ['const { mark } = item;', 'деструктуризация mark'],
    ['const { mark } = rows[0];', 'деструктуризация mark'],
    ['const { mark } = item?.rating;', 'деструктуризация mark'],
    ['let { mark, count } = get();', 'деструктуризация mark'],
    ['const value = row?.mark;', 'обращение к mark'],
  ]) assert.deepEqual(arithmeticOffences(sample), [offence], sample);
  assert.deepEqual(arithmeticOffences('return weight * base.gap;', 'site/js/blocks/x.js'), ['множитель gap в блоке']);
});

test('AC-26/AC-27 negative control: вызовы ядра, текст и комментарии не нарушают', () => {
  const clean = [
    "import { damageOf } from '../core/verbatim.js';",
    'const damage = damageOf(item.negativeShare, base);',
    "const label = `${formatVoc(voc(slice))} · ${formatRatings(slice.length)}`;",
    "const title = 'Оценка mark и toFixed — в тексте';",
    '/* row.mark / rows.length; value.toFixed(1) */',
    'const marks = distributionForDisplay(slice); const markLabel = labelOf(marks);',
    'function distributionRow({ mark, count, share }) { return `${mark}★`; }',
    'panel.append(mark, body);',
    'function legendRow({ mark, label } = DEFAULTS) { return label; }',
    'const x = index * gap; const width = columns * gap + padding;',
  ].join('\n');
  assert.deepEqual(formattingOffences(clean), []);
  assert.deepEqual(arithmeticOffences(clean), []);
});

function cssFiles(dir) {
  return readdirSync(dir, { recursive: true })
    .filter((file) => file.endsWith('.css'))
    .map((file) => `css/${file.split(sep).join('/')}`)
    .sort();
}

function linkedStylesheets(html) {
  return [...html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<link\b[^>]*>/g)]
    .map(([tag]) => tag)
    .filter((tag) => /\brel=["']?stylesheet\b/.test(tag))
    .map((tag) => tag.match(/\bhref=["']([^"']+)["']/)?.[1]);
}

function stylesheetOffences(html, files) {
  const linked = linkedStylesheets(html);
  const offences = [];
  if (linked[0] !== 'css/tokens.css' || linked[1] !== 'css/shell.css') offences.push('первыми подключаются токены, затем каркас');
  for (const href of new Set(linked)) {
    if (linked.indexOf(href) !== linked.lastIndexOf(href)) offences.push(`подключён дважды: ${href}`);
    if (!files.includes(href)) offences.push(`подключён несуществующий ${href}`);
  }
  for (const file of files) {
    if (!linked.includes(file)) offences.push(`не подключён ${file}`);
  }
  return offences;
}

const STYLE_FILES = cssFiles(fileURLToPath(new URL('site/css/', root)));
const PAGE = read('site/index.html');

test('AC-28 каждый файл стилей подключён страницей ровно один раз: токены, каркас, затем блоки', () => {
  assert.deepEqual(stylesheetOffences(PAGE, STYLE_FILES), []);
});

test('AC-28 positive control: порядок, дубль, устаревшая и закомментированная ссылка, осиротевший файл', () => {
  const insights = '<link rel="stylesheet" href="css/blocks/insights.css">';
  const swapped = PAGE.replace('href="css/tokens.css"', 'href="css/__swap__"').replace('href="css/shell.css"', 'href="css/tokens.css"').replace('href="css/__swap__"', 'href="css/shell.css"');
  assert.deepEqual(stylesheetOffences(swapped, STYLE_FILES), ['первыми подключаются токены, затем каркас']);
  assert.deepEqual(stylesheetOffences(PAGE.replace(insights, `${insights}\n${insights}`), STYLE_FILES), ['подключён дважды: css/blocks/insights.css']);
  assert.deepEqual(
    stylesheetOffences(PAGE.replace(insights, `${insights}\n<link href="css/blocks/old.css" rel="stylesheet" media="all">`), STYLE_FILES),
    ['подключён несуществующий css/blocks/old.css'],
  );
  assert.deepEqual(stylesheetOffences(PAGE.replace(insights, `<!-- ${insights} -->`), STYLE_FILES), ['не подключён css/blocks/insights.css']);
  assert.deepEqual(stylesheetOffences(PAGE, [...STYLE_FILES, 'css/blocks.css']), ['не подключён css/blocks.css']);
});

test('AC-28 файлы стилей ищутся рекурсивно и только .css', () => {
  const dir = mkdtempSync(join(tmpdir(), 'css-files-'));
  mkdirSync(join(dir, 'components'));
  for (const file of ['tokens.css', '.DS_Store', 'components/segmented.css', 'components/notes.md']) writeFileSync(join(dir, file), '');
  assert.deepEqual(cssFiles(dir), ['css/components/segmented.css', 'css/tokens.css']);
  rmSync(dir, { recursive: true });
});

/* J-40: строка «график | календарь» живёт в карточке «Динамика и события» — у неё те же правила колонок */
const ROW_COLUMNS = [...PAGE.matchAll(/<div class="(?:page-row|group-row)">([\s\S]*?)\n {4,6}<\/div>/g)]
  .flatMap(([, row]) => [...row.matchAll(/class="column(?: [\w-]+)*" id="([\w-]+)"/g)].map(([, id]) => id));
const fillsIn = (rows, host) => rows.filter((row) => row.includes(`host: '${host}'`) && /card--fill\b/.test(row)).length;

test('C-06 в каждой колонке строки остаток высоты забирает ровно одна карточка card--fill', () => {
  /* J-?: антидрайверы — своей карточкой под строкой «график | календарь», в строке две колонки */
  /* J-49, J-?: антидрайверы — под графиком в левой стопке; высоту стопки задаёт содержимое, растягивать нечего */
  assert.deepEqual(ROW_COLUMNS, ['main', 'drivers', 'rail-main']);
  for (const host of ROW_COLUMNS) assert.equal(fillsIn(REGISTRY_ROWS, host), host === 'drivers' ? 0 : 1, host);
});

test('C-06 positive control: колонка без card--fill и с двумя card--fill обязаны быть пойманы', () => {
  const rows = ["{ id: 'a', host: 'main', modifier: 'card--a card--fill' },", "{ id: 'b', host: 'main', modifier: 'card--b card--fill' },"];
  assert.equal(fillsIn(rows, 'main'), 2);
  assert.equal(fillsIn(rows, 'rail-main'), 0);
});

const BLOCK_STYLES = readdirSync(fileURLToPath(new URL('site/css/blocks/', root))).map((file) => [file, read(`site/css/blocks/${file}`)]);

/* Растягивает карточку только каркас по card--fill: flex у самой карточки в стилях блока обходит «одну на колонку» */
const subjectIsCard = (part) => /\.card(--[\w-]+)?(?![\w-])/.test(part.replace(/:[\w-]+(\([^)]*\))?/g, '').trim().split(/\s*[\s>+~]\s*/).pop());
const cardGrowth = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter(([, selector, body]) => selector.split(',').some(subjectIsCard) && /(^|[;\s])(flex(-grow|-basis)?|height)\s*:/.test(body))
  .map(([, selector]) => selector.trim());

test('C-06 стили блоков не растягивают карточку в обход card--fill', () => {
  for (const [file, css] of BLOCK_STYLES) assert.deepEqual(cardGrowth(css), [], file);
});

test('C-06 positive control: flex-grow и flex у карточки ловятся, у её тела — нет', () => {
  assert.deepEqual(cardGrowth('.card--verbatim { flex-grow: 1; } .x, section.card--a { gap: 0; flex: 1 1 auto; }'), ['.card--verbatim', '.x, section.card--a']);
  assert.deepEqual(cardGrowth('.card--x:not(.is-expanded) { flex: 1; } .card--x.is-expanded { flex-basis: 0; } main .card--y { height: 100%; }'), ['.card--x:not(.is-expanded)', '.card--x.is-expanded', 'main .card--y']);
  assert.deepEqual(cardGrowth('.card--dynamics .card__body { flex: 1 1 auto; } .card--a { flex-direction: column; } .verbatim-card { height: 1px; } .card--a:hover .x { flex: 1; }'), []);
});

/* Прозрачный текст без обрезки фона по нему — прямоугольник градиента вместо цифр, а пустой слот marker сдвигает каждый заголовок */
const ruleBody = (css, selector) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel]) => sel.trim() === selector).map(([, , body]) => body).join(';');
const outsideSupports = (css) => css.replace(/@supports[^{]*\{(?:[^{}]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\})*[^{}]*\}/g, '');
const transparentTextIsClipped = (css) => {
  assert.doesNotMatch(ruleBody(outsideSupports(css), '.metric__value--big'), /color:\s*transparent/, 'без @supports прозрачный текст остаётся прозрачным и там, где обрезки нет');
  const body = ruleBody(css, '.metric__value--big');
  if (/color:\s*transparent/.test(body)) assert.match(body, /(^|[;\s])background-clip:\s*text/);
  assert.match(body, /-webkit-background-clip:\s*text/);
  assert.match(css, /@supports \(background-clip: text\) or \(-webkit-background-clip: text\)/);
};
const emptyMarkerCollapses = (css) => assert.match(ruleBody(css, '.card__marker:empty'), /display:\s*none/);
const METRICS_CSS = read('site/css/blocks/metrics.css');
const SHELL_CSS = read('site/css/shell.css');

test('E-02 градиент значения: прозрачный текст только с обрезкой фона по тексту и под @supports', () => {
  transparentTextIsClipped(METRICS_CSS);
});

test('E-04 пустой слот marker не занимает места в шапке', () => {
  emptyMarkerCollapses(SHELL_CSS);
});

test('E-02/E-04 positive control: снятая обрезка и пустой marker без display: none ловятся', () => {
  assert.throws(() => transparentTextIsClipped(METRICS_CSS.replace(/\s*(-webkit-)?background-clip:\s*text;/g, '')));
  assert.throws(() => transparentTextIsClipped(`${METRICS_CSS}\n.metric__value--big { color: transparent; background: var(--value-gradient); background-clip: text; -webkit-background-clip: text; }`));
  assert.throws(() => emptyMarkerCollapses(SHELL_CSS.replace(/\.card__marker:empty\s*\{[^}]*\}/, '')));
});
