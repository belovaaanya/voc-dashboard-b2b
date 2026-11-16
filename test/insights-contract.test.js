import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const MAIN = read('site/js/main.js');
const DYNAMICS = read('site/js/blocks/dynamics.js');
const ANTIDRIVERS = read('site/js/blocks/antidrivers.js');
const FOCUS = read('site/js/state/focus.js');
const CSS = read('site/css/blocks/insights.css');

function assertLinkedSelection(main, dynamics, antidrivers, focus = FOCUS) {
  assert.match(main, /focus/);
  assert.match(dynamics, /selectionDays\(context\.state\)/);
  assert.match(dynamics, /context\.setState/);
  assert.match(dynamics, /context\.state, focus, days: \[\]/);
  assert.match(antidrivers, /state\.focus/);
  assert.match(focus, /select\(\{\s*from:\s*focus,\s*to:\s*focus\s*\}\)/s);
  assert.match(antidrivers, /focusedContext\(context\)/);
}

test('INS-5 Insights SHOULD be registered as a real renderer', () => {
  assert.match(MAIN, /import \{ (?:\w+, )*renderInsights(?:, \w+)* \} from '\.\/blocks\/insights\.js';/);
  assert.match(MAIN, /id: 'insights'.*modifier: 'card--insights\b.*render: renderInsights/);
});

test('INS-6 graph, antidrivers and insights SHOULD share one URL-backed focused date', () => {
  assertLinkedSelection(MAIN, DYNAMICS, ANTIDRIVERS);
  const source = read('site/js/blocks/insights.js');
  assert.match(source, /selectionDays\(context\.state\)/);
  assert.match(source, /setState/);
  assert.match(source, /aria-pressed/);
});

test('INS-6 positive control: missing graph state update MUST fail the link guard', () => {
  const broken = DYNAMICS.replace(/context\.setState/g, 'noop');
  assert.throws(() => assertLinkedSelection(MAIN, broken, ANTIDRIVERS));
});

test('INS-7 rows SHOULD show date, rule type, slice and value without the agent comment or the AI mark (D-16, D-33, D-49, R-43, V-30)', () => {
  const source = read('site/js/blocks/insights.js');
  assert.match(source, /Календарь событий/);
  assert.match(source, /formatDate/);
  assert.match(source, /eventText/);
  assert.match(source, /aria-pressed/);
  assert.match(source, /context\.state\.days\?\.length \? daysChip\(context\) : focus \? focusChip\(context\)/);
  assert.doesNotMatch(source, /ai:/, 'календарь не ставит пометку «Сделано с AI» (R-43)');
  assert.doesNotMatch(source, /sparkle|insight-row__comment/, 'строки комментария агента в календаре нет (R-43)');
  assert.match(source, /content\.append\(kindChips\(block, context, counts, kinds\)/, 'J-50: чипы типов доступны и в пустом срезе');
  assert.match(source, /insight-row hover-row insight-row--\$\{event\.tone\}/, 'класс строки — тон, а не то, что считает трек');
  assert.match(source, /insight-row hover-row/, 'наведение и фокус строки — общий hover-row (ui-library)');
  assert.match(source, /statusDot\(KIND_ICON\[event\.kind\] \?\? text\.color, 'event'\)/, 'иконка строки — цвет типа события, как в макете (R-43, C-04)');
  assert.match(source, /tag\(text\.title, text\.color\)/, 'тип события — тег своего цвета у каждого пункта (R-43, C-04)');
  assert.doesNotMatch(source, /eventGroup|titleQualifier/, 'группировки ленты по типу нет (отменена пользователем)');
  assert.doesNotMatch(source, /insight-row__delta/, 'J-20: дельты к прошлому дню в строке нет');
});

test('INS-8 anomalies MUST remain a kind inside Insights, not a separate block (D-16)', () => {
  const source = read('site/js/blocks/insights.js');
  assert.doesNotMatch(MAIN, /id: ['"]anomal/);
  assert.doesNotMatch(source, /setTitle\(['"]Аномали/);
});

/* Список инсайтов не задаёт высоту строки: иначе сортировка и выбор строки двигают график и антидрайверы (D-55) */
const insightsAreBounded = (html, css) => {
  assert.match(html, /class="column column--bounded" id="rail-main"/);
  assert.match(css, /\.insight-list\s*\{[^}]*overflow(-y)?:\s*auto/s);
};

test('INS-9 rail SHOULD follow the main column height and scroll the list inside, as the Figma rail does (D-55)', () => {
  assert.match(CSS, /\.card--insights/);
  assert.match(CSS, /\.insight-row/);
  insightsAreBounded(read('site/index.html'), CSS);
  assert.match(read('site/js/blocks/insights.js'), /'insight-list scroll-area'/);
});

test('INS-9 positive control: a rail that grows the row MUST fail', () => {
  assert.throws(() => insightsAreBounded(read('site/index.html').replace('class="column column--bounded" id="rail-main"', 'class="column" id="rail-main"'), CSS));
  assert.throws(() => insightsAreBounded(read('site/index.html'), CSS.replace(/overflow(-y)?:\s*auto;/, '')));
});

test('INS-10 keyboard activation SHOULD restore focus after the synchronous dashboard rerender', () => {
  const source = read('site/js/blocks/insights.js');
  assert.match(DYNAMICS, /data-focus-date/);
  assert.match(DYNAMICS, /querySelector\([^)]*data-focus-date[^)]*\)\?\.focus\(\)/s);
  assert.match(source, /data-focus-date/);
  assert.match(source, /const again = block\.element\.querySelector\([^)]*data-focus-date[^)]*data-insight-index[^)]*\);\s*again\?\.focus\(\{ preventScroll: true \}\)/s, 'у одной даты бывает несколько строк');
});

/* Перерисовка заменяет прокручиваемый список (D-55): без возврата прокрутки нажатая строка уезжает из-под указателя */
const keepsListScroll = (source) => assert.match(source, /const scrolled = [^\n]*\.insight-list'\)\?\.scrollTop[\s\S]*setContent\(content\);[\s\S]*list\.scrollTop = scrolled;/);

test('INS-11 rerender SHOULD keep the scroll position of the insights list', () => {
  keepsListScroll(read('site/js/blocks/insights.js'));
});

test('INS-11 positive control: a rerender that drops the scroll MUST fail', () => {
  assert.throws(() => keepsListScroll(read('site/js/blocks/insights.js').replace('list.scrollTop = scrolled;', '')));
});

test('INS-11 canonical URL SHOULD remove a rejected or out-of-period focus value', () => {
  assert.match(MAIN, /window\.location\.search/);
  assert.match(MAIN, /toSearch\(state\).*currentLocation/s);
  assert.match(MAIN, /syncState\(state\)/);
});
