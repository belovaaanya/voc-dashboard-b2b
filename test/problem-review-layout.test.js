import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FakeElement, installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';
import { createBlock } from '../site/js/shell/block.js';
import * as problems from '../site/js/blocks/verbatim-cards.js';
import { renderDistribution } from '../site/js/blocks/distribution.js';
installFakeDocument();
globalThis.Node = FakeElement;
const rows = [
  rating({ voc_ccode: 'A', appeal_date: '2026-05-01', mark: 1, segment: 'ММБ', problem: 'Длинная формулировка проблемы, которая должна переноситься целиком' }),
  rating({ voc_ccode: 'B', appeal_date: '2026-05-02', mark: 4, segment: 'КИБ', problem: 'Длинная формулировка проблемы, которая должна переноситься целиком' }),
];
function context() {
  return { analyst: true, rows, slice: rows, previousSlice: [], period: { from: '2026-05-01', to: '2026-05-31' },
    state: { channel: 'АБМ', filters: {}, focus: null }, label: (_, key) => key,
    verbatim: { status: 'ready', data: { items: { A: { client_comment: 'Первый отзыв' }, B: { client_comment: 'Другой отзыв' } } } } };
}
test('J-113, J-114 строка проблемы — жалобы, число комментариев и жалобы по сегментам столбцами; звёзды и дата — у комментария ленты', () => {
  const block = createBlock({ title: 'Топ проблем' });
  problems.renderVerbatimCards(block, context());
  const table = block.element.querySelector('.problem-table');
  const head = [...table.querySelector('thead').lastElementChild.children].map((cell) => cell.textContent);
  const row = table.querySelector('.problem-table__row');
  const name = row.querySelector('.problem-table__name');
  /* J-64: мини-графика жалоб нет ни в строке, ни в её доступном имени */
  assert.equal(row.querySelector('svg.sparkline'), null);
  assert.doesNotMatch(name.getAttribute('aria-label'), /Динамика жалоб/);
  assert.match(name.getAttribute('aria-label'), /2 жалобы за период/);
  assert.match(name.getAttribute('aria-label'), /\. 2 комментария\. Показать комментарии$/);
  assert.equal(row.querySelector('.problem-table__stack strong').textContent, '2');
  const bySegment = Object.fromEntries(['КИБ', 'ММБ'].map((code) => [code, row.children[head.indexOf(code)].textContent]));
  assert.deepEqual(bySegment, { КИБ: '1', ММБ: '1' }, 'жалобы по сегментам — столбцами таблицы');
  assert.equal(row.querySelector('.verbatim-feed__quote'), null, 'цитата — в ленте, а не в строке');
  const entries = block.element.querySelectorAll('.verbatim-feed__item');
  assert.deepEqual(entries.map((entry) => entry.querySelectorAll('.verbatim-card__star--filled').length), [4, 1], 'свежий отзыв первым');
  assert.match(entries[1].querySelector('.verbatim-feed__source').textContent, /01.05.26 · ММБ/);
});

test('J-113, J-114, J-139 раскладка: таблица и лента в два столбца, лента по высоте таблицы, на узком блоке — под таблицей', () => {
  const css = readFileSync(new URL('../site/css/blocks/verbatim.css', import.meta.url), 'utf8');
  const rule = (selector) => css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.>]/g, (char) => `\\${char}`)} \\{([^}]*)\\}`))?.[1] ?? '';
  assert.match(rule('.verbatim-problems'), /grid-template-columns:\s*minmax\(0, 1fr\) calc\(var\(--rail-width\)/);
  assert.doesNotMatch(css, /problem-groups/, 'J-139: списка групп слева нет');
  assert.match(rule('.verbatim-problems'), /align-items:\s*stretch/, 'колонка ленты тянется на высоту таблицы');
  assert.match(rule('.verbatim-problems__feed'), /position:\s*relative/);
  const feed = rule('.verbatim-problems__feed > .verbatim-feed');
  assert.match(feed, /position:\s*absolute/, 'лента не растягивает строку сетки');
  assert.match(feed, /inset:\s*0/);
  assert.match(feed, /overflow-y:\s*auto/, 'лишние комментарии прокручиваются внутри колонки');
  assert.match(css, /\.card--verbatim \.card__body \{\s*container: verbatim-problems \/ inline-size;/, 'контейнер — предок сетки');
  assert.doesNotMatch(css, /\.verbatim-problems \{[^}]*container:/s, 'positive control: сетка себя не запрашивает');
  assert.match(css, /@container verbatim-problems \(max-width: 960px\)\s*\{\s*\.verbatim-problems \{\s*grid-template-columns:\s*minmax\(0, 1fr\)/s);
  assert.match(rule(".problem-table__name\\[aria-pressed='true'\\]"), /font:\s*var\(--type-caption-strong\)/, 'выбор отличается начертанием, а не только цветом');
  for (const cell of ['th', 'td']) {
    assert.match(css, new RegExp(`\\.problem-table__row\\.is-selected (?:th,\\s*\\.problem-table__row\\.is-selected )?${cell} \\{[^}]*background:[^;]*var\\(--row-selected\\)`), `и подложкой строки: ${cell}`);
  }
  assert.doesNotMatch(css, /\.verbatim-card(\[aria-pressed|:hover|--skeleton)/, 'карточек проблем больше нет');
});

test('J-23 distribution renders five at the top and one at the bottom, with their own shares', () => {
  const block = createBlock({ title: 'Распределение оценок' });
  renderDistribution(block, { slice: [rating({ mark: 1 }), rating({ mark: 5 }), rating({ mark: 5 })], analyst: true });
  const items = block.element.querySelectorAll('.distribution-row');
  assert.deepEqual(items.map(n=>Number(n.attributes.class.match(/distribution-row--(\d)/)[1])), [5,4,3,2,1]);
  assert.match(items[0].getAttribute('aria-label'), /66,7/);
  assert.match(items[4].getAttribute('aria-label'), /33,3/);
});

test('J-130, J-137 строка распределения — доля, затем число белым; изменения доли нет', async () => {
  const marks = (list) => list.map((mark) => rating({ mark }));
  const block = createBlock({ title: 'Распределение оценок' });
  renderDistribution(block, { slice: marks([5, 5, 5, 1]), previousSlice: marks([5, 1]), analyst: true });
  const rows = block.element.querySelectorAll('.distribution-row');
  assert.equal(readableText(rows[0].querySelector('.distribution-row__share')), '3', 'J-145: число — своей колонкой');
  assert.match(readableText(rows[0].querySelector('.distribution-row__percent')), /^75,0\s%$/, 'доля — отдельным тихим элементом, без скобок');
  const order = [...rows[0].children].map((child) => (child.getAttribute('class') ?? '').split(' ')[0]);
  assert.ok(order.indexOf('distribution-row__percent') < order.indexOf('distribution-row__share'), 'сначала доля, потом число');
  assert.equal(block.element.querySelector('.distribution-row__change'), null, 'J-137: колонки изменения нет');
  assert.doesNotMatch(rows[0].getAttribute('aria-label'), /к прошлому периоду/);
});
