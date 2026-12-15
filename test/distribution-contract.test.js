import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const MAIN = read('site/js/main.js');
const CSS = read('site/css/blocks/distribution.css');

function assertRegisteredRenderer(main) {
  assert.match(main, /import \{ renderDistribution \} from '\.\/blocks\/distribution\.js';/);
  assert.match(main, /id: 'distribution'.*host: 'metrics'.*modifier: 'card--distribution\b.*render: renderDistribution/);
}

test('DIST-3 distribution SHOULD be a registered renderer in the metrics grid (J-189)', () => {
  assertRegisteredRenderer(MAIN);
});

test('DIST-3 positive control: missing renderer MUST fail the registry guard', () => {
  assert.throws(() => assertRegisteredRenderer(MAIN.replace(/render: renderDistribution/, 'render: missing')));
});

test('DIST-4 renderer SHOULD use core calculation and shared formatting', () => {
  const source = read('site/js/blocks/distribution.js');
  assert.match(source, /distributionForDisplay/);
  assert.match(source, /formatCount/);
  assert.match(source, /formatShare/);
  assert.doesNotMatch(source, /\.filter\(|\.reduce\(|toFixed|Intl\.|toLocaleString/);
  assert.doesNotMatch(source, /\b(?:5|7|10|25|53)\s*%/);
});

test('DIST-5 rows SHOULD expose data-backed name, hover and keyboard focus states', () => {
  const source = read('site/js/blocks/distribution.js');
  assert.match(source, /tabindex/);
  assert.match(source, /aria-label/);
  assert.doesNotMatch(source, /\.title\s*=/, 'оценка, доля и число видны в строке — подсказка их не повторяет');
  assert.match(source, /--distribution-share/);
  assert.match(source, /distribution-row hover-row/, 'наведение и фокус строки — общий hover-row (ui-library)');
});

test('DIST-6 distribution SHOULD not add a chart dependency', () => {
  assert.equal(/chart\.js|d3|highcharts|echarts/i.test(read('site/index.html')), false);
});

/* «Распределение оценок» — только у аналитика: «Для продакта» его колонку берёт широкая конверсия (отменяет J-353 в этой части) */
test('distribution card SHOULD show only in the analyst view — on the main page wide conversion takes its column', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { renderDistribution } = await import('../site/js/blocks/distribution.js');
  const { ratingsWithMarks } = await import('./helpers/ratings.js');
  const render = (analyst) => {
    const view = { element: { hidden: null } };
    renderDistribution({ element: view.element, setHead: (head) => { view.head = head; }, setState: (state) => { view.state = state; }, setContent: (node) => { view.content = node; } },
      { slice: ratingsWithMarks([5, 4]), analyst });
    return view;
  };
  const analyst = render(true);
  assert.equal(analyst.element.hidden, false, 'у аналитика — как раньше');
  assert.equal(analyst.content.children.length, 5, 'пять строк');
  const main = render(false);
  assert.equal(main.element.hidden, true, '«Для продакта» карточка скрыта');
  assert.equal(main.content, undefined, 'и не рисуется');
  assert.equal(main.state, 'empty', 'скелет загрузки снят: каркас не ждёт скрытую карточку');
  /* Конверсия на две колонки, пока распределение скрыто */
  const shell = readFileSync(new URL('../site/css/shell.css', import.meta.url), 'utf8');
  assert.match(shell, /\.metrics-grid:has\(> \.card--distribution\[hidden\]\) > \.card--metric-plan-days\s*\{[^}]*grid-column:\s*span 2/);
});
