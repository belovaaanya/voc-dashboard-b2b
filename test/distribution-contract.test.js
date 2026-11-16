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

test('DIST-5 rows SHOULD expose data-backed hover and keyboard focus states', () => {
  const source = read('site/js/blocks/distribution.js');
  assert.match(source, /tabindex/);
  assert.match(source, /aria-label/);
  assert.match(source, /\.title\s*=/);
  assert.match(source, /--distribution-share/);
  assert.match(source, /distribution-row hover-row/, 'наведение и фокус строки — общий hover-row (ui-library)');
});

test('DIST-6 distribution SHOULD not add a chart dependency', () => {
  assert.equal(/chart\.js|d3|highcharts|echarts/i.test(read('site/index.html')), false);
});

/* «Распределение оценок» — только в разделе «Для аналитика»: на главной карточка спрятана целиком, вывод берёт её колонку */
test('distribution card SHOULD show on the main page and in the analyst view — second row of three equal cards', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { renderDistribution } = await import('../site/js/blocks/distribution.js');
  const { ratingsWithMarks } = await import('./helpers/ratings.js');
  const render = (analyst) => {
    const view = { element: { hidden: null } };
    renderDistribution({ element: view.element, setHead: (head) => { view.head = head; }, setState() {}, setContent: (node) => { view.content = node; } },
      { slice: ratingsWithMarks([5, 4]), analyst });
    return view;
  };
  for (const analyst of [false, true]) {
    const view = render(analyst);
    assert.equal(view.element.hidden, false, analyst ? 'у аналитика — как раньше' : 'на главной — тоже (частично отменяет J-231)');
    assert.equal(view.content.children.length, 5, 'тот же блок: пять строк');
  }
  /* Конверсия на две колонки — только пока распределение скрыто; теперь оно видно — три равные карточки */
  const shell = readFileSync(new URL('../site/css/shell.css', import.meta.url), 'utf8');
  assert.match(shell, /\.metrics-grid:has\(> \.card--distribution\[hidden\]\) > \.card--metric-plan-days\s*\{[^}]*grid-column:\s*span 2/);
});
