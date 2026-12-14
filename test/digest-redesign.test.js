/* Дайджест по редизайну недели 16–22.11: общие токены коридора, нейтральная точка «В плане»; ДКО — заливка и у урона, и у доли (правка 17.11) */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './fake-dom.js';

installFakeDocument();
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const DIGEST_CSS = read('site/css/blocks/digest.css');
const DIGEST_JS = read('site/js/blocks/digest.js');

test('точка плана дайджеста: в коридоре — нейтральная, выше и ниже — тоном', async () => {
  const { planDotNode } = await import('../site/js/blocks/metric-card.js');
  const plan = { min: 4.8, max: 4.9 };
  const tone = (value) => planDotNode(value, plan).getAttribute('class').match(/tone--(\w+)/)[1];
  assert.deepEqual([tone(4.85), tone(4.95), tone(4.7)], ['quiet', 'positive', 'negative']);
});

test('коридор линий — общие токены: стопы 0 · 30 % · 75 % · 100 %, прозрачный край без серого', async () => {
  const { sparkline } = await import('../site/js/components/sparkline.js');
  const svg = sparkline([4.8, 4.85, 4.9], { tone: 'neutral', band: { min: 4.8, max: 4.9 } });
  const stops = [];
  const walk = (node) => { if (String(node.getAttribute?.('class') ?? '').includes('sparkline__band-stop')) stops.push(node); [...(node.children ?? [])].forEach(walk); };
  walk(svg);
  assert.deepEqual(stops.map((stop) => stop.getAttribute('offset')), ['0', '0.3', '0.75', '1']);
  const css = read('site/css/components/sparkline.css');
  assert.match(css, /\.sparkline__band-stop--mid\s*\{\s*stop-color: var\(--color-plan-band-mid\);/);
  assert.match(css, /\.sparkline__band-stop--high\s*\{\s*stop-color: var\(--color-plan-band-high\);/);
  assert.equal(stops[2].getAttribute('class'), 'sparkline__band-stop sparkline__band-stop--high');
  assert.match(css, /\.sparkline__band-stop--clear\s*\{\s*stop-color: var\(--color-plan-band-mid\);\s*stop-opacity: 0;/);
  assert.doesNotMatch(DIGEST_CSS, /plan-band|band-stop/, 'у дайджеста своих цветов коридора нет');
});

test('ДКО: урон и доля — по шкале тепловой карты, полосы триггеров тоном, мелкие числа — ink', () => {
  assert.match(DIGEST_JS, /heatPill\(text\(value\), scale\(Math\.abs\(value\)\)\)/, 'доля и урон — по шкале подсветки (правка 17.11)');
  assert.doesNotMatch(DIGEST_JS, /damage \? scale\(/, 'доля не выключена из шкалы');
  assert.match(DIGEST_CSS, /\.digest-pill\.heatmap-cell--muted \{\s*border-color: transparent;\s*background: none;/, 'ниже Q75 — просто число, без рамки (как на слайде)');
  assert.match(DIGEST_CSS, /\.digest-hbars__row--up \{\s*--bar-base: var\(--contribution-up-base\);\s*--bar-tip: var\(--contribution-up-tip\);/, 'вклад вверх — зелёной полосой (правка 17.11)');
  assert.match(DIGEST_CSS, /\.digest-hbars__row--down \{\s*--bar-base: var\(--contribution-down-base\);\s*--bar-tip: var\(--contribution-down-tip\);/, 'вклад вниз — красной');
  assert.doesNotMatch(DIGEST_CSS, /color: var\(--color-(positive|negative)\);/, 'текст дайджеста — ink тона, не заливочный цвет');
  assert.match(DIGEST_JS, /legendItem\('План', 'plan', 'band'\)/, 'ключ «План» — градиентом коридора');
});

test('дельта VOC у крупных чисел — сильная, как у карточек шапки', () => {
  assert.match(DIGEST_JS, /leadNode\(digest\.voc\.delta, \{ large: true, strong: true \}\)/);
  assert.match(DIGEST_JS, /leadNode\(segment\.delta, \{ strong: true \}\)/);
});

test('линии дайджеста без свечения и пунктиров, точки 3 px', async () => {
  const { sparkline } = await import('../site/js/components/sparkline.js');
  const node = sparkline([4.7, 4.85, 4.95], { tone: 'neutral', wide: true, glow: true, band: { min: 4.8, max: 4.9 }, label: String });
  const classes = [];
  const walk = (item) => { classes.push(String(item.getAttribute?.('class') ?? '')); [...(item.children ?? [])].forEach(walk); };
  walk(node);
  assert.ok(classes.some((name) => name.includes('sparkline__line--zones')), 'positive control: линия зон нарисована');
  assert.ok(!classes.some((name) => name.includes('sparkline__line--glow')), 'свечения нет');
  const css = read('site/css/components/sparkline.css');
  assert.match(css, /\.sparkline-labels--glow \.sparkline__marker \{[^}]*width: var\(--chart-dot, calc\(var\(--space-1\) \* 0\.75\)\);/);
  assert.doesNotMatch(DIGEST_CSS, /\bdashed\b/, 'в карточках дайджеста нет пунктиров');
});

test('шапка дайджеста: месяц не повторяется в заголовке, контролы — под названием, над VOC (правка 14.12)', () => {
  assert.match(DIGEST_JS, /block\.setTitle\('VOC-дайджест'\);/, 'месяц выбран в контроле над заголовком');
  assert.doesNotMatch(DIGEST_JS, /`VOC-дайджест · \$\{monthTitle/, 'нет повтора месяца');
  assert.match(DIGEST_CSS, /> #header \{\s*grid-area: 2 \/ 1;\s*align-self: start;\s*justify-self: start;/, 'шапка — в левом верхнем углу итога');
  assert.match(DIGEST_CSS, /\.digest-summary > \.digest-summary__voc \{\s*padding-block-start:/, 'VOC оставляет ей место');
});

test('итог дайджеста на сетке колонок страницы: линия полугода — по краям карточки ДКО (правка 17.11)', () => {
  const columns = (rule) => DIGEST_CSS.match(new RegExp(`${rule} \\{[^}]*grid-template-columns: ([^;]+);`))[1];
  assert.equal(columns('\\.digest'), columns('\\.digest-summary'), 'те же доли колонок, что у сегментов, ДКО и триггеров');
  assert.match(DIGEST_CSS, /\.digest \{[^}]*gap: var\(--space-4\) var\(--digest-gap\);/);
  assert.match(DIGEST_CSS, /\.digest-summary \{[^}]*gap: var\(--digest-gap\);/, 'зазор колонок — как у страницы');
  assert.doesNotMatch(DIGEST_CSS, /\.digest-summary > \.digest-trend \{\s*padding-inline/, 'у линии нет своих полей: края — края колонки');
});

test('дайджест — разделы одной панели без подложек, страница — по высоте окна (правка 14.12)', () => {
  assert.match(read('site/index.html'), /class="page-view page-view--plain digest"/);
  assert.match(read('site/css/shell.css'), /\.page-view--plain \.card \{[^}]*background: none;[^}]*box-shadow: none;/);
  assert.match(DIGEST_CSS, /min-height: calc\(100dvh - /, 'окно ниже содержимого прокручивается, ничего не обрезается');
  assert.match(DIGEST_CSS, /\.digest-spread__star \{\s*flex: none;/, 'звёзды всех оценок — одного размера');
});
