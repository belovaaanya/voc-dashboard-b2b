/**
 * Набор текста (docs/ui-texts.md §9–§10, docs/typography.md §5): знак минус,
 * тире в диапазонах, «ёлочки» в цитатах, переносы заголовков без автопереноса.
 * У каждой проверки исходников есть positive control на заведомо ломаном образце.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

import {
  bindShortWords,
  formatDateRange,
  formatDelta,
  formatDeltaCount,
  formatDeltaShare,
  formatImpact,
  formatNumber,
  formatSigned,
  formatVoc,
} from '../site/js/core/format.js';
import { quoted } from '../site/js/blocks/verbatim-cards.js';

const NBSP = ' ';
const MINUS = '−';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const listed = (dir, extension) => readdirSync(new URL(dir, root), { recursive: true })
  .filter((file) => file.endsWith(extension))
  .map((file) => `${dir}${file}`);

const SCRIPTS = listed('site/js/', '.js').map((path) => [path, read(path)]);
const STYLES = listed('site/css/', '.css').map((path) => [path, read(path)]);

const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/* Строковые литералы модуля: текст интерфейса живёт только в них, арифметика вида `(2020 - 1980)` — нет */
const literals = (source) => stripComments(source).match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g) ?? [];

/* Диапазон, собранный дефисом с пробелами: `${a} - ${b}` или «4,88 - 4,95» в строке */
const HYPHEN_RANGE = /\}\s+-\s+\$\{|\d\s+-\s+\d/;
/* Английские кавычки: закрывающая ” или открывающая “ перед словом; “ после текста — закрывающая „лапка“ */
const ENGLISH_QUOTES = /”|“(?=[\p{L}\d$])/u;

function scriptOffences(sources, pattern) {
  return sources
    .filter(([, source]) => literals(source).some((literal) => pattern.test(literal)))
    .map(([path]) => path);
}

function rules(css) {
  return [...stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, selector, body]) => [selector.trim().replace(/\s+/g, ' '), body]);
}

const declarations = (body) => Object.fromEntries(
  [...body.matchAll(/([\w-]+)\s*:\s*([^;]+)(?:;|$)/g)].map(([, property, value]) => [property.toLowerCase(), value.trim()]),
);

/* Все объявления hyphens, включая -webkit- и !important */
const AUTO_HYPHENS = /(?:^|[;{\s])(?:-webkit-)?hyphens\s*:\s*auto\b/i;
const autoHyphens = (sources) => sources
  .filter(([, css]) => rules(css).some(([, body]) => AUTO_HYPHENS.test(body)))
  .map(([path]) => path);

test('TXT-1 отрицательные числа выводятся знаком минус U+2212, а не дефисом', () => {
  const negatives = [
    formatNumber(-1234.5, 1),
    formatVoc(-0.5),
    formatDelta(-0.17),
    formatDeltaCount(-557),
    formatDeltaShare(-3.3),
    formatImpact(-0.002),
    formatSigned(-2.46, 1),
  ];
  assert.deepEqual(negatives, [
    `${MINUS}1${NBSP}234,5`,
    `${MINUS}0,50`,
    `${MINUS}0,17`,
    `${MINUS}557`,
    `${MINUS}3,3${NBSP}п.${NBSP}п.`,
    `${MINUS}0,002`,
    `${MINUS}2,5`,
  ]);
  assert.ok(negatives.every((text) => !text.includes('-')), 'дефис-минус не остаётся ни в одном формате');
  assert.deepEqual([formatDelta(0.17), formatDelta(0), formatNumber(Number.NaN)], ['+0,17', '0,00', '—'], 'плюс, ноль и пустое значение не меняются');
});

test('TXT-2 диапазон дат — короткое тире без пробелов', () => {
  assert.equal(formatDateRange('2026-05-01', '2026-05-31'), '01.05.26–31.05.26');
  assert.equal(formatDateRange(null, null), '—');
});

test('TXT-3 модули не собирают диапазон дефисом с пробелами', () => {
  assert.deepEqual(scriptOffences(SCRIPTS, HYPHEN_RANGE), []);
});

test('TXT-3 positive control: диапазон через « - » обязан быть пойман, тире и вычитание — нет', () => {
  const bad = [['bad.js', 'const plan = `План: ${formatVoc(min)} - ${formatVoc(max)}`;'], ['bad2.js', "const range = '4,88 - 4,95';"]];
  assert.deepEqual(scriptOffences(bad, HYPHEN_RANGE), ['bad.js', 'bad2.js']);
  const good = [['good.js', 'const plan = `План: ${formatVoc(min)}–${formatVoc(max)}`; const width = `${right - left}px`; const year = (2020 - 1980) << 9;']];
  assert.deepEqual(scriptOffences(good, HYPHEN_RANGE), []);
});

test('TXT-4 цитата — в «ёлочках», кавычки внутри — „лапками“', () => {
  assert.equal(quoted('Всё сломано'), '«Всё сломано»');
  assert.equal(quoted('Не работает «Выписка»'), '«Не работает „Выписка“»');
});

test('TXT-4 модули не выводят английские кавычки', () => {
  assert.deepEqual(scriptOffences(SCRIPTS, ENGLISH_QUOTES), []);
});

test('TXT-4 positive control: “ ” в строке обязаны быть пойманы, „лапки“ и комментарий — нет', () => {
  const bad = [['bad.js', 'const text = `“${quote}”`;'], ['bad2.js', "const title = '“Новые”';"]];
  assert.deepEqual(scriptOffences(bad, ENGLISH_QUOTES), ['bad.js', 'bad2.js']);
  const good = [['good.js', "/* “пример” */ const text = `«${quote}»`; const inner = '„Выписка“'; const close = '“';"]];
  assert.deepEqual(scriptOffences(good, ENGLISH_QUOTES), []);
});

test('TXT-5 короткий предлог или союз привязан к следующему слову, коды — нет', () => {
  assert.equal(bindShortWords('% негатива с обратной связью'), `% негатива с${NBSP}обратной связью`);
  assert.equal(bindShortWords('Нет данных за выбранный период'), `Нет данных за${NBSP}выбранный период`);
  assert.equal(bindShortWords('В плане'), `В${NBSP}плане`);
  assert.equal(bindShortWords('Все ФО и КП'), `Все ФО и${NBSP}КП`);
  assert.deepEqual(['VOC ММБ', 'Доля 5★', 'Динамика VOC', ''].map(bindShortWords), ['VOC ММБ', 'Доля 5★', 'Динамика VOC', '']);
});

test('TXT-6 заголовки карточек и служебных состояний выравнивают строки, без автопереноса слов', () => {
  const shell = rules(read('site/css/shell.css'));
  /* Все правила селектора по порядку: позднее переопределяет раннее */
  const body = (selector) => Object.assign({}, ...shell.filter(([name]) => name === selector).map(([, rule]) => declarations(rule)));
  assert.equal(body('.card__title')['text-wrap'], 'balance');
  /* anywhere разрешил бы сжать заголовок слотами до буквы и рвать слово, которое помещается целиком */
  assert.equal(body('.card__title')['overflow-wrap'], 'break-word', 'длинное слово рвётся только если не помещается целиком');
  assert.equal(body('.state__title')['text-wrap'], 'balance');
  assert.deepEqual(autoHyphens(STYLES), []);
});

test('TXT-6 positive control: hyphens: auto обязан быть пойман в любом правиле и написании', () => {
  const bad = [
    ['bad.css', '.title { color: red; hyphens: auto }'],
    ['bad2.css', '.title { -webkit-hyphens: auto; }'],
    ['bad3.css', '.title {hyphens:auto !important}'],
  ];
  assert.deepEqual(autoHyphens(bad), ['bad.css', 'bad2.css', 'bad3.css']);
  assert.deepEqual(autoHyphens([['good.css', '.title { hyphens: manual; } /* hyphens: auto */']]), []);
});

test('TXT-7 поиск событий находит знак минус по дефису с клавиатуры', () => {
  const source = read('site/js/blocks/insights.js');
  assert.match(source, /const normalized = [^\n]*replaceAll\('−', '-'\)/);
});
