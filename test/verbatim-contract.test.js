import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { tableCounter, tableRow } from '../site/js/blocks/verbatim-table.js';
import { installFakeDocument } from './fake-dom.js';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const MAIN = read('site/js/main.js');
const HTML = read('site/index.html');
const CSS = read('site/css/blocks/verbatim.css');

function assertDetailColumns(source) {
  assert.match(source, /\['Дата', 'Канал', 'Сегмент', 'Триггер', 'Категория', 'Оценка', 'Комментарий'\]/);
  assert.doesNotMatch(source, /ФО|Платформа|X-pin|U-pin|УИУКО|oslk_expertise_name/);
}

function assertFigmaComposition(source, css) {
  assert.match(source, /Частотные/);
  assert.match(source, /Новые/);
  assert.match(source, /ai: true/);
  assert.match(source, /segmented\(\{\s*label: 'Вид прямой речи'/);
  assert.match(css, /\.verbatim-cards[^}]*grid-template-columns:\s*repeat\(5,\s*minmax\(161px,/s);
  assert.match(css, /\.verbatim-card[^}]*min-height:\s*var\(--verbatim-card-height\)/s);
  assert.match(css, /\.verbatim-card:hover/);
  assert.match(css, /\.verbatim-card:focus-visible/);
  assert.doesNotMatch(css, /\.card--verbatim-table[^}]*min-height/s, 'C-06: высота таблицы — по содержимому');
}

test('VB-1 main SHOULD expose one lazy verbatim provider to both registered blocks', () => {
  assert.match(MAIN, /loadVerbatim as loadVerbatimFile/);
  assert.match(MAIN, /verbatimPromise \?\?=/);
  assert.match(MAIN, /\bverbatim\b/);
  assert.match(MAIN, /\brequestVerbatim\b/);
  assert.match(MAIN, /id: 'verbatim-cards'.*render: renderVerbatimCards/);
  assert.match(MAIN, /id: 'verbatim-table'.*host: 'full'.*render: renderVerbatimTable/);
  assert.match(HTML, /id="full"/);
});

test('VB-2/VB-4 renderers SHOULD use the shared verbatim core and shared formatting', () => {
  const cards = read('site/js/blocks/verbatim-cards.js');
  const table = read('site/js/blocks/verbatim-table.js');
  assert.match(cards, /buildProblemCards/);
  assert.match(cards, /formatShare/);
  assert.match(cards, /formatCount/);
  assert.doesNotMatch(cards, /formatImpact|Влияние на VOC/, 'влияние на VOC в карточках не показывается (R-20)');
  assert.match(table, /buildVerbatimRows/);
  assert.match(table, /searchVerbatimRows/);
  assert.match(table, /formatDate/);
  assert.doesNotMatch(cards + table, /toFixed|toLocaleString|Intl\.|\.mark\b/);
});

const NBSP = '\u00a0';
const COUNTER_CASES = [
  [[1000, 12345], `Показано 1${NBSP}000 из 12${NBSP}345`],
  [[50, 12], 'Показано 12 из 12'],
];

test('B-14 table counter SHOULD format both numbers through format.js (D-20)', () => {
  for (const [args, expected] of COUNTER_CASES) assert.equal(tableCounter(...args), expected);
  assert.match(read('site/js/blocks/verbatim-table.js'), /status\.textContent = tableCounter\(/);
});

test('B-14 positive control: the unformatted template MUST fail the counter cases', () => {
  const unformatted = (shown, total) => `Показано ${Math.min(shown, total)} из ${total}`;
  assert.notEqual(unformatted(...COUNTER_CASES[0][0]), COUNTER_CASES[0][1]);
});

test('VB-4 detail table SHOULD expose exactly the source-backed D-17 columns', () => {
  assertDetailColumns(read('site/js/blocks/verbatim-table.js'));
});

test('VB-4 positive control: adding a source-less column MUST fail D-17 guard', () => {
  const source = read('site/js/blocks/verbatim-table.js');
  assert.throws(() => assertDetailColumns(source.replace("'Комментарий'", "'Платформа', 'Комментарий'")));
});

test('VB-6 cards and table SHOULD preserve the measured Figma composition', () => {
  assertFigmaComposition(read('site/js/blocks/verbatim-cards.js'), CSS);
});

test('VB-6 positive control: four cards per row MUST fail the Figma guard', () => {
  const source = read('site/js/blocks/verbatim-cards.js');
  assert.throws(() => assertFigmaComposition(source, CSS.replace('repeat(5,', 'repeat(4,')));
});

test('E-12 категория в строке детализации — тег C-04 нейтрального тона', () => {
  installFakeDocument();
  const item = { date: '2026-05-31', channel: 'АБМ', segment: 'ММБ', trigger: 'Вход', category: 'Выписки', rating: 5, comment: 'Удобно' };
  const category = tableRow(item, (key, code) => code).children[4];
  assert.deepEqual(category.children.map((node) => [node.attributes.class, node.textContent]), [['tag tone--neutral', 'Выписки']]);
});

test('E-11 скелет не откликается на наведение и без подсказки; доля — число цвета текста со стрелкой тона', () => {
  assert.match(CSS, /\.verbatim-card--skeleton\s*\{[^}]*pointer-events:\s*none/);
  const cards = read('site/js/blocks/verbatim-cards.js');
  assert.match(cards, /card\.removeAttribute\('title'\);/);
  assert.match(cards, /delta\(\{[^}]*plain: true[^}]*\}\)/);
});
