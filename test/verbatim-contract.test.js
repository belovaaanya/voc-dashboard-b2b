import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { COLUMN_LABELS, tableCounter, tableRow, visibleColumns } from '../site/js/blocks/verbatim-table.js';
import { installFakeDocument } from './fake-dom.js';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const MAIN = read('site/js/main.js');
const HTML = read('site/index.html');
const CSS = read('site/css/blocks/verbatim.css');

const D17_COLUMNS = ['Дата', 'Оценка', 'Комментарий', 'Экспертиза УИУКО', 'Сегмент', 'Роль', 'U-pin', 'X-pin', 'Дирекция', 'Продукт', 'Триггер',
  'ДКО: группа негатива', 'ДКО: категория негатива', 'ОС', 'Версия приложения',
  'Функ. область', 'Тип проблемы', 'Проблема', 'Эмоция', 'Накал', 'Признаки'];

function assertDetailColumns(labels) {
  assert.deepEqual(labels, D17_COLUMNS);
}

function assertFigmaComposition(source, css) {
  /* J-128, J-129: виды «Частотные / Новые» заменены числами «Частотность / Доля негатива»; порядок — всегда по числу жалоб */
  /* J-142: итог за период — всё сразу; переключатель меняет только динамику шагов */
  assert.match(source, /label: 'Частотность'/);
  assert.doesNotMatch(source, /'Урон и жалобы'/, 'режима «Урон и жалобы» нет — число жалоб подписью в шаге');
  assert.match(source, /label: 'Урон'/);
  assert.doesNotMatch(source, /'Новые'/);
  assert.doesNotMatch(source, /ai: true/, 'J-147: метки «Сделано с AI» у «Топ проблем» пока нет');
  assert.match(source, /segmented\(\{\s*label: 'Динамика топа проблем'/);
  /* Таблица проблем во всю ширину, над ней — карточка выбранной проблемы: сводка с динамикой и цитаты (ряд карточек J-23 и лента справа J-113 — в прошлом) */
  assert.match(css, /\.problem-spotlight \{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) minmax\(0, 2fr\)/s);
  assert.match(source, /PROBLEM_PAGE = 10/);
  assert.match(source, /FEED_PAGE = 4/);
  assert.match(source, /element\('table', 'problem-table'\)/);
  assert.doesNotMatch(css, /\.problem-table[^{}]*:focus-visible[^{}]*\{[^}]*outline\s*:/, 'фокус строки — общее кольцо каркаса, отличное от рамки выбора (WCAG 2.4.7)');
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
  assert.doesNotMatch(cards, /Влияние на VOC/, 'влияние на VOC в карточках не показывается (R-20)');
  assert.match(cards, /th\('Урон'/, 'J-139: урон в пунктах VOC — колонкой в режиме «Доля негатива»');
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
  assertDetailColumns(COLUMN_LABELS);
});

test('VB-4 positive control: a source-less or returned column MUST fail D-17 guard', () => {
  assert.throws(() => assertDetailColumns([...COLUMN_LABELS.slice(0, -1), 'Платформа', 'Экспертиза ОСЛК']));
  assert.throws(() => assertDetailColumns(['Дата', 'Канал', ...COLUMN_LABELS.slice(1)]));
});

test('J-26 дирекция скрыта; остальные пустые колонки сохраняются, версия приложения только в АБМ', () => {
  const row = { channel: 'АБМ', segment: null, triggers: [], cps: [], domain: null, role: null, categoryGroup: null, category: null, os: null, appVersion: null, rating: 5 };
  const labels = (rows, channel) => visibleColumns(rows, channel).map(({ label }) => label);
  const abm = D17_COLUMNS.filter((label) => label !== 'Дирекция');
  assert.equal(abm.length, 20);
  assert.deepEqual(labels([row], 'АБМ'), abm);
  assert.deepEqual(labels([], 'АБМ'), abm);
  const nib = abm.filter((label) => label !== 'Версия приложения');
  assert.equal(nib.length, 19);
  assert.deepEqual(labels([], 'НИБ'), nib);
  assert.deepEqual(labels([{ ...row, channel: 'НИБ', os: 'iOS', appVersion: '5.12.0' }], 'НИБ'), nib);
  assert.deepEqual(labels([row]), abm, 'legacy-вызов определяет канал по строке');
  assert.deepEqual(labels([{ ...row, channel: 'НИБ' }]), nib);
  assert.deepEqual(labels([row], 'НИБ'), nib, 'явный канал важнее канала строки');
});

test('VB-6 cards and table SHOULD preserve the measured Figma composition', () => {
  assertFigmaComposition(read('site/js/blocks/verbatim-cards.js'), CSS);
});

test('J-113 positive control: a row of cards instead of the table and feed MUST fail the composition guard', () => {
  const source = read('site/js/blocks/verbatim-cards.js');
  const cardsRow = CSS.replace('grid-template-columns: minmax(0, 1fr) minmax(0, 2fr)', 'grid-template-columns: repeat(4, minmax(0, 1fr))');
  assert.notEqual(cardsRow, CSS);
  assert.throws(() => assertFigmaComposition(source, cardsRow));
  assert.throws(() => assertFigmaComposition(source.replace('FEED_PAGE = 4', 'FEED_PAGE = 20'), CSS));
  assert.throws(() => assertFigmaComposition(source.replace('PROBLEM_PAGE = 10', 'PROBLEM_PAGE = 4'), CSS));
});

test('E-12 категория негатива в строке детализации — тег C-04 нейтрального тона', () => {
  installFakeDocument();
  const item = {
    date: '2026-05-31', segment: 'ММБ', triggers: ['Вход'], cps: [], domain: null, role: null, categoryGroup: 'Сервис',
    category: 'Выписки', os: null, appVersion: null, rating: 5, comment: 'Удобно', expertise: null,
  };
  const cells = tableRow(item, (key, code) => code).children;
  /* Порядок: дата, оценка, комментарий, экспертиза, сегмент, роль, U-pin, X-pin, КП, продукт, триггер, группа, категория, ОС, версия, ФО, тип, проблема */
  assert.deepEqual([...cells[12].children].map((node) => [node.attributes.class, node.textContent]), [['tag tone--neutral', 'Выписки']]);
  assert.equal(cells[8].textContent, '—', 'пустой КП — прочерк, а не пустая ячейка');
  assert.equal(cells[9].textContent, '—', 'пустой продукт — явный прочерк');
  assert.equal(cells[3].textContent, '—');
  assert.equal(cells[17].textContent, '—');
});

test('J-21 экспертиза — в одну строку, переносы — в подсказке; комментарий сохраняет буквальные escape-последовательности', () => {
  installFakeDocument();
  const item = {
    date: '2026-05-31', triggers: [], cps: [], products: ['П1', 'П2'], rating: 3,
    comment: String.raw`Слова клиента\n1. Не менять`, expertise: 'Экспертиза\n1. Первый\n2. Второй',
    domain: 'ФО1 · ФО2', problemType: 'Тип1 · Тип2', problem: 'Проблема1 · Проблема2',
  };
  const cells = tableRow(item, (key, code) => code).children;
  assert.equal(cells[9].textContent, 'П1 · П2');
  assert.equal(cells[2].textContent, item.comment, 'комментарий — третьим, сразу за датой и оценкой');
  assert.equal(cells[3].textContent, item.expertise, 'экспертиза — сразу за комментарием');
  assert.equal(cells[15].textContent, item.domain);
  assert.equal(cells[16].textContent, item.problemType);
  assert.equal(cells[17].textContent, item.problem);
  /* Экспертиза — в одну строку, разбор с переносами целиком — в подсказке; переносится только комментарий */
  assert.equal(cells[3].title, item.expertise, 'переносы экспертизы — в подсказке');
  assert.match(CSS, /\.verbatim-table__text--expertise\s*\{[^}]*white-space:\s*nowrap/s);
  assert.match(CSS, /\.verbatim-table \.verbatim-table__text--comment\s*\{[^}]*white-space:\s*normal/s);
  assert.doesNotMatch(CSS, /\.verbatim-table__text--comment\s*\{[^}]*white-space:\s*pre-line/s);
});

test('экспертиза — кнопка раскрытия строки: клик переносит все ячейки, раскрытие помнит блок', () => {
  installFakeDocument();
  const item = {
    date: '2026-05-31', triggers: [], cps: [], rating: 2, comment: 'Долго', expertise: 'Экспертиза\n1. Первый\n2. Второй',
    domain: null, problemType: null, problem: 'Длинная формулировка проблемы, которая не помещается в колонку',
  };
  const expanded = new WeakSet();
  const row = tableRow(item, (key, code) => code, undefined, { expanded });
  const button = row.children[3].children[0];
  assert.equal(button.attributes.class, 'verbatim-table__expand');
  assert.equal(button.textContent, item.expertise);
  assert.equal(button.attributes['aria-expanded'], 'false');
  button.click();
  assert.equal(row.classList.contains('is-expanded'), true);
  assert.equal(button.attributes['aria-expanded'], 'true');
  assert.equal(expanded.has(item), true, '«Показать ещё» перерисует строку раскрытой');
  const again = tableRow(item, (key, code) => code, undefined, { expanded });
  assert.equal(again.classList.contains('is-expanded'), true);
  again.children[3].children[0].click();
  assert.equal(expanded.has(item), false);
  assert.match(CSS, /tr\.is-expanded td\s*\{[^}]*white-space:\s*normal/s);
  assert.match(CSS, /tr\.is-expanded \.verbatim-table__text--expertise\s*\{[^}]*white-space:\s*pre-line/s);
});

test('E-11 скелет скрыт и не откликается на наведение; доля — число цвета текста со стрелкой тона', () => {
  assert.match(CSS, /\.problem-table--skeleton\s*\{[^}]*visibility:\s*hidden/);
  assert.match(CSS, /\.problem-spotlight--skeleton\s*\{[^}]*visibility:\s*hidden/);
  const cards = read('site/js/blocks/verbatim-cards.js');
  assert.match(cards, /element\('table', 'problem-table problem-table--skeleton'\)/);
  assert.match(cards, /delta\(\{[^}]*plain: true[^}]*\}\)/);
});
