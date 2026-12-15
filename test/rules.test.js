/* Правила исходников одной таблицей — docs/architecture.md#правила-исходников */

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
    .map(([, file, name, reason]) => [`site/js/${file}#${name}`, [1, reason]]));
}

/** Имена из списка объявления `a = 1, { b } = x`: всё слева от `=` в каждой части верхнего уровня. */
function declaredNames(list) {
  const parts = [''];
  let depth = 0;
  for (const char of list) {
    depth += '{(['.includes(char) ? 1 : '})]'.includes(char) ? -1 : 0;
    if (char === ',' && depth === 0) parts.push(''); else parts[parts.length - 1] += char;
  }
  return parts.flatMap((part) => [...part.split(/=(?!=)/)[0].matchAll(/[\w$]+/g)].map(([name]) => name));
}

const COUNTED_NOUN = 'оцен|звёзд|звезд|отзыв|комментари|дн(?:ей|я)(?![а-яё])|день|клиент|упоминани|жалоб|строк|проблем|событи|инцидент|операци';
const COLOUR = /#[0-9a-fA-F]{3,8}(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/;
const STYLE_FILES = ['site/**/*.css', 'site/*.html'];
/* Страница архитектуры берёт только tokens.css: глобальных цифр и кольца shell.css на ней нет, свои — не копия */
const SHELL_LESS_PAGE = 'site/architecture.html';
/* Класс блока, который стиль компонента только находит (`.insights .tone--…`) или ставит контейнеру блока (`side-toggle-host`) */
const COMPONENT_HOSTS = new Set(['insights', 'verbatim-table', 'group-row', 'side-toggle-host']);
/* Корни компонентов — первый класс правил css/components/: правило блока с таким корнем — копия или перекрытие компонента */
const COMPONENT_CLASSES = [...new Set(repoFiles('site/css/components').filter((path) => path.endsWith('.css'))
  .flatMap((path) => [...cssOnly(readRepo(path)).matchAll(/(?:^|[{},])\s*\.([a-z][\w-]*)/g)].map(([, name]) => name.split(/__|--/)[0])))]
  .filter((root) => !COMPONENT_HOSTS.has(root))
  .sort((a, b) => b.length - a.length)
  .join('|');

const RULES = [
  {
    id: 'html-sink',
    doc: 'docs/architecture.md#правила-исходников',
    files: ['site/js/**/*.js'],
    text: 'code',
    forbidden: /\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/,
    allow: {},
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
    files: ['tools/**/*.{py,mjs,js}', 'app/**/*.{py,mjs,js}', 'site/js/**/*.js'],
    text: 'raw',
    forbidden: /anthropic|claude/i,
    allow: { 'tools/test_local_start.py': [1, 'проверяет, что провайдера нет в коде запуска'] },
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
    allow: { 'site/css/shell.css': [4, 'маска рамки свечения по плану: `#000` — альфа-канал маски, не цвет'] },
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
    id: 'label-halo-paint-order',
    doc: 'docs/architecture.md#правила-исходников',
    files: STYLE_FILES,
    text: 'css',
    forbidden: /paint-order\s*:\s*stroke/,
    allow: {
      'site/css/blocks/dynamics.css': [2, 'подпись экстремума — ореол 3 px не заходит на соседний знак; кольцо события — фигура, не текст'],
      'site/css/blocks/rating-path.css': [1, 'подпись узла: ореол 3 px не заходит на соседний знак'],
    },
    bad: '.chart__label { stroke: var(--label-halo-color); stroke-width: 6px; paint-order: stroke; letter-spacing: var(--tracking-axis); }',
    good: '.chart__halo { fill: var(--label-halo-color); stroke: var(--label-halo-color); stroke-width: 6px; }',
  },
  {
    id: 'raw-px',
    doc: 'docs/ui-system.md#1-базовые-значения',
    files: STYLE_FILES,
    except: ['site/css/tokens.css'],
    text: 'css',
    forbidden: /(?<![\w-])(?:scroll-|grid-)?(?:padding|margin|gap|row-gap|column-gap|border-radius|border-[\w-]+-radius)[\w-]*\s*:[^;{}]*?(?<![\w.-])-?(?:[1-9]\d*(?:\.\d+)?|0?\.\d+)px/,
    allow: {
      'site/css/blocks/antidrivers.css': [1, 'ячейка heatmap: `padding: 1px` — волосяной зазор между ячейками, не шаг сетки'],
      'site/css/shell.css': [1, '.visually-hidden: `margin: -1px` — стандартный приём скрытия для screen reader'],
    },
    bad: '.x { padding: 14px 16px; } .y { border-top-left-radius: 6px; } .z { grid-gap: 8px; }',
    good: '.x { padding: var(--space-3); margin: 0; scroll-padding-top: var(--header-height, 0px); width: 12px; }',
  },
  {
    id: 'fixed-background',
    doc: 'docs/ui-shell.md#скорость',
    files: STYLE_FILES,
    text: 'css',
    forbidden: /(?<![\w-])(?:background(?:-attachment)?|--ambient-attachment)\s*:[^;{}]*(?<![\w./-])fixed(?![\w./-])/,
    allow: { 'site/css/shell.css': [1, 'стекло шапки до первого выравнивания header-ambient.js: тот же вид, перерисовка только до запуска JS'] },
    bad: '#header::before { background: var(--page-ambient), var(--header-fill); background-attachment: fixed; } .x { --ambient-attachment: fixed; }',
    good: 'body::before { position: fixed; background: var(--page-ambient), var(--color-bg); } .x { background: var(--fixed-tone); } .y { background: url(icons/fixed.svg); }',
  },
  {
    id: 'tabular-nums-copy',
    doc: 'docs/ui-library.md#общие-классы-каркаса',
    files: STYLE_FILES,
    except: ['site/css/shell.css', SHELL_LESS_PAGE],
    text: 'css',
    forbidden: /(?<![\w-])font-variant-numeric\s*:|(?<![\w-])font-variant\s*:[^;{}]*tabular-nums|(?<![\w-])font-feature-settings\s*:[^;{}]*tnum/,
    allow: {},
    bad: '.digest-table td { font-variant-numeric: tabular-nums; } .a { font-variant: small-caps tabular-nums; } .b { font-feature-settings: "tnum" 1; }',
    good: '.digest-table td { font: var(--type-caption); text-align: end; } .a { font-variant: small-caps; } .b { font-feature-settings: "ss01"; }',
  },
  {
    id: 'tabular-nums-script',
    doc: 'docs/ui-library.md#общие-классы-каркаса',
    files: ['site/js/**/*.js'],
    text: 'code',
    forbidden: /\bfont(?:VariantNumeric|FeatureSettings)\b|['"`]font-(?:variant-numeric|feature-settings)['"`]|font-variant[^'"`;]*tabular-nums/,
    allow: {},
    bad: "cell.style.fontVariantNumeric = 'tabular-nums'; row.style.setProperty('font-variant-numeric', 'tabular-nums');",
    good: "cell.style.textAlign = 'end'; cell.className = 'digest-table__value';",
  },
  {
    id: 'focus-ring-copy',
    doc: 'docs/ui-library.md#общие-классы-каркаса',
    files: STYLE_FILES,
    except: ['site/css/shell.css', SHELL_LESS_PAGE],
    text: 'css',
    forbidden: /(?<![\w-])outline(?:-width|-style)?\s*:(?!\s*(?:none|0(?:px)?)\s*(?:!important\s*)?(?:;|}|$))/,
    allow: {},
    bad: '.verbatim-feed__item:focus-visible { outline: var(--focus-ring) solid var(--color-text-strong); } .a:focus-visible { outline: 2px solid var(--color-text-strong); } .b:focus-visible { outline-width: 3px; }',
    good: '.cell:focus-visible { box-shadow: 0 0 0 var(--focus-ring) var(--cell-ring); } .pick:focus-visible { outline-offset: -2px; } .bad:focus-visible { outline-color: var(--color-negative-ink); } svg .node { outline: none; }',
  },
  {
    id: 'focus-ring-off',
    doc: 'docs/ui-library.md#общие-классы-каркаса',
    files: STYLE_FILES,
    text: 'css',
    forbidden: /(?<![\w-])outline(?:-width|-style)?\s*:\s*(?:none|0(?:px)?)(?![\w.-])/,
    allow: {
      'site/css/components/hover-row.css': [1, 'строка списка: фокус — рамка и подложка строки, как наведение (visual-style §7)'],
      'site/css/blocks/dynamics.css': [1, 'точка графика — SVG: фокус — обводка `stroke`, кольцо вокруг рамки элемента не совпадает с фигурой'],
      'site/css/components/chart-timeline.css': [1, 'ручка таймлайна — SVG: фокус — обводка `stroke`, как у точки графика'],
      'site/architecture.html': [1, 'узлы и связи схемы — SVG без фокуса с клавиатуры: снимается рамка браузера при клике'],
    },
    bad: '.verbatim-search__input:focus-visible { outline: none; } .a:focus { outline: 0; } .b:focus-visible { outline-width: 0; } .c:focus-visible { outline-style: none; } .digest-x { outline: none; }',
    good: '.x:focus-visible { border-color: var(--color-border-strong); } .z:focus-visible { outline-offset: 0; } .w:focus-within { outline-color: red; }',
  },
  {
    id: 'column-bars-copy',
    doc: 'docs/ui-library.md#индикаторы',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/column-bars.js'],
    text: 'code',
    forbidden: /(?<![\w.\/-])column-bars(?:(?:__|--)[\w-]+)?(?![\w.-])/,
    allow: {},
    bad: "const chart = element('div', 'column-bars'); column.append(element('span', 'column-bars__value', text), element('span', 'column-bars__bar'));",
    good: "wrap.append(columnBars(values, { tone, label, axis, title })); trend.querySelector('.column-bars'); element('div', 'digest-bars');",
  },
  {
    id: 'sort-button-copy',
    doc: 'docs/ui-library.md#выбор-и-ввод',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/sort-button.js'],
    text: 'code',
    forbidden: /(?<![\w.\/-])sort-button(?:(?:__|--)[\w-]+)?(?![\w.-])|\?\s*['"`]triangle-(?:up|down)['"`]\s*:\s*['"`]triangle-(?:up|down)['"`]/,
    allow: {},
    bad: "const button = element('button', 'sort-button'); button.append(icon(asc ? 'triangle-up' : 'triangle-down', 'head__direction'));",
    good: "cell.append(sortButton({ label, name, direction, next, onSort })); table.querySelector('.problem-table [aria-sort] .sort-button'); icon('triangle-down', 'delta__icon');",
  },
  {
    id: 'selection-chip-copy',
    doc: 'docs/ui-library.md#выбор-и-ввод',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/focus-chip.js'],
    text: 'code',
    forbidden: /(?<![\w.\/-])focus-chip(?:(?:__|--)[\w-]+)?(?![\w.-])/,
    allow: {},
    bad: "const reset = element('button', 'focus-chip'); reset.append(element('span', 'focus-chip__value', n)); element('button', 'focus-chip--compact'); element('button', 'x focus-chip');",
    good: "import { selectionChip } from '../components/focus-chip.js'; return selectionChip({ caption: 'Дни', value: formatCount(n), label, title, onClear }); host.querySelector('.focus-chip'); element('ul', 'focus-chip-list');",
  },
  {
    id: 'search-field-input-copy',
    doc: 'docs/ui-library.md#выбор-и-ввод',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/search-field.js'],
    text: 'code',
    forbidden: /\.type\s*=\s*['"`]search['"`]|setAttribute\(\s*['"`]type['"`]\s*,\s*['"`]search['"`]/,
    allow: {},
    bad: "const input = element('input', 'digest-search'); input.type = 'search'; other.setAttribute('type', 'search');",
    good: "const { field, input } = searchField({ className: 'digest-search', inputClass: 'digest-search__input', label, placeholder, onInput });",
  },
  {
    id: 'slider-copy',
    doc: 'docs/ui-library.md#выбор-и-ввод',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/slider.js'],
    text: 'code',
    forbidden: /\.type\s*=\s*['"`]range['"`]|setAttribute\(\s*['"`]type['"`]\s*,\s*['"`]range['"`]/,
    allow: {},
    bad: "const input = element('input', 'threshold'); input.type = 'range'; other.setAttribute('type', 'range');",
    good: "const { field, setValue } = slider({ label, min, max, step, value, format, onInput, onChange });",
  },
  {
    id: 'search-field-style-copy',
    doc: 'docs/ui-library.md#выбор-и-ввод',
    files: STYLE_FILES,
    except: ['site/css/components/search-field.css'],
    text: 'css',
    forbidden: /search[\w-]*::placeholder|\[type=['"]?search|\{(?=[^}]*border-radius:\s*var\(--radius-pill\))(?=[^}]*box-shadow:[^;}]*var\(--shadow-inset\))(?=[^}]*background:[^;}]*var\(--control-surface\))[^}]*\}/,
    allow: {},
    bad: '.digest-search__input::placeholder { color: var(--color-text-tertiary); } input[type="search"] { height: 29px; } .digest-filter { height: var(--control-height); border-radius: var(--radius-pill); background: var(--control-surface); box-shadow: var(--shadow-inset); }',
    good: '.digest-search { width: min(394px, 40%); } .feedback__text::placeholder { color: var(--color-text-tertiary); } .badge { border-radius: var(--radius-pill); background: var(--ai-badge-surface); box-shadow: var(--shadow-inset); }',
  },
  {
    id: 'row-hover-copy',
    doc: 'docs/ui-library.md#общие-классы-каркаса',
    files: STYLE_FILES,
    except: ['site/css/components/hover-row.css', 'site/css/tokens.css'],
    text: 'css',
    forbidden: /var\(--row-hover\)/,
    allow: {
      'site/css/blocks/verbatim.css': [1, 'строка таблицы детализации: подложка у ячеек `td`, рамки у строки таблицы нет'],
      'site/css/components/segmented.css': [1, 'таб под указателем — подложка внутри переключателя, не строка списка'],
    },
    bad: '.digest-row:hover, .digest-row:focus-visible { border-color: var(--color-border-strong); background: var(--row-hover); }',
    good: ".digest-row { display: grid; } .digest-row[aria-pressed='true'] { background: var(--row-selected); }",
  },
  {
    id: 'glass-bar-copy',
    doc: 'docs/ui-library.md#общие-классы-каркаса',
    files: ['site/css/blocks/*.css'],
    text: 'css',
    forbidden: /(?<![\w-])(?:width|height):\s*var\(--(?:status-dot-size|glass-bar-height)\)/,
    allow: {
      'site/css/blocks/feature-rollouts.css': [1, 'план — пунктирная пилюля той же высоты, а не стеклянная полоска'],
    },
    bad: '.rollout-gap__point { width: var(--status-dot-size); } .feature-gantt__bar { height: var(--glass-bar-height); }',
    good: '.feature-gantt { --feature-gantt-bar: var(--glass-bar-height); } .rollout-gap__point--outside { width: calc(var(--status-dot-size) + var(--space-2)); }',
  },
  {
    id: 'funnel-flow-copy',
    doc: 'docs/ui-library.md#индикаторы',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/funnel-flow.js'],
    text: 'code',
    forbidden: /(?<![\w.\/-])funnel(?:-(?:flow|chip|summary|step)(?:(?:__|--)[\w-]+)?|(?:__|--)[\w-]+)(?![\w.-])/,
    allow: {},
    bad: "const chip = element('span', 'funnel-chip inverse-card'); svgNode('path', 'funnel-flow__core'); element('li', 'funnel-step'); element('ol', 'funnel__steps');",
    good: "import { funnelFlow, funnelLayout } from '../components/funnel-flow.js'; funnelLayout({ flow: funnelFlow(heights, columns, { id: 'call-funnel-flow', className: 'call-funnel__flow' }), steps, className: 'call-funnel' });",
  },
  {
    id: 'notice-bar-copy',
    doc: 'docs/ui-library.md#служебная-строка',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/notice-bar.js'],
    text: 'code',
    forbidden: /(?<![\w.\/-])notice-bar(?:(?:__|--)[\w-]+)?(?![\w.-])|['"`]app-update__[\w-]+|element\(\s*['"`]\w+['"`]\s*,\s*['"`]app-update['"`]/,
    allow: {},
    bad: "const item = element('div', 'app-update'); item.append(element('span', 'notice-bar__text')); element('div', 'x notice-bar');",
    good: "import { noticeBar } from '../components/notice-bar.js'; const { item, text, button } = noticeBar({ action: 'data-notice' }); install.dataset.action = 'app-update';",
  },
  {
    id: 'paging-label-copy',
    doc: 'docs/ui-library.md#выбор-и-ввод',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/paging.js'],
    text: 'code',
    forbidden: /['"`]Показать ещё(?:[\s ]+(?:\d[\d\s ]*|\$\{\s*(?:formatCount\([^{}]*\)|[\w$.]*(?:count|length|rest|left)[\w$.]*)\s*\}))?['"`]/i,
    allow: {},
    bad: "const more = element('button', 'heatmap-more', 'Показать ещё'); element('button', 'x', 'Показать ещё 10'); element('button', 'y', `Показать ещё ${formatCount(rest)}`); element('button', 'z', `Показать ещё ${left.length}`);",
    good: "buttons.append(...pagingButtons({ shown, total, page, moreClass: 'heatmap-more', moreLabel: `Показать ещё ${unit}`, onMore })); element('button', 'x', 'Скрыть');",
  },
  {
    id: 'paging-style-copy',
    doc: 'docs/ui-library.md#выбор-и-ввод',
    files: STYLE_FILES,
    except: ['site/css/components/paging.css'],
    text: 'css',
    forbidden: /(?<![\w-])\.[a-z][\w-]*(?:__|-)(?:more|collapse)(?![\w-])[^{}]*\{/,
    allow: {
      'site/css/shell.css': [2, 'кнопка «Ещё» фильтров шапки раскрывает список фильтров, а не порцию строк'],
    },
    bad: '.heatmap-more, .heatmap-collapse { height: var(--control-height); } .verbatim-detail__more:hover { color: red; }',
    good: '.heatmap-pagination__actions { display: flex; } .verbatim-feed--collapsed { display: none; } .heatmap-more-note { margin: 0; }',
  },
  {
    id: 'component-style-in-block',
    doc: 'docs/ui-library.md#правила',
    files: ['site/css/blocks/*.css'],
    text: 'css',
    forbidden: new RegExp(`(?:^|[,{}])\\s*(?:(?:[a-z][\\w-]*|:(?:is|where)\\()(?:\\[[^\\]]*\\])?\\s*[>+~]?\\s*)*\\.(?:${COMPONENT_CLASSES})(?:(?:__|--)[\\w-]+)?(?![\\w-])[^{};]*\\{`, 'm'),
    allow: {},
    bad: '.summary-tooltip__title { font: var(--type-caption-strong); } .delta--no-arrow .delta__arrow { visibility: hidden; } .x {} .chart-timeline__handle:focus-visible { stroke-width: 2; } td .heatmap-cell { background: red; } button.heatmap-cell { border: 0; } :is(.badge) { color: red; }',
    good: '.verbatim-problems > .side-toggle { flex: none; } .conversion__value > .value-empty { color: inherit; } .side-toggle-host--collapsed.verbatim-problems { gap: 0; } .heatmap td .heatmap-cell { width: auto; }',
  },
  {
    id: 'popover-panel-copy',
    doc: 'docs/ui-library.md#графики-прокрутка-подсказки',
    files: ['site/js/**/*.js'],
    except: ['site/js/ui/popover.js'],
    text: 'code',
    forbidden: /(?<![\w.\/-])control-popover(?:--end)?(?![\w.-])|['"`]control-popover__title['"`]/,
    allow: {
      'site/js/shell/feedback.js': [1, 'обратная связь — диалог по центру окна, а не окно у контрола: заголовок общий, панель своя'],
    },
    bad: "const panel = element('div', 'control-popover glass data-import'); panel.append(element('h2', 'control-popover__title', 'Обновить данные')); element('div', 'x control-popover--end');",
    good: "const panel = popoverPanel({ id, title: 'Период', className: 'control-popover--period', align: 'end' }); document.querySelector('.control-popover:not([hidden])'); panel.append(element('div', 'control-popover__actions'));",
  },
  {
    id: 'status-panel-copy',
    doc: 'docs/ui-library.md#каркас-карточки',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/status-panel.js'],
    text: 'code',
    forbidden: /['"`]state__(?:title|detail)['"`]|element\(\s*['"`](?:p|td)['"`],\s*['"`][\w-]*__(?:none|empty)['"`]|element\(\s*['"`]p['"`],\s*['"`](?:role-card__none|summary-note)['"`]/,
    allow: {},
    bad: "element('p', 'summary-note', conclusion.delta === null ? a : b); element('p', 'summary-note', text); element('p', 'role-card__none', 'Нет оценок за месяц'); const cell = element('td', 'verbatim-table__empty', text); notice.className = 'state__title'; element('p', 'state__detail', text);",
    good: "element('p', 'hint', 'Нет — значит нет'); statusPanel('role-card__none', { title: 'Нет оценок за месяц', look: 'quiet' }); body.append(emptyTableRow(columns.length, text, 'verbatim-table__empty')); wrap.append(stateText('title', text)); element('div', 'state__skeleton'); title.colSpan = months.length + 1;",
  },
  {
    id: 'side-toggle-host-copy',
    doc: 'docs/ui-library.md#выбор-и-ввод',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/side-toggle.js'],
    text: 'code',
    forbidden: /(?<![\w.\/-])side-toggle-host--collapsed(?![\w-])/,
    allow: {},
    bad: "row.classList.toggle('side-toggle-host--collapsed', eventsHidden); content.classList.add('side-toggle-host--collapsed');",
    good: "sideToggle({ label: 'События', controls: 'rail-main', host: row, panel, hostClass: 'group-row--no-rail', isHidden, onToggle }); row.classList.toggle('group-row--no-rail', hidden);",
  },
  {
    id: 'legend-marker-copy',
    doc: 'docs/ui-library.md#индикаторы',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/legend.js'],
    text: 'code',
    forbidden: /(?<![\w.\/-])legend-(?:item|list)(?:(?:__|--)[\w-]+)?(?![\w.-])|(?<=['"`\s])[\w-]+__swatch(?![\w-])/,
    allow: {},
    bad: "const swatch = element('span', `plan-days__swatch plan-days__swatch--${status}`); element('span', 'chip plan-days__swatch'); element('span', 'legend-item__dot tone--negative'); element('div', 'legend-list');",
    good: "item.append(legendMarker('negative', 'dot', { large: true })); legendList([legendItem('VOC', 'neutral', 'line')], 'chart-legend'); import { legendItem } from '../components/legend.js'; element('span', `plan-days ${status}__swatch-note`); const { swatch } = marker;",
  },
  {
    id: 'value-delta-copy',
    doc: 'docs/ui-library.md#индикаторы',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/value-delta.js'],
    text: 'code',
    forbidden: /\bfigureNode\b|(?<![\w-])metric__figure(?![\w-])|['"`]value-delta(?:__[\w-]+|--[\w-]+)?['"`]/,
    allow: {},
    bad: "const figure = element('span', 'metric__figure'); figure.append(valueNode(text), lead); main.append(figureNode(vocText(voc), leadNode(delta))); element('span', 'value-delta');",
    good: "main.append(pairNode(vocText(voc), leadNode(delta), 'metric__value--big', { wrap: true })); figure.append(valueDelta(valueNode(text), lead, { wrap: true })); import { valueDelta } from '../components/value-delta.js';",
  },
  {
    id: 'empty-value-copy',
    doc: 'docs/ui-library.md#каркас-карточки',
    files: ['site/js/blocks/*.js', 'site/js/shell/*.js'],
    text: 'code',
    forbidden: /['"`]—['"`]/,
    allow: {
      'site/js/blocks/digest.js': [2, 'vocText и percent дают текст подсказок, подписей и имён строк; ячейка без значения — emptyValue'],
      'site/js/blocks/verbatim-table.js': [1, 'NONE — признак «нет значения» для копирования отзыва; ячейка его не пишет, а ставит emptyValue'],
      'site/js/blocks/verbatim-cards.js': [1, '«было —» — часть строки текста под числом жалоб, не отдельная ячейка'],
      'site/js/shell/feedback.js': [1, 'текст письма обратной связи, не разметка'],
    },
    bad: "const NONE = '—'; cell.textContent = row.os ?? '—'; element('td', null, share === null ? \"—\" : percent(share));",
    good: "cell.append(emptyValue()); shareCell.append(share === null ? emptyValue() : percent(share)); element('p', null, `${from} — ${to}`); const value = 'VOC —';",
  },
  {
    id: 'segmented-caption-copy',
    doc: 'docs/ui-library.md#выбор-и-ввод',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/segmented.js'],
    text: 'code',
    forbidden: /append\((?:[^;]*?,)?\s*(?:element\(\s*['"`]span['"`][^;]*?|caption|label)\s*,\s*segmented\(|append\(\s*element\(\s*['"`]span['"`][^;]*?\)\s*,\s*\w*[Tt]abs\s*\)|(?<![\w-])(?:channel-switch|heatmap-mode|problem-order)__label(?![\w-])/,
    allow: {},
    bad: "wrap.append(caption, segmented({ label: 'Канал' })); control.append(element('span', 'problem-order__label', ORDER_LABEL), segmented({ label })); highlight.append(element('span', 'heatmap-mode__label', 'Цвет:'), tabs); field.append(element('span', 'os-switch__hint', 'ОС:'), osTabs);",
    good: "return segmented({ label: 'Канал', caption: 'Канал', options, selected, onSelect }); toolbar.append(cutTabs, segmented({ label, options })); head.append(title, segmented({ label }));",
  },
  {
    id: 'h-scroll-style-copy',
    doc: 'docs/ui-library.md#графики-прокрутка-подсказки',
    files: ['site/css/blocks/*.css'],
    text: 'css',
    forbidden: /(?<![\w-])overflow-x\s*:\s*(?:auto|scroll)|(?<![\w-])overflow\s*:\s*(?:auto|scroll)\s+\w|--h-scroll-mask/,
    allow: {},
    bad: '.a { overflow: auto hidden; } .problem-table-scroll { max-width: 100%; overflow-x: auto; } .x[data-fade-end] { mask-image: var(--h-scroll-mask-end); } .y { overflow-x: scroll; }',
    good: '.list { overflow: auto; } .verbatim-problems { overflow-x: clip; } .heatmap-frame:has(> .heatmap-scroll[data-fade-end]) { inset: 0; } .z { overflow: hidden; }',
  },
  {
    id: 'h-scroll-state-copy',
    doc: 'docs/ui-library.md#графики-прокрутка-подсказки',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/h-scroll.js'],
    text: 'code',
    forbidden: /\.scrollLeft\s*[-+]?=(?!=)|\.scroll(?:To|By)(?:\?\.)?\(\s*\{[^}]*\bleft\b|\.scroll(?:To|By)(?:\?\.)?\(\s*(?!0\s*,)[^)\s{]|\.dataset\.fade(?:Start|End)\s*=(?!=)|['"`]data-fade-(?:start|end)['"`]/,
    allow: {
      'site/js/components/copy-button.js': [1, 'копирование через скрытое поле возвращает прокрутку окна, а не области hScroll'],
      'site/js/blocks/verbatim-cards.js': [1, 'выбор периода в «Топ проблем» плавно прокручивает таблицу к его первой колонке — переход, не сохранение прокрутки через перерисовку'],
    },
    bad: "scroll.scrollLeft += 40; track.setAttribute('data-fade-end', 'true'); if (scroll) scroll.scrollLeft = scrollLeft; track.dataset.fadeEnd = String(end); scroll.dataset.fadeStart = 'true'; scroll.scrollTo({ left: 0 }); scroll.scrollTo?.({ top: 0, left }); scroll.scrollBy(40, 0); scroll.scrollTo(left, 0);",
    good: "const restoreScroll = rememberScroll(block.element, '.heatmap-scroll'); render(); restoreScroll(); markEdges(scroll); const left = scroll.scrollLeft; if (scroll.scrollLeft === 0) list.scrollTo(0, 0); view.scrollBy(0, shift); globalThis.scrollTo?.({ top: 0 }); if (!view?.scrollBy) return;",
  },
  {
    id: 'role-avatar-copy',
    doc: 'docs/ui-library.md#индикаторы',
    files: ['site/js/**/*.js', 'site/css/**/*.css'],
    except: ['site/js/components/role-avatar.js', 'site/css/components/role-avatar.css'],
    text: 'code',
    forbidden: /img\/roles\/|(?<![\w.\/-])role-avatar(?:__|--)[\w-]*|\.role-avatar(?![\w-]|\.js|\.css)/,
    bad: "const src = 'img/roles/buhgalter.webp'; .x .role-avatar__image { border-radius: 0; }",
    good: "import { roleAvatar } from '../components/role-avatar.js'; .x { --role-avatar-size: 20px; }",
    allow: {},
  },
  {
    id: 'pointer-glow-copy',
    doc: 'docs/ui-library.md#каркас-карточки',
    files: ['site/js/**/*.js', 'site/css/**/*.css'],
    except: ['site/js/components/pointer-glow.js', 'site/css/components/pointer-glow.css'],
    text: 'code',
    forbidden: /(?<![\w.\/-])pointer-glow(?![\w.-])|(?<![\w.\/-])pointer-glow--|\.pointer-glow(?:-host)?(?![\w-]|\.js|\.css)|['"`]--pointer-(?:glow|lean)-[xy]/,
    bad: "element('span', 'pointer-glow'); .card--x .pointer-glow { opacity: 1; } layer.style.setProperty('--pointer-glow-x', x); card.style.setProperty('--pointer-lean-y', y);",
    good: "import { pointerGlow } from './components/pointer-glow.js'; const modifier = 'card--role pointer-lean-host pointer-lean-host--corner'; .x { --pointer-lean-reach: 32px; background-position: calc(var(--pointer-lean-x, 0px) * 1) 0; }",
    allow: {},
  },
  {
    id: 'emotion-icon-copy',
    doc: 'docs/ui-library.md#индикаторы',
    files: ['site/js/**/*.js', 'site/css/**/*.css'],
    except: ['site/js/components/emotion-icon.js', 'site/css/components/emotion-icon.css', 'site/css/tokens.css'],
    text: 'code',
    forbidden: /(?<![\w.\/-])emotion-icon(?:__|--)[\w-]*|\.emotion-icon(?![\w-]|\.js|\.css)|var\(--emotion-(?!marked-tone)[\w-]+/,
    bad: "element('span', 'emotion-icon--anger'); .x { color: var(--emotion-anger); }",
    good: "import { emotionIcon } from '../components/emotion-icon.js'; .x { opacity: var(--emotion-marked-tone); }",
    allow: {},
  },
  {
    id: 'heat-cell-copy',
    doc: 'docs/ui-library.md#индикаторы',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/heat-cell.js'],
    text: 'code',
    forbidden: /(?<![\w.\/-])heatmap-cell(?:--[\w-]+)?(?![\w.-])|['"`]--heat-strength['"`]/,
    allow: {
      'site/js/blocks/antidrivers.js': [1, 'после прокрутки карта узнаёт ячейку в фокусе по классу — чтение, не сборка'],
    },
    bad: "const pill = element('span', 'heatmap-cell tone-pill heatmap-cell--bad digest-pill'); pill.style.setProperty('--heat-strength', '40%');",
    good: "const pill = heatCell({ tone: 'bad', strength: 0.4, className: 'digest-pill', content: element('span', 'heatmap-cell__value', text) }); table.querySelector('.heatmap-cell');",
  },
  {
    id: 'chart-tooltip-copy',
    doc: 'docs/ui-library.md#графики-прокрутка-подсказки',
    files: ['site/js/**/*.js'],
    except: ['site/js/components/chart-tooltip.js'],
    text: 'code',
    forbidden: /--tooltip-[xy]\b|(?<![\w.\/-])(?:chart|heatmap)-tooltip(?:--[\w-]+)?(?![\w.-])/,
    allow: {},
    bad: "const tooltip = element('div', 'heatmap-tooltip glass'); tooltip.style.setProperty('--tooltip-x', `${x}px`); tooltip.classList.toggle('chart-tooltip--left', wide);",
    good: "import { chartTooltip } from '../components/chart-tooltip.js'; const tip = chartTooltip({ centered: true }); element('span', 'chart-tooltip__hint', text);",
  },
  {
    id: 'chart-tooltip-style-copy',
    doc: 'docs/ui-library.md#графики-прокрутка-подсказки',
    files: STYLE_FILES,
    except: ['site/css/components/chart-tooltip.css'],
    text: 'css',
    forbidden: /var\(\s*--tooltip-[xy]\s*\)|(?<![\w-])\.(?:chart|heatmap)-tooltip(?:--[\w-]+)?(?![\w-])[^{};]*\{/,
    allow: {},
    bad: '.heatmap-tooltip { inset-inline-start: var(--tooltip-x); } .card .chart-tooltip--left { transform: none; }',
    good: '.chart-timeline__tip { white-space: nowrap; } .chart-tooltip__hint { color: inherit; }',
  },
  {
    id: 'plural',
    doc: 'docs/ui-texts.md#9-числа-даты-единицы',
    files: ['site/js/**/*.js'],
    text: 'code',
    forbidden: new RegExp(`\\$\\{\\s*(?:formatCount\\([^{}]*\\)|[\\w$]+(?:\\.[\\w$]+)*)\\s*\\}(?:\\s|\\u00a0)*(?:${COUNTED_NOUN})`, 'u'),
    allow: {
      'site/js/blocks/metric-card.js': [1, 'порог малой выборки: «Меньше N оценок» — после «меньше» родительный множественного верен при любом N'],
      'site/js/blocks/verbatim-cards.js': [2, 'пороги-константы «меньше N жалоб», «от N жалоб»: форма верна для текущих значений FEW_COMPLAINTS и PEAK_RULE'],
      'site/js/core/methodology.js': [3, 'пороги «меньше N оценок» в «Как считается» — как в карточке метрики'],
    },
    bad: 'const note = `${formatCount(slice.length)} оценок`; const days = `${event.days.length} дней`;',
    good: 'const note = `${formatRatings(slice.length)} за период`; const share = `${formatShare(x)} оценок 1–4`; const d = `${plural(n, DAYS)}`;',
  },
  {
    id: 'blocks-module-let',
    doc: 'docs/architecture.md#память-ui-блоков',
    files: ['site/js/blocks/*.js'],
    text: 'bare',
    forbidden: /^(?:export\s+)?(?:let|var)\s+([^;\n]*)/gm,
    keys: (path, text, pattern) => [...text.matchAll(pattern)].flatMap(([, list]) => declaredNames(list)).map((name) => `${path}#${name}`),
    allow: documentedUiMemory(),
    bad: "let selectedTab = 'all';\nexport let shown = 1;\nlet { cut } = DEFAULTS;\nexport function render(block, context) {}",
    good: "const PAGE = 20;\nexport function render(block, context) {\n  let shown = PAGE;\n}",
  },
];

const ALL_FILES = repoFiles();
const filesOf = (rule) => {
  const include = rule.files.map(globToRegExp);
  return ALL_FILES.filter((path) => include.some((glob) => glob.test(path)) && !(rule.except ?? []).includes(path));
};

/** Ключ на каждое вхождение: файл или `файл#имя`, если правило различает места. */
function violations(rule, path, source) {
  const text = TEXT[rule.text](source, path);
  const pattern = new RegExp(rule.forbidden.source, rule.forbidden.flags.replace('g', '') + 'g');
  if (rule.keys) return rule.keys(path, text, pattern);
  return [...text.matchAll(pattern)].map(() => path);
}

const tally = (keys) => keys.reduce((counts, key) => ({ ...counts, [key]: (counts[key] ?? 0) + 1 }), {});
/** Сверх исключения — нарушение; меньше записанного — исключение устарело и сокращается. */
const unexcused = (found, allow) => Object.entries(tally(found)).filter(([key, count]) => count > (allow[key]?.[0] ?? 0)).map(([key]) => key);
const stale = (found, allow) => Object.entries(allow).filter(([key, [count]]) => (tally(found)[key] ?? 0) < count).map(([key]) => key);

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
    for (const [key, [count, reason]] of Object.entries(rule.allow)) assert.ok(count > 0 && reason.trim().length > 10, `${rule.id}: исключение ${key} без числа вхождений или причины`);
  }
});

for (const rule of RULES) {
  test(`${rule.id}: positive control ловит нарушение, negative control пропускает корректный код`, () => {
    assert.equal(sampleCaught(rule, rule.bad), true, `${rule.id} не поймал: ${rule.bad}`);
    assert.equal(sampleCaught(rule, rule.good), false, `${rule.id} поймал корректный: ${rule.good}`);
  });

  test(`${rule.id}: в дереве нет нарушений вне исключений, исключения только сокращаются`, () => {
    const found = filesOf(rule).flatMap((path) => violations(rule, path, readRepo(path)));
    assert.deepEqual(unexcused(found, rule.allow), [], `${rule.id}: нарушение — ${rule.doc}`);
    assert.deepEqual(stale(found, rule.allow), [], `${rule.id}: исключение нарушает реже записанного — сократить его`);
  });
}

test('RULES positive control: исключение без нарушения и непокрытый файл ловятся', () => {
  const rule = RULES.find(({ id }) => id === 'html-sink');
  const sink = 'const before = body.innerHTML;';
  const found = [...violations(rule, 'site/js/ui/dom.js', readRepo('site/js/ui/dom.js')), ...violations(rule, 'site/js/ui/x.js', sink)];
  assert.deepEqual(stale(found, { 'site/js/ui/dom.js': [1, 'нечего исключать'] }), ['site/js/ui/dom.js']);
  assert.deepEqual(unexcused(found, {}), ['site/js/ui/x.js']);
  const extra = violations(rule, 'site/js/ui/x.js', `${sink}\nnode.innerHTML = comment;`);
  assert.deepEqual(unexcused(extra, { 'site/js/ui/x.js': [1, 'читает'] }), ['site/js/ui/x.js'], 'новое вхождение в исключённом файле — нарушение');
  const letRule = RULES.find(({ id }) => id === 'blocks-module-let');
  assert.deepEqual(violations(letRule, 'site/js/blocks/x.js', letRule.bad), ['site/js/blocks/x.js#selectedTab', 'site/js/blocks/x.js#shown', 'site/js/blocks/x.js#cut']);
  assert.deepEqual(violations(letRule, 'x.js', 'let a = 1, b = f(1, 2), { c } = d;'), ['x.js#a', 'x.js#b', 'x.js#c']);
});

test('RULES glob: `**`, `*` и `{a,b}`', () => {
  assert.ok(globToRegExp('site/**/*.css').test('site/css/blocks/a.css') && globToRegExp('site/**/*.css').test('site/a.css'));
  assert.equal(globToRegExp('site/js/blocks/*.js').test('site/js/blocks/x/y.js'), false);
  assert.ok(globToRegExp('tools/**/*.{py,mjs}').test('tools/fixtures/a.mjs'));
  assert.equal(globToRegExp('tools/**/*.{py,mjs}').test('tools/a.json'), false);
});

const LIBRARY = 'docs/ui-library.md';
/** Модули `js/components/`, названные в таблицах каталога: `js/components/x.js` или сокращённо `x.js` в той же ячейке. */
function cataloguedComponents(markdown) {
  const catalogue = markdown.slice(markdown.indexOf('## Каталог'), markdown.indexOf('\n## ', markdown.indexOf('## Каталог') + 1));
  return new Set(catalogue.split('\n').filter((line) => line.startsWith('|'))
    .flatMap((line) => line.split('|').filter((cell) => cell.includes('js/components/')))
    .flatMap((cell) => [...cell.matchAll(/`(?:js\/components\/)?([\w-]+)\.js`/g)].map(([, name]) => name)));
}
const componentModules = (files) => files.filter((path) => /^site\/js\/components\/[\w-]+\.js$/.test(path)).map((path) => path.split('/').pop().replace(/\.js$/, ''));

test('UI-библиотека: у каждого модуля js/components/ строка в каталоге docs/ui-library.md, в каталоге нет удалённых', () => {
  const listed = cataloguedComponents(readRepo(LIBRARY));
  const modules = componentModules(ALL_FILES);
  assert.deepEqual(modules.filter((name) => !listed.has(name)), [], `модуль без строки каталога — ${LIBRARY}`);
  assert.deepEqual([...listed].filter((name) => !modules.includes(name)), [], `строка каталога без модуля — ${LIBRARY}`);
});

test('UI-библиотека positive control: новый модуль без строки и строка без модуля ловятся', () => {
  const doc = '## Каталог\n\n| Задача | Компонент | Модуль |\n| --- | --- | --- |\n| дельта | `delta` | `js/components/delta.js`, `badge.js` |\n| старое | `gone` | `js/components/gone.js` |\n\n## Дальше\n| x | `js/components/after.js` |\n';
  const listed = cataloguedComponents(doc);
  assert.deepEqual([...listed].sort(), ['badge', 'delta', 'gone']);
  const modules = componentModules(['site/js/components/delta.js', 'site/js/components/badge.js', 'site/js/components/new-chip.js', 'site/js/components/x/y.js']);
  assert.deepEqual(modules.filter((name) => !listed.has(name)), ['new-chip']);
  assert.deepEqual([...listed].filter((name) => !modules.includes(name)), ['gone']);
});

test('pointer-glow-copy: сдвиг купола пишет только компонент', () => {
  const { forbidden } = RULES.find(({ id }) => id === 'pointer-glow-copy');
  assert.match("card.style.setProperty('--pointer-lean-y', y);", forbidden);
  assert.doesNotMatch('.x::before { left: calc(var(--pointer-lean-x, 0px) * 1); }', forbidden);
});
