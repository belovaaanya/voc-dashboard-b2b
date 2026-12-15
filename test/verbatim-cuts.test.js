/** R-49, J-119: разрезы «Топ проблем» — «ФО и проблематика» и ДКО; название строки — значение разреза, доля — треугольником, у цитаты — сегмент. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderVerbatimCards, problemExport, shareTrend, keepPagePosition, heatRank, heatLevel, clampNameWidth, NAME_WIDTH_MIN, NAME_WIDTH_MAX, VERSION_LEGEND, EXPERTISE_QUOTE } = await import('../site/js/blocks/verbatim-cards.js');
const { delta } = await import('../site/js/components/delta.js');
const { buildProblemCards, buildVerbatimRows, PROBLEM_CUTS } = await import('../site/js/core/verbatim.js');

const PERIOD = { from: '2026-05-01', to: '2026-05-31', preset: 'month', complete: true };
const MULTI = [
  { domain: 'ФО 1', problem: 'Проблема 1' },
  { domain: 'ФО 2', problem: 'Проблема 2' },
  { domain: 'ФО 2', problem: 'Проблема 3' },
];
const CURRENT = [
  rating({ voc_ccode: 'M', mark: 1, segment: 'КИБ', domain: 'ФО 1', problem: 'Проблема 1', category: 'Категория А', annotations: MULTI }),
  rating({ voc_ccode: 'A', mark: 2, segment: 'ММБ', domain: 'ФО 1', problem: 'Проблема 1', category: 'Категория А' }),
  rating({ voc_ccode: 'B', mark: 3, segment: 'СБ', domain: 'ФО 3', problem: null, category: null }),
  rating({ voc_ccode: 'C', mark: 5, segment: 'ММБ', domain: 'ФО 3', problem: null, category: '  ' }),
];
const PREVIOUS = [
  rating({ voc_ccode: 'P1', appeal_date: '2026-04-02', domain: 'ФО 1', problem: 'Проблема 1', category: 'Категория А' }),
  rating({ voc_ccode: 'P2', appeal_date: '2026-04-03', domain: 'ФО 3', category: 'Категория А' }),
];
const VERBATIM = { items: Object.fromEntries([...CURRENT, ...PREVIOUS].map(({ voc_ccode: id }) => [id, { client_comment: `Комментарий ${id}` }])) };

const projection = (cut) => buildProblemCards(PREVIOUS, CURRENT, PERIOD, VERBATIM, 'frequent', { cut })
  .map(({ key, count, currentShare }) => [key, count, currentShare]);

test('J-27, J-133 top cards omit undefined problem/category only in their own cut; share base — feedback cases with an identified value', () => {
  const rows = [
    rating({ voc_ccode: 'empty', problem: '  ПРОБЛЕМА   НЕ ОПРЕДЕЛЕНА ', category: 'Нет категории' }),
    rating({ voc_ccode: 'mixed', annotations: [{ problem: 'Проблема не определена' }, { problem: 'Проблема 1' }], category: 'Категория А' }),
    rating({ voc_ccode: 'coded', problem: 'P0', category: 'C0' }),
    rating({ voc_ccode: 'valid', problem: 'Проблема не определена приложением', category: 'Нет категории клиента' }),
  ];
  const reference = { labels: { problem: { P0: 'Проблема не определена' }, category: { C0: 'нет категории' } } };
  const verbatim = { items: Object.fromEntries(rows.map(row => [row.voc_ccode, { client_comment: 'Тестовая цитата' }])) };
  for (const mode of ['frequent', 'emerging']) {
    const cards = cut => buildProblemCards(rows, rows, PERIOD, verbatim, mode, { cut, reference, limit: 20 });
    assert.deepEqual(cards('problem').map(card => card.key).sort(), ['Проблема 1', 'Проблема не определена приложением']);
    assert.deepEqual(cards('category').map(card => card.key).sort(), ['Категория А', 'Нет категории клиента']);
    /* J-133: «empty» и «coded» — без выявленной проблемы и без категории, в базу не входят: 1 из 2 */
    assert.ok([...cards('problem'), ...cards('category')].every(card => card.currentShare === 50 && card.previousShare === 50));
    assert.ok(cards('domain').some(card => card.key === 'Платежи'), 'ФО сохраняется: исключение относится только к указанным разрезам');
  }
});

test('«Невозможно выделить проблему» SHOULD be neither a row nor a part of the share base in problem cuts', () => {
  const marked = (id, problem, rest = {}) => rating({ voc_ccode: id, mark: 1, domain: 'ФО 1', problem, problem_type: 'тех.проблема', ...rest });
  const clear = [marked('a', 'Платёж завис'), marked('b', 'Платёж завис'), marked('c', 'Не приходит код')];
  const vague = [
    marked('v1', '  НЕВОЗМОЖНО   выделить проблему '),
    marked('v2', 'P0'),
    marked('v3', 'Невозможно выделить проблему', { domain: 'без категории' }),
  ];
  const real = marked('d', 'Невозможно выделить проблему оплаты', { domain: 'Без категории' });
  const rows = [...clear, ...vague, real];
  const reference = { labels: { problem: { P0: 'Невозможно выделить проблему' } } };
  const texts = { items: Object.fromEntries(rows.map(({ voc_ccode: id }) => [id, { client_comment: 'Синтетический отзыв' }])) };
  const cards = (source, cut) => buildProblemCards(source, source, PERIOD, texts, 'frequent', { cut, reference, limit: Infinity })
    .map(({ key, name, count, currentShare, previousShare }) => [name ?? key, count, Math.round(currentShare), Math.round(previousShare)])
    .sort(([left], [right]) => left.localeCompare(right, 'ru'));
  for (const cut of ['problem', 'domainProblem']) {
    assert.deepEqual(cards(rows, cut), [
      ['Не приходит код', 1, 33, 33], ['Невозможно выделить проблему оплаты', 1, 0, 0], ['Платёж завис', 2, 67, 67],
    ], `${cut}: база — три оценки с выявленной проблемой; похожее название и «Без категории» остаются строкой`);
  }
  assert.deepEqual(cards(rows, 'domainType'), [['тех.проблема', 3, 100, 100]]);
  assert.equal(buildVerbatimRows(rows, texts, reference).length, rows.length, 'таблица прямой речи исходную метку не теряет');
  assert.ok(buildVerbatimRows(rows, texts, reference).find(({ vocCcode }) => vocCcode === 'v3').problems.includes('Невозможно выделить проблему'));
});

test('J-32 DLP block is hidden in all top cuts without removing facts or other labels', () => {
  const blocked = { problem: 'DLP-блок', domain: 'DLP-блок' };
  const rows = [
    rating({ voc_ccode: 'direct', annotations: [blocked], category: ' DLP-БЛОК ' }),
    rating({ voc_ccode: 'mixed', annotations: [blocked, { problem: 'Обычная проблема', domain: 'Обычный ФО' }], category: 'Обычная категория' }),
    rating({ voc_ccode: 'coded', annotations: [{ problem: 'D0', domain: 'D0' }], category: 'D0' }),
    rating({ voc_ccode: 'near', annotations: [{ problem: 'Ошибка dlp-блок', domain: 'ФО dlp-блок' }], category: 'Категория dlp-блок' }),
  ];
  const reference = { labels: Object.fromEntries(['problem', 'domain', 'category'].map(cut => [cut, { D0: 'dlp‑блок' }])) };
  const verbatim = { items: Object.fromEntries(rows.map(r => [r.voc_ccode, { client_comment: 'Синтетический отзыв' }])) };
  for (const mode of ['frequent', 'emerging']) for (const cut of ['problem', 'domain', 'category']) {
    const cards = buildProblemCards(rows, rows, PERIOD, verbatim, mode, { cut, reference, limit: 20 });
    assert.equal(cards.length, 2, `${mode}/${cut}`);
    assert.ok(cards.every(card => !['D0', 'DLP-блок', ' DLP-БЛОК '].includes(card.key)));
    /* J-133: оценки только с DLP-меткой — без выявленной проблемы и вне базы доли: 1 из 2 */
    assert.ok(cards.every(card => card.currentShare === 50 && card.previousShare === 50));
  }
  assert.equal(buildVerbatimRows(rows, verbatim, reference).length, 4);
  assert.ok(buildVerbatimRows(rows, verbatim, reference).find(r => r.vocCcode === 'direct').problems.includes('DLP-блок'));
});

test('R-49, J-133 разрез «Проблематика»: каждая проблема меток D-58 получает оценку один раз, доля — от кейсов с ОС и выявленной проблемой', () => {
  /* B и C — без проблемы: вне базы, база — 2 */
  assert.deepEqual(projection('problem'), [['Проблема 1', 2, 100], ['Проблема 2', 1, 50], ['Проблема 3', 1, 50]]);
});

test('R-49 разрез «ФО»: две метки одной ФО у оценки считаются один раз', () => {
  assert.deepEqual(projection('domain'), [['ФО 1', 2, 100], ['ФО 2', 1, 50]], 'ФО 3 — только у оценок без проблемы');
  const doubled = { ...PROBLEM_CUTS, domain: (row) => (row.annotations ?? [row]).map(({ domain }) => domain) };
  assert.deepEqual(doubled.domain(CURRENT[0]), ['ФО 1', 'ФО 2', 'ФО 2'], 'positive control: без дедупликации ФО 2 попала бы дважды');
});

test('R-49, J-133 разрез «ДКО»: оценки без категории негатива не входят ни в строки, ни в базу доли', () => {
  assert.deepEqual(projection('category'), [['Категория А', 2, 100]]);
  const [card] = buildProblemCards(PREVIOUS, CURRENT, PERIOD, VERBATIM, 'frequent', { cut: 'category' });
  assert.equal(card.previousShare, 100, 'прошлый период — от той же базы своего периода');
  assert.throws(() => buildProblemCards(PREVIOUS, CURRENT, PERIOD, VERBATIM, 'frequent', { cut: 'role' }), /разрез/);
});

test('R-49 цитата несёт сегмент своей оценки', () => {
  const cards = buildProblemCards(PREVIOUS, CURRENT, PERIOD, VERBATIM, 'frequent', { cut: 'domain' });
  assert.deepEqual(cards.map(({ key, feed }) => [key, feed[0].comment, feed[0].segment]), [
    ['ФО 1', 'Комментарий M', 'КИБ'], ['ФО 2', 'Комментарий M', 'КИБ'],
  ]);
});

function contextFor() {
  const labels = { segment: { КИБ: 'Крупный бизнес', ММБ: 'Малый бизнес' } };
  return {
    rows: [...PREVIOUS, ...CURRENT],
    slice: CURRENT,
    previousSlice: PREVIOUS,
    state: { channel: 'АБМ', filters: {}, focus: null },
    period: PERIOD,
    previousPeriod: { from: '2026-04-01', to: '2026-04-30' },
    periodControl: { manifestPeriod: { from: '2026-04-01', to: '2026-05-31' } },
    label: (dimension, code) => labels[dimension]?.[code] ?? code,
    verbatim: { status: 'ready', data: VERBATIM, error: null },
    requestVerbatim() {},
    /* Раздел «Для аналитика» — все колонки и режимы; главная проверяется отдельно */
    analyst: true,
  };
}

test('J-132 значения нет в прошлом периоде — «было —» без треугольника, у остальных «было N» с треугольником', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const rows = block.element.querySelectorAll('.problem-table__row');
  const was = (row) => readableText(row.querySelector('.problem-table__stack').children[1]);
  /* J-136: треугольник без сравнения невидим, но держит место */
  const arrows = (row) => (row.querySelector('.delta--no-arrow') ? 0 : row.querySelector('.problem-table__share').querySelectorAll('.delta__arrow').length);
  assert.equal(was(rows[0]), 'было 1');
  assert.equal(arrows(rows[0]), 1);
  assert.equal(was(rows[1]), 'было —', 'Проблемы 2 в прошлом периоде нет');
  assert.equal(arrows(rows[1]), 0);
  assert.match(rows[1].querySelector('.problem-table__name').attributes['aria-label'], /за период, в прошлом периоде не было, [\d,]+\s%(, урон −[\d,]+)?\. /);
});

const cutTab = (block, label) => block.element.querySelectorAll('.segmented__tab').find((tab) => tab.dataset.label === label);
/* Сортировка — кнопкой в шапке колонки; шапка перерисовывается, поэтому кнопка ищется заново */
const headOf = (block, label) => block.element.querySelectorAll('.problem-table__head').find((node) => readableText(node).replace(/\s/g, ' ') === label);
const sortBy = (block, label) => headOf(block, label).querySelector('.sort-button');
const nameNodes = (block) => block.element.querySelectorAll('.problem-table__name');
const names = (block) => nameNodes(block).map(readableText);

/* J-139: группа строки — её колонка; списка групп слева нет */
const groupsOf = (block) => block.element.querySelectorAll('.problem-table__group-name').map(readableText);
const contiguous = (list) => list.every((value, index) => index === 0 || value === list[index - 1] || !list.slice(0, index).includes(value));

test('R-49, J-139 название строки — значение разреза, группа — колонкой; разрез и динамика — в строке поиска, сортировка — в шапке', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const groups = block.element.querySelectorAll('.segmented').map((group) => group.attributes['aria-label']);
  assert.deepEqual(groups, ['Вид «Топ проблем»', 'Разрез топа проблем', 'Динамика топа проблем'], 'своего переключателя шага нет — шаг общий у группы аналитики');
  assert.ok(block.element.querySelector('.problem-toolbar').querySelector('.verbatim-search'), 'J-136: переключатели — в строке поиска');
  assert.equal(block.element.querySelector('.problem-groups'), null, 'J-139: списка групп слева нет');
  assert.deepEqual(names(block), ['Проблема 1', 'Проблема 2', 'Проблема 3']);
  assert.ok(nameNodes(block).every((node) => node.attributes.class === 'problem-table__name'), 'J-114: название — простой текст, без тега и тона');
  assert.equal(block.element.querySelectorAll('.problem-table__row').flatMap((row) => row.querySelectorAll('.tag')).length, 0, 'тегов в строках нет (в шапке — только метка «бета» у урона)');
  const heads = () => block.element.querySelectorAll('.problem-table__head').slice(0, 2).map(readableText);
  assert.deepEqual(heads(), ['Проблематика', 'Функ. область'], 'J-128: значение первым, группа — колонкой рядом');
  const total = block.element.querySelectorAll('.problem-table__head').find((node) => readableText(node).startsWith('Жалоб'));
  assert.equal(readableText(total), 'Жалоб', 'J-195: шапка короткая, период «было» — не второй строкой');
  assert.match(total.title, /^Было — за 01\.04\.26\s*–\s*30\.04\.26/, 'J-139: период «было» — в подсказке шапки');
  assert.match(block.element.querySelector('.problem-table__was').title, /^Жалоб за 01\.04\.26\s*–\s*30\.04\.26$/, 'и в подсказке «было» строки');
  assert.ok(!block.element.querySelectorAll('.problem-table__head').map(readableText).includes('Частый триггер'), 'J-139: колонки частого триггера нет');
  const tabsOf = (label) => block.element.querySelectorAll('.segmented').find((group) => group.attributes['aria-label'] === label)
    .querySelectorAll('.segmented__tab').map((tab) => tab.dataset.label);
  const sortable = () => block.element.querySelectorAll('.problem-table__head').filter((node) => node.querySelector('.sort-button')).map((node) => readableText(node).replace(/\s/g, ' '));
  assert.deepEqual(sortable(), ['Проблематика', 'Функ. область', 'Накал'], 'в «Для аналитика» сортируют проблематика, ФО и накал');
  assert.ok(!tabsOf('Разрез топа проблем').includes('Функ. область'), 'отдельной вкладки разреза ФО нет');

  try {
    cutTab(block, 'Категория негатива').dispatch('click');
    assert.deepEqual(names(block), ['Категория А']);
    assert.deepEqual(heads(), ['Категория', 'Группа негатива'], 'J-121: ДКО — категория и её группа негатива');
    assert.deepEqual(groupsOf(block), ['Без группы'], 'категория без группы — под «Без группы»');
    assert.deepEqual(sortable(), ['Категория', 'Группа негатива', 'Накал'], 'у ДКО — категория, группа и накал');
    assert.match(nameNodes(block)[0].attributes['aria-label'], /^Без группы: Категория А\. 2 жалобы за период, было 2, 100,0\s%, доля без изменения(, урон −[\d,]+)?\./);
  } finally {
    cutTab(block, 'Функ. область и проблематика').dispatch('click');
  }
  assert.deepEqual(names(block), ['Проблема 1', 'Проблема 2', 'Проблема 3'], 'positive control: возврат разреза возвращает названия');
});

test('R-49, J-113 у комментария ленты — код сегмента его оценки, полная подпись в подсказке (D-53); жалобы по сегментам у строки', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const source = block.element.querySelectorAll('.verbatim-feed__source').find((node) => node.textContent.includes('КИБ'));
  const shown = source.querySelectorAll('span').find((node) => node.title);
  assert.deepEqual([source.textContent.startsWith('01.05.26 · КИБ'), shown.title, readableText(source).startsWith('01.05.26 · КИБ — Крупный бизнес')], [true, 'Крупный бизнес', true]);
  const head = [...block.element.querySelector('.problem-table').querySelector('thead').lastElementChild.children];
  const column = (code) => head.findIndex((cell) => cell.textContent === code);
  assert.equal(head[column('КИБ')].title, 'Крупный бизнес', 'полная подпись сегмента — в подсказке заголовка');
  const [first] = block.element.querySelectorAll('.problem-table__row');
  assert.deepEqual(['КИБ', 'ММБ'].map((code) => first.children[column(code)].textContent), ['1', '1'], 'жалобы по сегментам — столбцами строки');
  assert.equal(column('СБ'), -1, 'сегмент без жалоб в разрезе — без столбца');
});

test('R-49 тренд доли — стрелка тона (один знак дельты, аудит 13.11): рост доли — плохо, снижение — хорошо', () => {
  const shape = (shareDelta) => {
    const trend = shareTrend(shareDelta);
    const node = delta({ text: '1 %', direction: trend.direction, tone: trend.tone, caption: trend.label, plain: true, triangle: true });
    const svg = [...node.children].find((child) => child.tag === 'svg');
    return [node.attributes.class.match(/tone--\w+/)[0], svg.children[0].attributes.fill, svg.children[0].attributes.d, readableText(node)];
  };
  assert.deepEqual(shape(2), ['tone--negative', 'none', 'M4.5 11.5 11.5 4.5', '1 %, доля выросла']);
  assert.deepEqual(shape(-2), ['tone--positive', 'none', 'M4.5 4.5 11.5 11.5', '1 %, доля снизилась']);
  assert.deepEqual(shape(0).slice(0, 1), ['tone--neutral']);
  assert.deepEqual(shape(null).slice(0, 1), ['tone--neutral']);
  const path = (options) => [...delta({ text: '1 %', direction: 'up', plain: true, ...options }).children].find((child) => child.tag === 'svg').children[0].attributes;
  assert.deepEqual(path({ triangle: true }), path({}), 'прежний triangle рисует ту же стрелку');
});

test('J-29 near-zero share changes use neutral gray inclusively, preserving direction', () => {
  for (const value of [-0.1, -0.01, 0, 0.01, 0.1, 20.1 - 20, 20 - 20.1]) {
    const trend = shareTrend(value);
    assert.equal(trend.tone, 'neutral', `gray for ${value}`);
    assert.equal(trend.direction, value > 0 ? 'up' : value < 0 ? 'down' : 'flat');
  }
  assert.equal(shareTrend(0.100001).tone, 'negative');
  assert.equal(shareTrend(-0.100001).tone, 'positive');
  assert.equal(shareTrend(null).tone, 'neutral');
  assert.equal(shareTrend(-0.05).label, 'доля снизилась');
});

test('R-49 строка рисует долю стрелкой с подписью направления', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const share = block.element.querySelector('.problem-table__share').querySelector('.delta');
  const svg = [...share.children].find((child) => child.tag === 'svg');
  assert.equal(svg.children[0].attributes.fill, 'none', 'контурная стрелка, как у остальных дельт');
  assert.match(readableText(share), /, доля (выросла|снизилась|без изменения)/);
});

test('R-49 разрез «ФО»: метка без проблемы (похвала с ФО) в карточки не входит', () => {
  assert.deepEqual(PROBLEM_CUTS.domain({ mark: 5, domain: 'ФО 1', problem: null }), []);
  assert.deepEqual(PROBLEM_CUTS.domain({ annotations: [{ domain: 'ФО 1', problem: null }, { domain: 'ФО 2', problem: 'П' }] }), ['ФО 2']);
});

/* J-119: «ФО и проблематика» — ФО с тремя частыми проблемами, остальные раскрываются в группе */
/* В fake DOM событие не всплывает: клик по названию доходит до строки, как в браузере */
const click = (node) => { for (let current = node; current; current = current.parentElement) current.dispatch('click'); };
const GROUPED = [
  ...['П1', 'П1', 'П1', 'П1', 'П1', 'П2', 'П2', 'П2', 'П2', 'П3', 'П3', 'П3', 'П4', 'П4', 'П5'].map((problem, index) => rating({ voc_ccode: `A${index}`, mark: 1, domain: 'ФО А', problem })),
  ...['Б1', 'Б1', 'Б2'].map((problem, index) => rating({ voc_ccode: `B${index}`, mark: 2, domain: 'ФО Б', problem })),
  rating({ voc_ccode: 'N0', mark: 1, domain: null, problem: 'Без области' }),
  rating({ voc_ccode: 'U0', mark: 1, domain: 'ФО Б', problem: 'Проблема не определена' }),
  rating({ voc_ccode: 'D0', mark: 1, domain: 'DLP-блок', problem: 'Скрытая пара' }),
];
const GROUPED_TEXTS = { items: Object.fromEntries(GROUPED.map((row) => [row.voc_ccode, { client_comment: `Отзыв ${row.voc_ccode}` }])) };

test('J-119 разрез domainProblem — пара ФО и проблемы; без ФО — «Без ФО», служебная проблема скрыта', () => {
  const cards = buildProblemCards([], GROUPED, PERIOD, GROUPED_TEXTS, 'frequent', { cut: 'domainProblem', limit: Infinity });
  assert.deepEqual(cards.map(({ domain, problem, count }) => [domain, problem, count]).slice(0, 3), [['ФО А', 'П1', 5], ['ФО А', 'П2', 4], ['ФО А', 'П3', 3]]);
  assert.ok(cards.some(({ domain, problem }) => domain === 'Без функ. области' && problem === 'Без области'));
  assert.ok(!cards.some(({ problem }) => /не определена/i.test(problem)), 'проблема не определена — не строка таблицы');
  assert.ok(!cards.some(({ domain }) => domain === 'DLP-блок'), 'J-32: скрытая метка ФО прячет пару');
  assert.ok(cards.every(({ key, domain, problem }) => key.startsWith(domain) && key.endsWith(problem)));
});

test('J-128, J-139 таблица — список по убыванию жалоб; «ФО» — группами по их частотности, внутри — по жалобам', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, { ...contextFor(), rows: GROUPED, slice: GROUPED, previousSlice: [], verbatim: { status: 'ready', data: GROUPED_TEXTS, error: null } });
  const cards = buildProblemCards([], GROUPED, PERIOD, GROUPED_TEXTS, 'frequent', { cut: 'domainProblem', limit: Infinity });
  const expected = [...cards].sort((left, right) => right.count - left.count).map(({ name }) => name);
  assert.deepEqual(names(block), expected.slice(0, 10), 'плоский список, по убыванию жалоб');
  assert.equal(nameNodes(block)[0].getAttribute('aria-pressed'), 'true', 'первая проблема выбрана сразу');
  try {
    sortBy(block, 'Функ. область').dispatch('click');
    block.element.querySelector('.verbatim-problems__more')?.dispatch('click');
    const groups = groupsOf(block);
    assert.ok(contiguous(groups), 'строки одной ФО идут подряд');
    const unique = new Map();
    for (const card of cards) unique.set(card.group, new Set([...(unique.get(card.group) ?? []), ...card.rows]));
    const order = [...new Set(groups)];
    const complaints = order.filter((name) => name !== 'Без функ. области').map((name) => unique.get(name).size);
    assert.deepEqual(complaints, [...complaints].sort((left, right) => right - left), 'ФО — по числу уникальных жалоб');
    if (order.includes('Без функ. области')) assert.equal(order.at(-1), 'Без функ. области', '«Без ФО» — после групп жалоб');
    assert.notDeepEqual(names(block).slice(0, 10), expected.slice(0, 10), 'positive control: порядок изменился');
  } finally {
    sortBy(block, 'Проблематика').dispatch('click');
  }
  assert.deepEqual(names(block).slice(0, 10), expected.slice(0, 10), 'возврат — снова по жалобам');
});

test('J-521: сортировка кликом в шапке — треугольник направления, повторный клик — по возрастанию, «Без ФО» — в конце', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, { ...contextFor(), rows: GROUPED, slice: GROUPED, previousSlice: [], verbatim: { status: 'ready', data: GROUPED_TEXTS, error: null } });
  const cards = buildProblemCards([], GROUPED, PERIOD, GROUPED_TEXTS, 'frequent', { cut: 'domainProblem', limit: Infinity });
  const counts = new Map(cards.map(({ name, count }) => [name, count]));
  const sortOf = (label) => headOf(block, label).getAttribute('aria-sort') || null;
  assert.equal(sortOf('Проблематика'), 'descending', 'по умолчанию — сначала частые');
  assert.ok(sortBy(block, 'Проблематика').querySelector('.sort-button__direction'), 'у активной колонки — треугольник');
  assert.equal(sortBy(block, 'Функ. область').querySelector('.sort-button__direction'), null, 'у неактивной треугольника нет');
  assert.match(sortBy(block, 'Проблематика').getAttribute('aria-label'), /по возрастанию$/, 'имя кнопки называет направление после нажатия');
  try {
    sortBy(block, 'Проблематика').dispatch('click');
    assert.equal(sortOf('Проблематика'), 'ascending');
    const ascending = names(block).map((name) => counts.get(name));
    assert.deepEqual(ascending, [...ascending].sort((left, right) => left - right), 'по возрастанию жалоб');
    assert.ok(ascending[0] < Math.max(...counts.values()), 'positive control: первой стоит не самая частая');
    sortBy(block, 'Функ. область').dispatch('click');
    assert.equal(sortOf('Функ. область'), 'descending', 'новая колонка — сначала частые');
    assert.equal(sortOf('Проблематика'), null, 'aria-sort — только у активной колонки');
    assert.deepEqual(names(block), ['П1', 'П2', 'П3', 'П4', 'П5', 'Б1', 'Б2', 'Без области']);
    sortBy(block, 'Функ. область').dispatch('click');
    assert.equal(sortOf('Функ. область'), 'ascending');
    assert.deepEqual(names(block), ['Б2', 'Б1', 'П5', 'П4', 'П3', 'П2', 'П1', 'Без области'], 'редкие ФО первыми, внутри — редкие; «Без ФО» — по-прежнему в конце');
  } finally {
    sortBy(block, 'Проблематика').dispatch('click');
  }
  assert.equal(sortOf('Проблематика'), 'descending', 'другая колонка после «Функ. область» — снова сначала частые');
});

/* 12 тем по убыванию жалоб: таблица показывает 10, книга — все */
const MANY = Array.from({ length: 12 }, (_, topic) => Array.from({ length: 12 - topic }, (_, index) => rating({
  voc_ccode: `M${topic}-${index}`, mark: 1, domain: 'ФО М', problem: `Тема ${String(topic + 1).padStart(2, '0')}`,
}))).flat();
const MANY_TEXTS = { items: Object.fromEntries(MANY.map((row) => [row.voc_ccode, { client_comment: `Отзыв ${row.voc_ccode}` }])) };

test('J-521: «Скачать» в шапке — книга со всеми строками в порядке сортировки, параметры — разрез, шаг, сортировка', async (t) => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, { ...contextFor(), rows: MANY, slice: MANY, previousSlice: [], verbatim: { status: 'ready', data: MANY_TEXTS, error: null } });
  const action = block.element.querySelectorAll('.card__action').find((node) => node.dataset.action === 'download');
  assert.ok(action, 'кнопка скачивания — в шапке карточки, как у «Динамики VOC» и ключевых срезов');
  assert.equal(names(block).length, 10, 'positive control: в таблице — первая порция');
  let blob;
  t.mock.method(URL, 'createObjectURL', (value) => {
    blob = value;
    return 'blob:test';
  });
  t.mock.method(URL, 'revokeObjectURL', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const create = document.createElement.bind(document);
  t.mock.method(document, 'createElement', (tag) => Object.assign(create(tag), { click() {} }));
  const book = async () => {
    block.element.querySelectorAll('.card__action').find((node) => node.dataset.action === 'download').dispatch('click');
    return new TextDecoder().decode(await blob.arrayBuffer()).replace(/\s/g, ' ');
  };
  const text = await book();
  for (const expected of ['Топ проблем', 'Разрез', 'Функ. область и проблематика', 'Сортировка', 'Проблематика по частотности — по убыванию', 'Тема 12']) {
    assert.ok(text.includes(expected), `в книге есть «${expected}»`);
  }
  assert.ok(text.indexOf('Тема 01') < text.indexOf('Тема 12'), 'сначала частые — как на экране');
  try {
    sortBy(block, 'Проблематика').dispatch('click');
    const ascending = await book();
    assert.ok(ascending.indexOf('Тема 12') < ascending.indexOf('Тема 01'), 'после смены сортировки — в новом порядке');
    assert.ok(ascending.includes('Проблематика по частотности — по возрастанию'));
  } finally {
    sortBy(block, 'Проблематика').dispatch('click');
  }
});

test('problemExport: строка книги — название, группа, жалобы, доля и шаги выбранной динамики числами', () => {
  const cards = buildProblemCards([], MANY, PERIOD, MANY_TEXTS, 'frequent', { cut: 'domainProblem', limit: Infinity });
  const buckets = [{ from: '2026-05-01', to: '2026-05-15' }, { from: '2026-05-16', to: '2026-05-31' }];
  const columns = { metric: 'count', analyst: false, previousPeriod: null, buckets, bucketGaps: [0, 0] };
  const item = { ...cards[0], buckets: [{ count: 12 }, { count: 0 }] };
  const { header, rows, extra } = problemExport(contextFor(), { rows: [item], columns, base: null });
  assert.deepEqual(header.slice(0, 4).map((text) => text.replace(/\s/g, ' ')), ['Проблематика', 'Функ. область', 'Жалоб', 'Доля, %'], 'без прошлого периода — без «Было» и изменения доли');
  assert.equal(header.length, 4 + buckets.length, 'колонка на каждый шаг');
  assert.deepEqual(rows[0].slice(0, 3), ['Тема 01', 'ФО М', 12]);
  assert.deepEqual(rows[0].slice(4), [12, null], 'шаг без жалоб — пустая ячейка, как прочерк на экране');
  assert.ok(extra.some(([name, value]) => name === 'Шаг' && value === 'Недели'));
});

test('J-120, J-128 колонки сегментов — только ММБ, СБ, КИБ как у карточек метрик; прочих и «без сегмента» колонок нет', () => {
  const mixed = [
    ...Array.from({ length: 5 }, (_, index) => rating({ voc_ccode: `K${index}`, mark: 1, segment: 'КИБ', domain: 'ФО', problem: 'П' })),
    ...Array.from({ length: 3 }, (_, index) => rating({ voc_ccode: `X${index}`, mark: 1, segment: 'ДРУГОЙ', domain: 'ФО', problem: 'П' })),
    rating({ voc_ccode: 'NA0', mark: 1, segment: 'N/A', domain: 'ФО', problem: 'П' }),
    rating({ voc_ccode: 'S0', mark: 1, segment: 'СБ', domain: 'ФО', problem: 'П' }),
    rating({ voc_ccode: 'M0', mark: 1, segment: 'ММБ', domain: 'ФО', problem: 'П' }),
    rating({ voc_ccode: 'N0', mark: 1, segment: null, domain: 'ФО', problem: 'П' }),
  ];
  const texts = { items: Object.fromEntries(mixed.map((row) => [row.voc_ccode, { client_comment: `Отзыв ${row.voc_ccode}` }])) };
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, { ...contextFor(), rows: mixed, slice: mixed, previousSlice: [], verbatim: { status: 'ready', data: texts, error: null } });
  const heads = block.element.querySelectorAll('.problem-table__head').map(readableText);
  const start = heads.indexOf('ММБ');
  assert.deepEqual(heads.slice(start, start + 4), ['ММБ', 'СБ', 'КИБ', 'iOS'], 'КИБ с большинством жалоб — всё равно третьим; прочих сегментов колонкой нет');
  assert.ok(!heads.includes('ДРУГОЙ') && !heads.includes('N/A'), 'новые коды и N/A — не колонки');
  assert.ok(!heads.some((text) => /^Без сегм/.test(text)), 'J-128: колонки «без сегмента» нет');
  assert.equal(readableText(block.element.querySelector('.problem-table__stack').children[0]), '12', 'оценки без сегмента, N/A и прочих сегментов — в общем числе жалоб');
});

/* J-121: ДКО — группа негатива и категории; клик по группе раскрывает её и показывает в ленте все её комментарии */
const NEGATIVE = [
  ...['К1', 'К1', 'К1', 'К2', 'К2', 'К3', 'К4'].map((category, index) => rating({ voc_ccode: `G${index}`, mark: 1, category, category_group: 'Группа 1', appeal_date: `2026-05-${String(10 + index).padStart(2, '0')}` })),
  rating({ voc_ccode: 'H0', mark: 2, category: 'Л1', category_group: 'Группа 2' }),
];
const NEGATIVE_TEXTS = { items: Object.fromEntries(NEGATIVE.map((row) => [row.voc_ccode, { client_comment: `Отзыв ${row.voc_ccode}` }])) };

test('J-121, J-139 ДКО — категория и группа негатива колонкой; «Группы» держит категории группы вместе', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  const ctx = { ...contextFor(), rows: NEGATIVE, slice: NEGATIVE, previousSlice: [], verbatim: { status: 'ready', data: NEGATIVE_TEXTS, error: null } };
  renderVerbatimCards(block, ctx);
  try {
    cutTab(block, 'Категория негатива').dispatch('click');
    const quotes = () => block.element.querySelectorAll('.verbatim-feed__quote').map((node) => node.textContent);
    assert.deepEqual(names(block), ['К1', 'К2', 'К3', 'К4', 'Л1'], 'по убыванию жалоб, при равенстве — по ключу');
    assert.deepEqual(quotes(), ['«Отзыв G2»', '«Отзыв G1»', '«Отзыв G0»'], 'сначала лента первой категории');
    sortBy(block, 'Группа негатива').dispatch('click');
    assert.ok(contiguous(groupsOf(block)), 'категории группы — подряд');
    assert.deepEqual(groupsOf(block), ['Группа 1', 'Группа 1', 'Группа 1', 'Группа 1', 'Группа 2']);
    sortBy(block, 'Категория').dispatch('click');
  } finally {
    cutTab(block, 'Функ. область и проблематика').dispatch('click');
  }
});

test('J-142 итог за период — жалобы с долей и урон всегда; динамика — жалобы, доля или урон, по умолчанию — главная метрика разреза', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, { ...contextFor(), rows: GROUPED, slice: GROUPED, previousSlice: [], verbatim: { status: 'ready', data: GROUPED_TEXTS, error: null } });
  const tab = (label) => block.element.querySelectorAll('.segmented__tab').find((node) => node.dataset.label === label);
  const selected = () => block.element.querySelectorAll('.segmented__tab').filter((node) => node.getAttribute('aria-selected') === 'true').map((node) => node.dataset.label);
  const headRow = () => [...block.element.querySelector('.problem-table').querySelector('thead').lastElementChild.children];
  const heads = () => headRow().map(readableText);
  const steps = () => block.element.querySelector('.problem-table__row').querySelectorAll('.problem-table__step').map(readableText);
  assert.ok(selected().includes('Частотность'), 'у ФО и проблематики динамика — частотность');
  assert.deepEqual(block.element.querySelectorAll('.segmented').find((group) => group.attributes['aria-label'] === 'Динамика топа проблем')
    .querySelectorAll('.segmented__tab').map((node) => node.dataset.label), ['Частотность', 'Доля', 'Урон']);
  assert.equal(block.element.querySelector('.problem-table__step-sub'), null, 'в «Частотности» значение и есть число жалоб — подписи нет');
  assert.deepEqual(heads().slice(2, 5), ['Жалоб', 'Доля', 'Урон бета'], 'J-195: доля — своей колонкой; урон — за ней, в итоге за период всегда');
  assert.ok(!heads().includes('Доля негатива'), 'отдельной колонки доли негатива нет — она в подсказке урона');
  assert.match(headRow()[4].title, /Размечено [\d,]+\s% оценок 1–4/, 'покрытие разметкой — в подсказке урона');
  const damage = block.element.querySelector('.problem-table__damage');
  assert.match(readableText(damage), /^−\d,\d{3}$/);
  assert.match(damage.title, /Доля негатива [\d,]+\s%/);
  assert.match(damage.title, /меньше 10 жалоб — доля неустойчива/);
  assert.equal(heads().indexOf('Есть ли закономерность?') + 1, headRow().findIndex((node) => node.classList.contains('problem-table__step--first')), 'шаги — после итога');
  assert.ok(steps().every((text) => /^\d+$|^—$/.test(text)));
  const parts = [...block.element.querySelector('.problem-table').querySelector('thead').children[0].children].map(readableText);
  /* Над названием — закреплённая пустая ячейка, над группой — пустая обычная: подписи частей уходят под колонку */
  assert.deepEqual(parts, ['', '', 'За период', 'Динамика · частотность по неделям']);
  try {
    tab('Урон').dispatch('click');
    assert.ok(steps().some((text) => /^−\d,\d{3}\d+ жалоб/.test(text)), 'урон по шагам, под ним — число жалоб');
    assert.equal(heads()[4], 'Урон бета', 'итог от динамики не зависит');
    tab('Доля').dispatch('click');
    assert.ok(steps().some((text) => /%\d+ жалоб/.test(text)), 'доля по шагам, под ней — число жалоб');
    assert.ok(block.element.querySelectorAll('.problem-step-pill').every((pill) => !pill.style.getPropertyValue('--heat-strength') && !pill.classList.contains('heatmap-cell--bad')), 'доля — без цвета: цветом только средний VOC и урон');
    tab('Категория негатива').dispatch('click');
    assert.ok(selected().includes('Урон'), 'у ДКО по умолчанию — урон');
    tab('Функ. область и проблематика').dispatch('click');
    assert.ok(selected().includes('Частотность'), 'смена разреза возвращает умолчание');
  } finally {
    tab('Функ. область и проблематика')?.dispatch('click');
    tab('Частотность')?.dispatch('click');
  }
});

/* J-123: позитив — отдельной зелёной группой в конце; «Без сегмента» и пустой сегмент — одна колонка; `And` — Android */
const PRAISE = [
  ...['П1', 'П1', 'П2'].map((problem, index) => rating({ voc_ccode: `C${index}`, mark: 1, domain: 'ФО А', problem, problem_type: 'тех.проблема', device_os: index ? 'And' : 'ios', segment: index ? 'Без сегмента' : null })),
  ...['Хвалят скорость', 'Хвалят скорость'].map((problem, index) => rating({ voc_ccode: `G${index}`, mark: 5, domain: 'ФО А', problem, problem_type: 'Позитив' })),
];
const PRAISE_TEXTS = { items: Object.fromEntries(PRAISE.map((row) => [row.voc_ccode, { client_comment: `Отзыв ${row.voc_ccode}` }])) };

test('J-123, J-139 позитив — строками после жалоб, рост доли — хорошо', () => {
  const cards = buildProblemCards([], PRAISE, PERIOD, PRAISE_TEXTS, 'frequent', { cut: 'domainProblem', limit: Infinity });
  const praise = cards.find(({ name }) => name === 'Хвалят скорость');
  assert.equal(praise.group, 'Позитив', 'похвала — не под своей ФО');
  assert.equal(praise.positive, true);
  assert.ok(cards.filter(({ group }) => group === 'ФО А').every(({ positive }) => !positive));
  assert.deepEqual([shareTrend(1, { positive: true }).tone, shareTrend(1).tone], ['positive', 'negative']);

  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, { ...contextFor(), rows: PRAISE, slice: PRAISE, previousSlice: [], verbatim: { status: 'ready', data: PRAISE_TEXTS, error: null } });
  assert.equal(names(block).at(-1), 'Хвалят скорость', 'J-139: похвала — после жалоб, хотя её больше');
  const heads = block.element.querySelectorAll('.problem-table__head').map(readableText);
  assert.ok(!heads.some((text) => /^Без сегм/.test(text)), 'J-128: колонки «без сегмента» нет');
  const complaint = block.element.querySelector('.problem-table__row');
  const at = (title) => readableText(complaint.children[heads.findIndex((text) => text.startsWith(title))]);
  assert.deepEqual([at('iOS'), at('Android')], ['1', '1'], '`And` считается как Android');
  assert.ok(block.element.querySelectorAll('.problem-table__row').at(-1).classList.contains('problem-table__row--positive'), 'строка позитива помечена');
});

test('J-125 заголовок ленты — служебная строка сверху, название проблемы под ней', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const title = block.element.querySelector('.verbatim-feed__title');
  assert.deepEqual([...title.children].map((node) => (node.tagName ?? node.tag).toLowerCase()), ['small', 'span'], 'служебная строка — первой');
  assert.match(readableText(title.children[0]), /комментари/);
  assert.equal(readableText(title.children[1]), readableText(block.element.querySelector('.problem-table__name[aria-pressed="true"]')), 'название — выбранной проблемы');
});

test('J-130 поиск по проблематике сужает таблицу по вхождению в название и группу; пустой результат — строкой', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, { ...contextFor(), rows: GROUPED, slice: GROUPED, previousSlice: [], verbatim: { status: 'ready', data: GROUPED_TEXTS, error: null } });
  const input = block.element.querySelector('.verbatim-search__input');
  const type = (text) => { input.value = text; input.dispatch('input'); };
  try {
    const all = names(block);
    type('п1');
    assert.deepEqual(names(block), ['П1'], 'без учёта регистра');
    type('фо б');
    assert.deepEqual(names(block), ['Б1', 'Б2'], 'и по названию группы');
    type('нет такого');
    assert.deepEqual(names(block), []);
    assert.match(readableText(block.element.querySelector('.problem-table__empty')), /Нет проблем по поиску/);
    type('');
    assert.deepEqual(names(block), all, 'positive control: пустой поиск возвращает всё');
  } finally {
    type('');
  }
});

test('J-181 поиск без совпадений переживает следующую отрисовку: пустая строка на все колонки, блок не падает', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  const context = () => ({ ...contextFor(), rows: GROUPED, slice: GROUPED, previousSlice: [], verbatim: { status: 'ready', data: GROUPED_TEXTS, error: null } });
  renderVerbatimCards(block, context());
  const input = () => block.element.querySelector('.verbatim-search__input');
  const type = (text) => { input().value = text; input().dispatch('input'); };
  const columns = () => block.element.querySelector('.problem-table').tHead.lastElementChild.children.length;
  try {
    type('нет такого');
    /* Запрос живёт до закрытия страницы (J-130): смена канала или фильтра рисует блок уже с пустым результатом */
    assert.doesNotThrow(() => renderVerbatimCards(block, context()));
    const empty = block.element.querySelector('.problem-table__empty');
    assert.ok(empty, 'строка «Нет проблем по поиску»');
    assert.equal(empty.colSpan, columns(), 'пустая строка — на все колонки таблицы');
    assert.ok(columns() > 1, 'positive control: у таблицы больше одной колонки');
  } finally {
    type('');
  }
});

test('карточка выбранной проблемы — над таблицей, во всю ширину блока; кнопки ленты и колонки справа нет', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  assert.equal(block.element.querySelector('.side-toggle'), null, 'кнопки «Отзывы» нет: ленты справа больше нет');
  assert.equal(block.element.querySelector('.verbatim-problems'), null, 'двух колонок «таблица и лента» нет');
  const column = [...block.element.querySelector('.verbatim-problems__list').children];
  const at = (className) => column.findIndex((node) => node.classList.contains(className) || node.querySelector(`.${className}`));
  assert.ok(at('problem-spotlight') >= 0, 'карточка выбранной проблемы — в колонке блока');
  assert.ok(at('problem-spotlight') < at('problem-table-scroll'), 'над таблицей');
  assert.ok(at('problem-toolbar') < at('problem-spotlight'), 'под строкой поиска и переключателей');
  const spotlight = block.element.querySelector('.problem-spotlight');
  assert.equal(spotlight.getAttribute('aria-label'), 'Выбранная проблема: Проблема 1');
  assert.deepEqual(spotlight.querySelectorAll('.problem-spotlight__term').map(readableText), ['Жалоб', 'Доля', 'Урон бета'], 'жалобы, доля и у аналитика — урон с меткой «бета», как у колонки');
  const trend = spotlight.querySelector('.problem-spotlight__trend');
  assert.equal(readableText(trend.querySelector('.problem-spotlight__caption')), 'Частотность по неделям');
  assert.equal(trend.querySelector('.sparkline'), null, 'J-521: линии нет — столбики');
  const bars = trend.querySelector('.column-bars');
  assert.ok(bars, 'динамика — общий компонент columnBars');
  const columns = bars.querySelectorAll('.column-bars__column');
  assert.equal(columns.length, 5, 'столбик на каждую неделю мая');
  assert.ok(columns.every((column) => column.children[0].attributes.class === 'column-bars__value' && column.children[1].attributes.class.startsWith('column-bars__bar')),
    'число — над столбиком в потоке колонки: у самого высокого не обрезается');
  assert.ok(columns.every((column) => /^[0-9]/.test(readableText(column.children[0]))), 'при пяти шагах подписаны все столбики');
  assert.ok(columns.every((column) => column.title), 'точное значение и шаг — ещё и в подсказке столбика');
});

test('J-521: динамика в таблице — только числами в колонках шагов, без линии и переключателя вида', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const row = block.element.querySelector('.problem-table__row');
  assert.ok(row.querySelectorAll('.problem-table__step').length > 0, 'колонка на шаг');
  assert.equal(block.element.querySelector('.problem-table').querySelectorAll('.sparkline').length, 0, 'линий в таблице нет');
  const labels = block.element.querySelectorAll('.segmented').map((group) => group.attributes['aria-label']);
  assert.ok(labels.includes('Разрез топа проблем'), 'positive control: переключатели находятся по имени');
  assert.ok(!labels.includes('Вид динамики топа проблем'), 'переключателя «График / Числа» нет');
  const head = block.element.querySelector('.problem-table').querySelector('thead');
  assert.equal(readableText(head.children[0].lastElementChild), 'Динамика · частотность по неделям', 'подпись части над колонками шагов');
});

test('ДКО: по умолчанию урон — крупно, жалобы шага под ним, подсветка по урону', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  try {
    cutTab(block, 'Категория негатива').dispatch('click');
    const both = block.element.querySelector('.problem-table__step--with-count');
    assert.ok(both, 'шаг — двумя числами');
    assert.match(readableText(both.querySelector('.problem-table__step-main')), /^−\d,\d{3}$/, 'урон крупно');
    assert.match(readableText(both.querySelector('.problem-table__step-sub')), /^\d+ жалоб/, 'жалобы шага под ним');
    const pill = both.querySelector('.problem-step-pill');
    assert.ok(pill.style.getPropertyValue('--heat-strength'), 'подсветка — по урону, свечением пилюли');
    assert.equal(both.style.getPropertyValue('--step-heat') || '', '', 'сама ячейка таблицы без заливки');
  } finally {
    cutTab(block, 'Функ. область и проблематика').dispatch('click');
  }
});

test('J-195: «Когда чаще» — закономерность строкой, слева; круг версии объяснён легендой у АБМ', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const peak = block.element.querySelector('.problem-table__peak');
  assert.equal(readableText(peak), '—', 'мало жалоб — серый прочерк, без подписи');
  assert.ok(peak.classList.contains('problem-table__none'), 'прочерк серым');
  assert.match(peak.title, /Меньше 20 жалоб/);
  assert.ok(block.element.querySelector('.problem-table__peak-head'), 'шапка «Когда чаще» выровнена с ячейками');
  assert.match(readableText(block.element.querySelector('.problem-table__legend')), new RegExp(VERSION_LEGEND));
  renderVerbatimCards(block, { ...contextFor(), state: { channel: 'НИБ', filters: {}, focus: null } });
  assert.equal(block.element.querySelector('.problem-table__legend'), null, 'без колонок версий легенды нет');
});

test('J-195: перерисовка по действию в блоке держит блок на том же месте экрана', () => {
  let top = 500;
  const moves = [];
  const frames = [];
  const root = { style: { minHeight: '' }, scrollHeight: 3000 };
  const view = {
    document: { documentElement: root },
    scrollBy: (x, y) => { moves.push(y); top -= y; },
    requestAnimationFrame: (callback) => frames.push(callback),
  };
  const anchor = { ownerDocument: { defaultView: view }, isConnected: true, getBoundingClientRect: () => ({ top }) };
  keepPagePosition(anchor, () => {
    assert.equal(root.style.minHeight, '3000px', 'на время перерисовки страница держит высоту');
    top = 100;
  });
  assert.deepEqual(moves, [-400], 'блок вернулся на место сразу');
  top = 80;
  frames.forEach((callback) => callback());
  assert.equal(top, 500, 'и после фокуса нового таба — перед кадром');
  assert.deepEqual(moves, [-400, -420]);
  assert.equal(root.style.minHeight, '', 'удержание высоты снято');
  root.style.minHeight = '';
  keepPagePosition(anchor, () => {});
  frames.at(-1)();
  assert.deepEqual(moves, [-400, -420], 'без сдвига прокрутка не трогается');
  /* Два клика в один кадр: страница выросла между ними — удержание всё равно снимается до исходного */
  frames.length = 0;
  keepPagePosition(anchor, () => {});
  root.scrollHeight = 3500;
  keepPagePosition(anchor, () => {});
  assert.equal(root.style.minHeight, '3500px');
  frames.forEach((callback) => callback());
  assert.equal(root.style.minHeight, '', 'вложенные вызовы не оставляют высоту');
});

test('J-195: поиск — высотой контролов, между колонками таблицы 24', () => {
  const css = readFileSync(new URL('../site/css/blocks/verbatim.css', import.meta.url), 'utf8');
  const field = readFileSync(new URL('../site/css/components/search-field.css', import.meta.url), 'utf8');
  assert.match(field, /\.search-field__input \{[^}]*height: var\(--control-height\)/);
  assert.match(css, /\.problem-table th,\n\.problem-table td \{[^}]*padding: var\(--space-4\) var\(--space-3\)/);
});

/* Разметка со справочником проблематик: ключ problem_id, название problem_final, группа domain_final, цитата строки */
const MARKED = [
  /* Две строки разметки одной проблематики у одного обращения, разные формулировки и ФО разметчика */
  rating({ voc_ccode: 'Q1', mark: 1, domain: 'ФО старая', problem: 'Кешбэк не начислен', problem_id: 'P1', domain_final: 'Лояльность',
    annotations: [
      { domain: 'ФО старая', problem: 'Кешбэк не начислен', problem_id: 'P1', problem_final: 'Нет нужных категорий кешбэка', domain_final: 'Лояльность' },
      { domain: 'Лояльность', problem: 'Мало категорий', problem_id: 'P1', problem_final: 'Нет нужных категорий кешбэка' },
      { domain: 'Платежи', problem: 'Платёж завис', problem_id: 'P2', problem_final: 'Платёж завис' },
    ] }),
  /* Жалоба только в экспертизе: комментария клиента нет, цитата — фрагмент экспертизы */
  rating({ voc_ccode: 'Q2', mark: 2, domain: 'Другая ФО', problem: 'Категории кешбэка', problem_id: 'P1', problem_final: 'Нет нужных категорий кешбэка', domain_final: 'Лояльность' }),
  /* Метка без problem_id (прежняя разметка): встаёт в проблематику с тем же названием */
  rating({ voc_ccode: 'Q3', mark: 1, domain: 'Лояльность', problem: 'Нет нужных категорий кешбэка' }),
];
const MARKED_TEXTS = { items: {
  Q1: { client_comment: 'Общий комментарий обращения', quotes: { P1: { text: 'Цитата про кешбэк' }, P2: { text: 'Цитата про платёж' } } },
  Q2: { client_comment: null, oslk_expertise_name: 'Экспертиза', quotes: { P1: { text: 'Фрагмент про категории', expertise: true } } },
  Q3: { client_comment: 'Без ключа' },
} };

test('problem_id: строка — проблематика справочника под итоговой ФО, обращение — один раз; метка без ключа — по названию', () => {
  const cards = buildProblemCards([], MARKED, PERIOD, MARKED_TEXTS, 'frequent', { cut: 'domainProblem', limit: Infinity });
  assert.deepEqual(cards.map(({ group, name, count, problemId }) => [group, name, count, problemId]),
    [['Лояльность', 'Нет нужных категорий кешбэка', 3, 'P1'], ['Платежи', 'Платёж завис', 1, 'P2']]);
  const cashback = cards[0];
  assert.deepEqual(cashback.feed.map(({ id, comment, expertise }) => [id, comment, expertise ?? false]), [
    ['Q1', 'Цитата про кешбэк', false],
    ['Q3', 'Без ключа', false],
    ['Q2', 'Фрагмент про категории', true],
  ], 'цитата строки разметки, а не комментарий; обращение без комментария клиента — в ленте');
  assert.equal(cards[1].feed[0].comment, 'Цитата про платёж', 'у второй проблематики того же обращения — своя цитата');

  const legacy = MARKED.map(({ problem_id: _id, annotations, ...row }) => ({ ...row, ...(annotations ? { annotations: annotations.map(({ problem_id: _key, ...rest }) => rest) } : {}) }));
  const old = buildProblemCards([], legacy, PERIOD, MARKED_TEXTS, 'frequent', { cut: 'domainProblem', limit: Infinity });
  assert.ok(old.some(({ group, name }) => group === 'ФО старая' && name === 'Кешбэк не начислен'), 'без problem_id — прежнее поведение: problem и domain');
  assert.ok(old.every(({ problemId }) => problemId === undefined));
});

test('problem_id: «Невозможно выделить проблему» в названии справочника — не строка и вне базы доли, какой бы ни была формулировка', () => {
  const keyed = (id, problem, problemId, final) => rating({ voc_ccode: id, mark: 1, domain: 'ФО', problem, problem_type: 'тех.проблема', problem_id: problemId, problem_final: final });
  const rows = [
    keyed('K1', 'Платёж завис', 'P1', 'Платёж не проходит'),
    keyed('K2', 'Плохо', 'P9', 'Невозможно выделить проблему'),
    keyed('K3', 'Невозможно выделить проблему', 'P2', 'Не приходит код'),
  ];
  const texts = { items: Object.fromEntries(rows.map(({ voc_ccode: id }) => [id, { client_comment: 'Синтетический отзыв' }])) };
  const cards = (cut) => buildProblemCards([], rows, PERIOD, texts, 'frequent', { cut, limit: Infinity }).map(({ name, count, currentShare }) => [name, count, currentShare]);
  assert.deepEqual(cards('domainProblem').sort(), [['Не приходит код', 1, 50], ['Платёж не проходит', 1, 50]]);
  assert.deepEqual(cards('domainType'), [['тех.проблема', 2, 100]]);
});

test('problem_id: лента — только цитата и «Фрагмент экспертизы», формулировки разметчика нет', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, { ...contextFor(), rows: MARKED, slice: MARKED, previousSlice: [], verbatim: { status: 'ready', data: MARKED_TEXTS, error: null } });
  assert.deepEqual(names(block), ['Нет нужных категорий кешбэка', 'Платёж завис']);
  const entries = block.element.querySelectorAll('.verbatim-feed__item');
  assert.deepEqual(entries.map((entry) => readableText(entry.querySelector('.verbatim-feed__quote'))), ['«Цитата про кешбэк»', '«Без ключа»', '«Фрагмент про категории»']);
  assert.equal(readableText(entries[2].querySelector('.verbatim-feed__kind')), EXPERTISE_QUOTE);
  assert.equal(entries[0].querySelector('.verbatim-feed__kind'), null, 'цитата из комментария — без пометки');
  assert.ok(!entries.some((entry) => /Кешбэк не начислен|Мало категорий|Категории кешбэка/.test(readableText(entry))), 'свободная формулировка problem не выводится');
});

test('problem_id: период прежней разметки без ключа встаёт в проблематику по названию и сравнивается', () => {
  const april = [
    rating({ voc_ccode: 'A1', appeal_date: '2026-04-02', mark: 1, domain: 'Старая ФО', problem: 'Нет нужных категорий кешбэка' }),
    rating({ voc_ccode: 'A2', appeal_date: '2026-04-03', mark: 1, domain: 'Платежи', problem: 'Старая проблема' }),
  ];
  const texts = { items: { ...MARKED_TEXTS.items, A1: { client_comment: 'Апрель' }, A2: { client_comment: 'Апрель' } } };
  const cards = buildProblemCards(april, MARKED, PERIOD, texts, 'frequent', { cut: 'domainProblem', limit: Infinity });
  assert.equal(cards[0].problemId, 'P1');
  assert.equal(cards[0].previousCount, 1, 'апрель без ключа — в той же проблематике по названию, а не «не было»');
  const mayWithApril = buildProblemCards([], [...MARKED, ...april], PERIOD, texts, 'frequent', { cut: 'domainProblem', limit: Infinity });
  assert.equal(mayWithApril[0].count, 4, 'месяц прежней разметки в том же срезе — в той же строке, а не отдельной');
  assert.ok(mayWithApril.some(({ name, problemId }) => name === 'Старая проблема' && problemId === undefined), 'без совпадения названия — прежней парой');
  const aprilOnly = buildProblemCards([], april, PERIOD, texts, 'frequent', { cut: 'domainProblem', limit: Infinity });
  assert.deepEqual(aprilOnly.map(({ group, name }) => [group, name]).sort(), [['Платежи', 'Старая проблема'], ['Старая ФО', 'Нет нужных категорий кешбэка']], 'без ключа в срезе — прежнее поведение');
});

test('неполный месяц: «было» — за те же дни прошлого месяца от его начала, подсказка с точными датами', () => {
  const may = [rating({ voc_ccode: 'C1', appeal_date: '2026-05-03', mark: 1, domain: 'ФО', problem: 'П' })];
  const april = [
    rating({ voc_ccode: 'P1', appeal_date: '2026-04-02', mark: 1, domain: 'ФО', problem: 'П' }),
    rating({ voc_ccode: 'P2', appeal_date: '2026-04-20', mark: 1, domain: 'ФО', problem: 'П' }),
  ];
  const texts = { items: Object.fromEntries([...may, ...april].map((row) => [row.voc_ccode, { client_comment: 'Текст' }])) };
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  const ctx = { ...contextFor(), rows: [...april, ...may], slice: may, previousSlice: april, verbatim: { status: 'ready', data: texts, error: null },
    period: { preset: 'month', from: '2026-05-01', to: '2026-05-09', complete: false }, previousPeriod: { preset: 'month', from: '2026-04-01', to: '2026-04-30', complete: true } };
  renderVerbatimCards(block, ctx);
  assert.equal(readableText(block.element.querySelector('.problem-table__was')), 'было 1', 'жалоба 20.04 — за окном 01.04–09.04');
  assert.match(block.element.querySelector('.problem-table__was').title, /01\.04\.26\s*–\s*09\.04\.26/);
  renderVerbatimCards(block, { ...ctx, period: { ...ctx.period, to: '2026-05-31', complete: true } });
  assert.equal(readableText(block.element.querySelector('.problem-table__was')), 'было 2', 'positive control: полный месяц — с прошлым целиком');
  renderVerbatimCards(block, { ...ctx, periodControl: { manifestPeriod: { from: '2026-04-02' } } });
  assert.equal(block.element.querySelector('.problem-table__was'), null, 'окно раньше начала выгрузки — «было» нет');
});

test('главная: проблематика, группа, «Жалоб» с «было», «Доля» и частотность по шагам; продвинутое — только у аналитика', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  const main = { ...contextFor(), analyst: false };
  renderVerbatimCards(block, main);
  const heads = () => [...block.element.querySelector('.problem-table').querySelector('thead').lastElementChild.children].map(readableText);
  const step = heads().findIndex((text) => /^\d/.test(text));
  assert.deepEqual(heads().slice(0, step), ['Проблематика', 'Функ. область', 'Жалоб', 'Доля'], 'урона, сегментов, ОС и закономерности на главной нет');
  const groups = block.element.querySelectorAll('.segmented').map((group) => group.attributes['aria-label']);
  assert.ok(!groups.includes('Динамика топа проблем'), 'режимов «Доля / Урон» на главной нет');
  assert.ok(groups.includes('Разрез топа проблем'), 'разрезы — на главной');
  assert.ok(sortBy(block, 'Проблематика') && sortBy(block, 'Функ. область'), 'сортировка — в шапке «Проблематика» и «Функ. область»');
  assert.match(readableText(block.element.querySelector('.problem-table__part--steps')), /частотность/);
  assert.equal(block.element.querySelector('.problem-table__legend'), null, 'легенды версии нет — колонок версий нет');
  const cells = block.element.querySelector('.problem-table__row').children.length;
  assert.equal(cells, heads().length, 'ячеек строки столько же, сколько колонок шапки');
  renderVerbatimCards(block, { ...main, analyst: true });
  assert.ok(heads().includes('Урон бета') && heads().includes('ММБ') && heads().includes('iOS') && heads().includes('Есть ли закономерность?'), 'positive control: у аналитика колонки есть');
});

test('главная: ДКО — по жалобам (урона не видно), у аналитика — по урону; урона нет и в имени строки', () => {
  const rows = [
    ...Array.from({ length: 3 }, (_, index) => rating({ voc_ccode: `F${index}`, mark: 4, category: 'Частая', category_group: 'Г' })),
    ...Array.from({ length: 2 }, (_, index) => rating({ voc_ccode: `D${index}`, mark: 1, category: 'Тяжёлая', category_group: 'Г' })),
  ];
  const texts = { items: Object.fromEntries(rows.map((row) => [row.voc_ccode, { client_comment: 'Текст' }])) };
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  const ctx = { ...contextFor(), rows, slice: rows, previousSlice: [], verbatim: { status: 'ready', data: texts, error: null } };
  try {
    renderVerbatimCards(block, { ...ctx, analyst: false });
    cutTab(block, 'Категория негатива').dispatch('click');
    assert.deepEqual(names(block), ['Частая', 'Тяжёлая'], 'на главной — по числу жалоб');
    assert.doesNotMatch(nameNodes(block)[0].getAttribute('aria-label'), /урон/);
    renderVerbatimCards(block, { ...ctx, analyst: true });
    assert.deepEqual(names(block), ['Тяжёлая', 'Частая'], 'positive control: у аналитика — по урону');
    assert.match(nameNodes(block)[0].getAttribute('aria-label'), /урон/);
  } finally {
    cutTab(block, 'Функ. область и проблематика')?.dispatch('click');
  }
});

test('шаг динамики — цветом только урон: частотность и доля — просто числа без пилюли, урон — тон по силе', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const pills = () => block.element.querySelectorAll('.problem-step-pill');
  const toned = (pill) => pill.classList.contains('heatmap-cell--bad') || pill.classList.contains('heatmap-cell--good');
  assert.equal(pills().length, 0, 'частотность — без пилюли, фона и рамки');
  assert.ok(block.element.querySelectorAll('.problem-table__step-main').length > 0, 'число шага — на месте');
  const tab = (label) => block.element.querySelectorAll('.segmented__tab').find((node) => node.dataset.label === label);
  try {
    tab('Урон').dispatch('click');
    const damage = pills().filter(toned);
    assert.ok(pills().every((pill) => pill.classList.contains('heatmap-cell')), 'урон — общая ячейка тепловой карты');
    assert.ok(damage.length > 0 && damage.every((pill) => /^\d+%$/.test(pill.style.getPropertyValue('--heat-strength'))), 'урон — тон по силе, процентом');
    const empty = pills().filter((pill) => !toned(pill));
    assert.ok(empty.every((pill) => /^—/.test(readableText(pill))), 'пустой шаг урона — прочерк без тона');
  } finally {
    tab('Частотность').dispatch('click');
  }
});

test('колонка названий тянется ручкой: стрелки и End шире, Home и двойной клик — исходная; шапка группы — по левому краю', () => {
  assert.equal(clampNameWidth(100), NAME_WIDTH_MIN, 'не уже исходной');
  assert.equal(clampNameWidth(9999), NAME_WIDTH_MAX, 'не шире максимума');
  assert.equal(clampNameWidth(9999, 700), 350, 'не шире половины видимой таблицы');
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const table = block.element.querySelector('.problem-table');
  const resizer = block.element.querySelector('.problem-table__resizer');
  assert.equal(resizer.getAttribute('role'), 'separator');
  const width = () => table.style.getPropertyValue('--problem-name-width');
  const key = (name) => resizer.dispatch('keydown', { key: name, preventDefault() {} });
  try {
    assert.equal(width(), '', 'исходная ширина — токеном');
    key('ArrowRight');
    assert.equal(width(), `${NAME_WIDTH_MIN + 16}px`);
    key('End');
    assert.equal(width(), `${NAME_WIDTH_MAX}px`);
    renderVerbatimCards(block, contextFor());
    assert.equal(block.element.querySelector('.problem-table').style.getPropertyValue('--problem-name-width'), `${NAME_WIDTH_MAX}px`, 'ширина живёт между перерисовками');
  } finally {
    block.element.querySelector('.problem-table__resizer').dispatch('dblclick');
  }
  assert.equal(block.element.querySelector('.problem-table').style.getPropertyValue('--problem-name-width'), '', 'двойной клик — исходная ширина');
  assert.ok(block.element.querySelector('.problem-table__group-head'), 'шапка группы — над значениями, по левому краю');
});

test('пилюли шагов — одной ширины, таблица не растягивает колонки на свободное место', () => {
  const css = readFileSync(new URL('../site/css/blocks/verbatim.css', import.meta.url), 'utf8');
  assert.match(css, /\.problem-step-pill\.heatmap-cell \{[^}]*width: var\(--problem-pill-width\);/, 'ширина пилюли — фиксированная');
  assert.match(css, /\.problem-table \.problem-table__step \{[^}]*width: var\(--problem-step-width\);[^}]*max-width: var\(--problem-step-width\);/, 'колонки шагов — одной ширины');
  assert.doesNotMatch(css, /\.problem-table \.problem-table__step--first \{[^}]*padding-inline-start/, 'у первого шага нет лишнего поля');
  assert.match(css, /\.problem-table thead \.problem-table__step \{[^}]*white-space: normal;/, 'длинная подпись шага переносится, а не расширяет колонку');
  assert.match(css, /\.problem-table \.problem-table__part--steps \{[^}]*white-space: normal;/, 'подпись группы шагов не раздвигает колонки');
  assert.doesNotMatch(css, /\.problem-step-pill\.heatmap-cell \{[^}]*width: 100%/, 'не во всю колонку');
  assert.doesNotMatch(css, /\.problem-table \{[^}]*min-width: 100%/, 'таблица не растягивается на ширину блока');
});

test('наведение на шаг подсвечивает его колонку — шапку и ячейки; уход с таблицы снимает подсветку', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const table = block.element.querySelector('.problem-table');
  const cells = () => table.querySelectorAll('.problem-table__step');
  const target = block.element.querySelector('.problem-table__row').querySelectorAll('.problem-table__step')[1];
  table.dispatch('pointerover', { target });
  const lit = cells().filter((cell) => cell.classList.contains('is-column-hover'));
  assert.ok(lit.length > 1 && lit.every((cell) => cell.dataset.step === '1'), 'подсвечена одна колонка');
  assert.ok(lit.some((cell) => cell.tag === 'th'), 'и шапка шага');
  table.dispatch('pointerover', { target: table.querySelector('.problem-table__name') });
  assert.equal(cells().filter((cell) => cell.classList.contains('is-column-hover')).length, 0, 'вне шагов — без подсветки');
  table.dispatch('pointerover', { target });
  table.dispatch('pointerleave');
  assert.equal(cells().filter((cell) => cell.classList.contains('is-column-hover')).length, 0, 'уход с таблицы снимает подсветку');
});

test('подсветка шагов — по квантилям: выброс не гасит остальные, ноль — без тона', () => {
  const rank = heatRank([1, 2, 3, 4, 5, 6, 7, 19, 0, 0]);
  assert.equal(rank(1), 0, 'наименьшее — низ шкалы');
  assert.equal(rank(19), 1, 'наибольшее — верх');
  assert.ok(rank(7) > 0.8, 'при линейной шкале 7 из 19 было бы 0,37 — теперь почти верх');
  assert.equal(rank(0), null, 'ноль — без тона');
  assert.equal(heatRank([4, 4, 1, 9])(4), 0.5, 'равные — средним рангом');
  assert.equal(heatRank([5])(5), 1, 'одно значение — во всю силу');
  assert.equal(heatRank([])(3), null);
});

test('уровень подсветки — смесь ранга и значения: верх тоже различим (19 > 10 > 5), низ — не пропадает', () => {
  const values = [1, 1, 2, 2, 3, 4, 5, 5, 6, 7, 8, 9, 10, 10, 12, 13, 14, 19];
  const level = heatLevel(values);
  const rank = heatRank(values);
  assert.ok(rank(10) > 0.6 && rank(19) - rank(10) < 0.3, 'positive control: по одному рангу верх сжат');
  assert.ok(level(19) - level(10) > 0.15, 'максимум заметно ярче 10');
  assert.ok(level(10) - level(5) > 0.15, '10 заметно ярче 5');
  assert.ok(level(1) > 0 && level(1) < 0.2, 'наименьшее — слабо, но не ноль');
  assert.equal(level(19), 1);
  assert.equal(level(0), null, 'ноль — без тона');
});

test('закреплённая колонка: ячейка над названием тоже закреплена, затухание прокрутки — за колонкой', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const lead = block.element.querySelector('.problem-table__part--lead');
  assert.equal(lead.colSpan, 1, 'только над колонкой названий, не над группой');
  assert.ok(block.element.querySelector('.problem-table-scroll').classList.contains('h-scroll--fade-none'), 'затухание рисует блок');
  const css = readFileSync(new URL('../site/css/blocks/verbatim.css', import.meta.url), 'utf8');
  assert.match(css, /\.problem-table \.problem-table__part--lead \{[^}]*position: sticky;[^}]*z-index: 2;[^}]*background: var\(--color-surface\)/, 'ячейка над шапкой — закреплена и непрозрачна');
  assert.match(css, /\.problem-table-scroll\[data-fade-start='true'\] \{[^}]*var\(--sticky-edge\), transparent var\(--sticky-edge\)/, 'левое затухание начинается за колонкой');
});

test('урон по проблематикам — «бета»: таб и колонка в «ФО и проблематика», у ДКО метки нет', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, contextFor());
  const damageTab = () => block.element.querySelectorAll('.segmented__tab').find((node) => node.dataset.label === 'Урон');
  const damageHead = () => block.element.querySelectorAll('.problem-table__head').find((node) => readableText(node).startsWith('Урон'));
  const mark = (node) => node.querySelectorAll('.tag').find((item) => readableText(item) === 'бета');
  try {
    assert.ok(mark(damageTab()), 'таб «Урон» — с меткой');
    assert.equal(mark(damageTab()).title, 'Методика урона по проблематикам пока не согласована — значения предварительные');
    assert.ok(mark(damageTab()).classList.contains('tone--neutral'), 'нейтральная, не красная');
    assert.ok(mark(damageHead()), 'колонка «Урон» — с меткой');
    cutTab(block, 'Категория негатива').dispatch('click');
    assert.equal(mark(damageTab()), undefined, 'урон ДКО — своя принятая методика, без метки');
    assert.equal(readableText(damageHead()), 'Урон');
  } finally {
    cutTab(block, 'Функ. область и проблематика').dispatch('click');
  }
});

test('шаг таблицы — общий шаг группы аналитики: ручные дни и кварталы — ближайший с подписью почему, автоматический — молча', () => {
  const part = (step, stepIsAuto = false) => {
    const block = createBlock({ id: 'test', title: 'Топ проблем' });
    renderVerbatimCards(block, { ...contextFor(), step, stepIsAuto });
    const node = block.element.querySelector('.problem-table__part--steps');
    return readableText(node) || node.title;
  };
  assert.match(part('week'), /по неделям$/);
  assert.match(part('month'), /по месяцам$/);
  assert.match(part('day'), /по неделям: дни для таблицы слишком мелкие$/, 'ручной шаг — подпись замены');
  assert.match(part('quarter'), /по месяцам: кварталы для таблицы слишком крупные$/);
  assert.match(part('day', true), /по неделям$/, 'автоматический шаг (без step в URL) — замена молча');
  assert.match(part('quarter', true), /по месяцам$/);
  assert.match(part(undefined), /по неделям$/, 'вне группы — недели');
});

test('свой период «Топ проблем» — в шапке карточки, шаг «Недели / Месяцы» — в одной строке с поиском и разрезом', () => {
  const block = createBlock({ id: 'verbatim-cards', title: 'Топ проблем' });
  const chosen = [];
  const texts = { items: Object.fromEntries(CURRENT.map((row) => [row.voc_ccode, { client_comment: 'Текст' }])) };
  renderVerbatimCards(block, { ...contextFor(), verbatim: { status: 'ready', data: texts, error: null }, step: 'month', stepIsAuto: false,
    setStep: (step) => chosen.push(step),
    periodControl: { manifestPeriod: { from: '2026-01-01', to: '2026-05-31' }, local: false, pill: true, onChange() {}, onReset: null } });
  const tools = block.element.querySelector('.card__tools');
  assert.ok(tools.querySelector('.card__period--pill'), 'выбор периода — пилюлей в шапке');
  const stepOf = (node) => node.querySelectorAll('.segmented').find((group) => group.getAttribute('aria-label') === 'Шаг «Топ проблем»');
  assert.equal(stepOf(tools), undefined, 'выше остальных фильтров шага нет');
  const toolbar = block.element.querySelector('.problem-toolbar');
  const tabs = stepOf(toolbar);
  assert.equal(toolbar.lastElementChild, tabs, 'шаг — в строке поиска и разреза');
  assert.deepEqual([...tabs.children].map((tab) => tab.dataset.label), ['Недели', 'Месяцы']);
  [...tabs.children].find((tab) => tab.dataset.label === 'Недели').dispatch('click');
  assert.deepEqual(chosen, ['week'], 'выбор пишет шаг «Топ проблем»');
  const plain = createBlock({ id: 'verbatim-cards', title: 'Топ проблем' });
  renderVerbatimCards(plain, { ...contextFor(), verbatim: { status: 'ready', data: texts, error: null } });
  assert.equal(plain.element.querySelector('.card__period--pill'), null, 'positive control: вне группы — без своего периода');
});

test('J-?: ячейка антидрайвера из периода графика обрезается по периоду «Топ проблем»; вне его — пояснение, а не «нет оценок»', async () => {
  const texts = { items: Object.fromEntries(CURRENT.map((row) => [row.voc_ccode, { client_comment: 'Текст' }])) };
  const base = { ...contextFor(), verbatim: { status: 'ready', data: texts, error: null } };
  const { DIMENSIONS } = await import('../site/js/core/dimensions.js');
  const [key] = DIMENSIONS.find((dimension) => dimension.key === 'trigger').values(CURRENT[0], base.reference);
  assert.ok(key, 'positive control: у оценки есть триггер');
  const outsideBlock = createBlock({ id: 'verbatim-cards', title: 'Топ проблем' });
  renderVerbatimCards(outsideBlock, { ...base, state: { ...base.state, driver: { cut: 'trigger', key, from: '2025-01-01', to: '2025-01-31' } } });
  assert.match(readableText(outsideBlock.element), /вне периода «Топ проблем»/);
  const wide = createBlock({ id: 'verbatim-cards', title: 'Топ проблем' });
  renderVerbatimCards(wide, { ...base, state: { ...base.state, driver: { cut: 'trigger', key, from: '2025-01-01', to: '2030-12-31' } } });
  assert.doesNotMatch(readableText(wide.element), /вне периода|Нет оценок с выбранным/, 'positive control: пересечение есть — таблица по нему');
});

test('J-437 разрез «ФО и тип проблемы» — пара ФО и типа, итоговая ФО справочника; позитив — в «Позитив», без выявленной проблемы — нет', () => {
  const rows = [
    ...['П1', 'П2', 'П3'].map((problem, index) => rating({ voc_ccode: `T${index}`, mark: 1, domain: 'ФО А', problem, problem_type: 'тех.проблема' })),
    rating({ voc_ccode: 'U0', mark: 2, domain: 'ФО А', problem: 'П4', problem_type: 'UX / навигация' }),
    rating({ voc_ccode: 'F0', mark: 1, domain: 'ФО разметчика', domain_final: 'ФО Б', problem: 'П5', problem_type: 'тех.проблема' }),
    rating({ voc_ccode: 'E0', mark: 1, domain: 'ФО А', problem: 'П6' }),
    rating({ voc_ccode: 'N0', mark: 1, domain: 'ФО А', problem: 'Проблема не определена', problem_type: 'тех.проблема' }),
    rating({ voc_ccode: 'G0', mark: 5, domain: 'ФО А', problem: 'Хвалят', problem_type: 'Позитив' }),
  ];
  const texts = { items: Object.fromEntries(rows.map((row) => [row.voc_ccode, { client_comment: `Отзыв ${row.voc_ccode}` }])) };
  const cards = buildProblemCards([], rows, PERIOD, texts, 'frequent', { cut: 'domainType', limit: Infinity });
  const view = Object.fromEntries(cards.map(({ group, name, count, positive }) => [`${group} · ${name}`, [count, Boolean(positive)]]));
  assert.deepEqual(view, {
    'ФО А · тех.проблема': [3, false],
    'ФО А · UX / навигация': [1, false],
    'ФО Б · тех.проблема': [1, false],
    'ФО А · Без типа': [1, false],
    'Позитив · ФО А': [1, true],
  }, 'проблема не определена не считается; ФО — итоговая; похвала — под «Позитив» со своей ФО');
});

test('J-437 таб «ФО и тип проблемы» — только «Для аналитика»; на главной разрез возвращается к проблематике', () => {
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  const label = 'Тип проблемы';
  renderVerbatimCards(block, contextFor());
  cutTab(block, label).dispatch('click');
  const headOf = () => readableText(block.element.querySelector('.problem-table').querySelector('thead').lastElementChild.children[0]);
  assert.equal(headOf(), 'Тип проблемы');
  assert.equal(block.element.querySelector('.verbatim-search__input').placeholder, 'Поиск по типу проблемы…');
  renderVerbatimCards(block, { ...contextFor(), analyst: false });
  assert.equal(cutTab(block, label), undefined, 'на главной таба нет');
  assert.equal(headOf(), 'Проблематика');
  renderVerbatimCards(block, contextFor());
  cutTab(block, 'Функ. область и проблематика').dispatch('click');
});
