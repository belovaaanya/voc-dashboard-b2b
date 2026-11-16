/* J-348: накал жалоб по тону эмоции — правила счёта на синтетике, по тесту на правило */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const {
  HIDDEN_NEGATIVE, buildProblemCards, buildVerbatimRows, emotionTone, filterVerbatimRows, heatOf, verbatimFilterOptions,
} = await import('../site/js/core/verbatim.js');

const labelled = (emotion, intensity, extra = {}) => rating({ emotion, emotion_intensity: intensity, ...extra });

test('тон: негатив — шесть эмоций, позитив — удовлетворение, «Пожелание» и «Нет» — нейтрально, без эмоции — нет данных', () => {
  for (const emotion of ['Злость', 'Разочарование', 'Тревога', 'Усталость', 'Растерянность', 'Недоверие']) assert.equal(emotionTone(emotion), 'negative', emotion);
  assert.equal(emotionTone('Удовлетворение'), 'positive');
  assert.equal(emotionTone('Пожелание'), 'neutral');
  assert.equal(emotionTone('Нет'), 'neutral', '«Нет» — данные: эмоции нет');
  assert.equal(emotionTone(null), null);
  assert.equal(emotionTone(undefined), null, 'нет ключа — нет данных');
});

test('правило 1: база доли — размеченные комментарии; без комментария (эмоция пуста) — не в базе; нет разметки — «нет данных», не 0', () => {
  const rows = [
    ...Array.from({ length: 5 }, () => labelled('Злость', 3)),
    ...Array.from({ length: 5 }, () => labelled('Нет', 0)),
    /* Оценки без комментария: импорт оставляет поля эмоции пустыми */
    ...Array.from({ length: 10 }, () => rating({})),
  ];
  const heat = heatOf(rows);
  assert.equal(heat.labelled, 10, 'оценки без эмоции в базу не входят');
  assert.equal(heat.share, 50, '5 острых из 10 размеченных');
  assert.equal(heatOf([rating({}), rating({})]), null, 'ни одного размеченного комментария — нет данных');
});

test('правило 2: накал — только по негативному тону; сильное удовлетворение и пожелание острыми не считаются', () => {
  const rows = [
    ...Array.from({ length: 5 }, () => labelled('Разочарование', 2)),
    labelled('Удовлетворение', 3), labelled('Удовлетворение', 3), labelled('Пожелание', 3),
    labelled('Тревога', 1), labelled('Усталость', 0),
  ];
  const heat = heatOf(rows);
  assert.equal(heat.negative, 7);
  assert.equal(heat.sharp, 5, 'острая — негативный тон с накалом от 2');
  assert.equal(heat.share, (5 / 10) * 100);
  assert.equal(heat.averageIntensity, (5 * 2 + 1 + 0) / 7, 'средний накал — по негативному тону');
});

test('правило 3: «Скрытый негатив» — оценка 4–5 с негативным тоном и накалом от 2; признак-фильтр детализации', () => {
  const rows = [
    labelled('Недоверие', 2, { voc_ccode: 'H5', mark: 5, churn_threat: true }),
    labelled('Злость', 3, { voc_ccode: 'H4', mark: 4 }),
    labelled('Злость', 3, { voc_ccode: 'L3', mark: 3, repeat_issue: true, money_at_risk: false }),
    labelled('Злость', 1, { voc_ccode: 'C5', mark: 5, sarcasm: true }),
    labelled('Удовлетворение', 3, { voc_ccode: 'P5', mark: 5 }),
  ];
  const items = Object.fromEntries(rows.map(({ voc_ccode: id }) => [id, { client_comment: `Синтетика ${id}`, emotion_quote: 'выдуманная цитата' }]));
  const detail = buildVerbatimRows(rows, { items }, {});
  const byId = Object.fromEntries(detail.map((row) => [row.vocCcode, row]));
  assert.deepEqual(byId.H5.signals, ['Угроза уйти', HIDDEN_NEGATIVE]);
  assert.deepEqual(byId.H4.signals, [HIDDEN_NEGATIVE]);
  assert.deepEqual(byId.L3.signals, ['Повтор'], 'оценка 3 — не скрытый негатив; false — не признак');
  assert.deepEqual(byId.C5.signals, [], 'накал 1 — не острая; сарказм не показывается — не проверен');
  assert.deepEqual(byId.P5.signals, [], 'позитив с накалом — не негатив');
  assert.equal(byId.H5.emotionQuote, 'выдуманная цитата');
  const ids = (list) => list.map(({ vocCcode }) => vocCcode).sort();
  assert.deepEqual(ids(filterVerbatimRows(detail, { signals: [HIDDEN_NEGATIVE] })), ['H4', 'H5']);
  assert.deepEqual(ids(filterVerbatimRows(detail, { emotion: ['Злость'], intensity: ['3'] })), ['H4', 'L3'], 'эмоция и накал — «и»');
  assert.deepEqual(ids(filterVerbatimRows(detail, { emotion: ['Злость'], intensity: ['3'], signals: [HIDDEN_NEGATIVE] })), ['H4'], 'три фильтра');
  assert.deepEqual(verbatimFilterOptions(detail, 'intensity'), ['1', '2', '3']);
});

test('правило 4: доля острых — от 5 комментариев с негативным тоном; при меньшем — число острых без доли', () => {
  const few = heatOf([labelled('Злость', 3), labelled('Злость', 3), labelled('Тревога', 2), labelled('Растерянность', 0), labelled('Нет', 0), labelled('Нет', 0)]);
  assert.equal(few.negative, 4);
  assert.equal(few.sharp, 3);
  assert.equal(few.share, null, 'четыре негативных — доли нет');
  /* Ревью: 20 размеченных, 4 острых, все негативные — без доли, но база «N из M» та же, что у доли */
  const review = heatOf([...Array.from({ length: 4 }, () => labelled('Злость', 3)), ...Array.from({ length: 16 }, () => labelled('Нет', 0))]);
  assert.equal(review.share, null);
  assert.equal(review.sharp, 4);
  assert.equal(review.labelled, 20, 'M — размеченные комментарии');
  /* Пятый негативный не меняет базу: доля 5 / 21, а не скачок от «4 из 4» */
  const fifth = heatOf([...Array.from({ length: 5 }, () => labelled('Злость', 3)), ...Array.from({ length: 16 }, () => labelled('Нет', 0))]);
  assert.equal(fifth.share, (5 / 21) * 100);
  const enough = heatOf(Array.from({ length: 5 }, (_, index) => labelled('Злость', index < 2 ? 3 : 1)));
  assert.equal(enough.share, 40);
});

test('карточка проблемы несёт накал: «Топ проблем» считает его по строкам проблемы', () => {
  const current = [
    ...Array.from({ length: 5 }, (_, index) => labelled('Злость', 3, { voc_ccode: `A${index}`, mark: 1, problem: 'Острая', domain: 'ФО' })),
    ...Array.from({ length: 5 }, (_, index) => labelled('Нет', 0, { voc_ccode: `B${index}`, mark: 2, problem: 'Спокойная', domain: 'ФО' })),
    rating({ voc_ccode: 'C0', mark: 1, problem: 'Без разметки', domain: 'ФО' }),
  ];
  const verbatim = { items: Object.fromEntries(current.map(({ voc_ccode: id }) => [id, { client_comment: `Синтетика ${id}` }])) };
  const cards = buildProblemCards([], current, { from: '2026-05-01', to: '2026-05-31' }, verbatim, 'frequent', { cut: 'domainProblem', limit: 10 });
  const heat = Object.fromEntries(cards.map((card) => [card.problem ?? card.name, card.heat]));
  assert.equal(heat['Острая'].share, 100);
  assert.equal(heat['Спокойная'].share, null, 'нет негатива — доли нет, число острых 0');
  assert.equal(heat['Спокойная'].sharp, 0);
  assert.equal(heat['Без разметки'], null, 'нет данных');
});

test('«Топ проблем» в «Для аналитика»: колонка «Накал» и «Накалённые» — по доле острых, проблемы с малым негативом — в конце; на главной накала нет', async () => {
  const { readableText } = await import('./fake-dom.js');
  const { createBlock } = await import('../site/js/shell/block.js');
  const { renderVerbatimCards, HEAT_ORDER } = await import('../site/js/blocks/verbatim-cards.js');
  const make = (problem, count, emotion, intensity) => Array.from({ length: count }, (_, index) => labelled(emotion, intensity,
    { voc_ccode: `${problem}-${index}`, mark: 1, domain: 'ФО', problem }));
  const current = [
    /* «Частая» — больше всех жалоб, накал низкий; «Острая» — меньше жалоб, все острые; «Мало» — острые, но негатива меньше 5 */
    ...make('Частая', 8, 'Усталость', 1), ...make('Частая-острые', 2, 'Злость', 3).map((row) => ({ ...row, problem: 'Частая' })),
    ...make('Острая', 6, 'Злость', 3),
    ...make('Мало', 3, 'Злость', 3),
    /* Пример ревью: 20 размеченных, 4 острых, все негативные — «4 из 20», а не «4 из 4» */
    ...make('Ревью', 4, 'Злость', 3), ...make('Ревью-спокойные', 16, 'Нет', 0).map((row) => ({ ...row, problem: 'Ревью' })),
  ];
  const verbatim = { items: Object.fromEntries(current.map(({ voc_ccode: id }) => [id, { client_comment: `Синтетика ${id}` }])) };
  const context = (analyst) => ({
    rows: current, slice: current, previousSlice: [],
    state: { channel: 'АБМ', filters: {}, focus: null },
    period: { from: '2026-05-01', to: '2026-05-31', preset: 'month', complete: true }, previousPeriod: null,
    periodControl: { manifestPeriod: { from: '2026-05-01', to: '2026-05-31' } },
    label: (dimension, code) => code,
    verbatim: { status: 'ready', data: verbatim, error: null },
    requestVerbatim() {},
    analyst,
  });
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, context(true));
  const names = () => block.element.querySelectorAll('.problem-table__name').map(readableText);
  const heads = () => block.element.querySelectorAll('.problem-table__head').map(readableText);
  assert.ok(heads().includes('Накал'), 'колонка накала в «Для аналитика»');
  assert.deepEqual(names(), ['Ревью', 'Частая', 'Острая', 'Мало'], 'по умолчанию — по числу жалоб');
  const heat = () => block.element.querySelectorAll('.problem-table__heat').map(readableText);
  assert.equal(heat()[0], '4 из 20', 'M — размеченные комментарии, как у доли');
  assert.match(block.element.querySelectorAll('.problem-table__heat')[0].title, /острые из размеченных комментариев/, 'подсказка называет M');
  assert.match(heat()[1], /^20,0\s%$/, '2 острых из 10');
  assert.match(heat()[2], /^100,0\s%$/);
  assert.equal(heat()[3], '3 из 3', 'негатива меньше 5 — острые из размеченных без доли');
  const tab = (label) => block.element.querySelectorAll('.segmented__tab').find((node) => node.dataset.label === label);
  try {
    tab(HEAT_ORDER).dispatch('click');
    assert.deepEqual(names(), ['Острая', 'Частая', 'Ревью', 'Мало'], 'сначала накалённые; малый негатив — в конце, по числу острых');
  } finally {
    tab('Частые').dispatch('click');
  }
  const main = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(main, context(false));
  assert.ok(!main.element.querySelectorAll('.problem-table__head').map(readableText).includes('Накал'), 'на главной накала нет');
  assert.equal(main.element.querySelectorAll('.segmented__tab').find((node) => node.dataset.label === HEAT_ORDER), undefined);
});

test('J-348 матрица эмоций: тон × накал 0–3 по размеченным комментариям, счёт точных эмоций; выбор по заданным полям', async () => {
  const { emotionMatrix, matchesEmotion } = await import('../site/js/core/verbatim.js');
  const rows = [
    labelled('Злость', 3), labelled('Разочарование', 3), labelled('Тревога', 1), labelled('Усталость', 0),
    labelled('Удовлетворение', 3), labelled('Пожелание', 2), labelled('Нет', 0), rating({}),
    labelled('Недоверие', null),
  ];
  const matrix = emotionMatrix(rows);
  assert.equal(matrix.total, 7, 'без эмоции (нет комментария) и без накала — вне матрицы');
  assert.deepEqual(matrix.cells, { negative: [1, 1, 0, 2], neutral: [1, 0, 1, 0], positive: [0, 0, 0, 1] });
  assert.deepEqual(matrix.toneTotals, { negative: 4, neutral: 2, positive: 1 });
  assert.deepEqual(matrix.intensityTotals, [2, 1, 1, 3]);
  const count = (emotion) => matrix.emotions.find((item) => item.emotion === emotion).count;
  assert.equal(count('Недоверие'), 1, 'точная эмоция считается и без накала');
  assert.equal(count('Злость'), 1);
  assert.equal(matchesEmotion(rows[0], { tone: 'negative', intensity: 3 }), true);
  assert.equal(matchesEmotion(rows[4], { tone: 'negative' }), false, 'удовлетворение — не негатив');
  assert.equal(matchesEmotion(rows[2], { intensity: 1 }), true);
  assert.equal(matchesEmotion(rows[1], { emotion: 'Разочарование' }), true);
  assert.equal(matchesEmotion(rows[7], { intensity: 0 }), false, 'без эмоции — ни в один выбор');
});

test('J-348 выбор эмоции сужает жалобы строк, а доля и урон — от всего среза', () => {
  const current = [
    ...Array.from({ length: 4 }, (_, index) => labelled('Злость', 3, { voc_ccode: `S${index}`, mark: 1, problem: 'Острая', domain: 'ФО' })),
    ...Array.from({ length: 6 }, (_, index) => labelled('Усталость', 1, { voc_ccode: `Q${index}`, mark: 2, problem: 'Острая', domain: 'ФО' })),
    ...Array.from({ length: 10 }, (_, index) => labelled('Тревога', 1, { voc_ccode: `T${index}`, mark: 2, problem: 'Тихая', domain: 'ФО' })),
  ];
  const verbatim = { items: Object.fromEntries(current.map(({ voc_ccode: id }) => [id, { client_comment: `Синтетика ${id}` }])) };
  const build = (only) => buildProblemCards([], current, { from: '2026-05-01', to: '2026-05-31' }, verbatim, 'frequent',
    { cut: 'domainProblem', limit: 10, ...(only ? { only } : {}) });
  const all = Object.fromEntries(build().map((card) => [card.problem, card]));
  const zone3 = Object.fromEntries(build((row) => row.emotion_intensity === 3).map((card) => [card.problem, card]));
  assert.deepEqual(Object.keys(zone3), ['Острая'], 'в зоне 3 — только проблемы с её жалобами');
  assert.equal(zone3['Острая'].count, 4);
  assert.equal(zone3['Острая'].currentShare, (4 / 20) * 100, 'доля — от всей базы среза, а не от зоны');
  assert.ok(zone3['Острая'].negativeShare < all['Острая'].negativeShare, 'доля негатива зоны — часть общей, не пересчитана от зоны');
  assert.equal(zone3['Острая'].heat.labelled, all['Острая'].heat.labelled, 'база накала — все комментарии проблемы');
  assert.equal(zone3['Острая'].heat.share, 40, 'острые зоны от всех размеченных комментариев проблемы');
  const zone1 = Object.fromEntries(build((row) => row.emotion_intensity === 1).map((card) => [card.problem, card]));
  assert.equal(zone1['Острая'].heat.share, 0, 'в зоне 1 острых нет — 0 от той же базы');
  /* Прошлый период без разметки эмоций при зоне — «нет данных», а не 0 */
  const previous = [rating({ voc_ccode: 'P0', mark: 1, problem: 'Острая', domain: 'ФО', appeal_date: '2026-04-10' })];
  const withPrevious = buildProblemCards(previous, current, { from: '2026-05-01', to: '2026-05-31' }, { items: { ...verbatim.items, P0: { client_comment: 'Синтетика P0' } } }, 'frequent',
    { cut: 'domainProblem', limit: 10, only: (row) => row.emotion_intensity === 3 });
  assert.equal(withPrevious[0].previousCount, null);
  assert.equal(withPrevious[0].previousShare, null);
});

test('J-348 матрица эмоций над таблицей «Для аналитика»: ячейка, строка, колонка и чип сужают топ и ленту, повторное нажатие снимает; на главной матрицы нет', async () => {
  const { readableText } = await import('./fake-dom.js');
  const { createBlock } = await import('../site/js/shell/block.js');
  const { renderVerbatimCards } = await import('../site/js/blocks/verbatim-cards.js');
  const current = [
    ...Array.from({ length: 3 }, (_, index) => labelled('Злость', 3, { voc_ccode: `A${index}`, mark: 1, domain: 'ФО', problem: 'Острая' })),
    ...Array.from({ length: 5 }, (_, index) => labelled('Усталость', 1, { voc_ccode: `B${index}`, mark: 2, domain: 'ФО', problem: 'Частая' })),
    ...Array.from({ length: 2 }, (_, index) => labelled('Пожелание', 0, { voc_ccode: `W${index}`, mark: 3, domain: 'ФО', problem: 'Пожелания' })),
    /* Без размеченной проблемы — не строка таблицы: в матрицу не входит, иначе выбор открывал бы пустоту */
    ...Array.from({ length: 4 }, (_, index) => labelled('Злость', 3, { voc_ccode: `N${index}`, mark: 1, domain: null, problem: null })),
  ];
  const verbatim = { items: Object.fromEntries(current.map(({ voc_ccode: id }) => [id, { client_comment: `Синтетика ${id}` }])) };
  const context = (analyst) => ({
    rows: current, slice: current, previousSlice: [],
    state: { channel: 'АБМ', filters: {}, focus: null },
    period: { from: '2026-05-01', to: '2026-05-31', preset: 'month', complete: true }, previousPeriod: null,
    periodControl: { manifestPeriod: { from: '2026-05-01', to: '2026-05-31' } },
    label: (dimension, code) => code,
    verbatim: { status: 'ready', data: verbatim, error: null },
    requestVerbatim() {},
    analyst,
  });
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, context(true));
  const names = () => block.element.querySelectorAll('.problem-table__name').map(readableText).sort();
  const pick = (key) => ['.emotion-map__value', '.emotion-map__head', '.emotion-map__chip']
    .flatMap((selector) => block.element.querySelectorAll(selector)).find((node) => node.dataset.pick === key);
  const key = (tone, intensity, emotion) => JSON.stringify([tone ?? null, intensity ?? null, emotion ?? null]);
  const all = ['Острая', 'Пожелания', 'Частая'];
  assert.equal(readableText(pick(key('negative', 3))), '3', 'ячейка — число комментариев строк таблицы');
  assert.equal(pick(key('positive', 2)).disabled, true, 'пустая ячейка — прочерк, не нажимается');
  assert.ok(pick(key('negative', 3)).style.getPropertyValue('--cell-level'), 'плотность — по числу');
  assert.deepEqual(names(), all);
  const check = (pickKey, expected, message) => {
    pick(pickKey).dispatch('click');
    assert.equal(pick(pickKey).getAttribute('aria-pressed'), 'true');
    assert.deepEqual(names(), expected, message);
    pick(pickKey).dispatch('click');
    assert.equal(pick(pickKey).getAttribute('aria-pressed'), 'false', 'повторное нажатие снимает выбор');
    assert.deepEqual(names(), all);
  };
  pick(key('negative', 3)).dispatch('click');
  const feed = readableText(block.element.querySelector('.verbatim-problems__feed'));
  assert.match(feed, /Синтетика A0/);
  assert.doesNotMatch(feed, /Синтетика B|Синтетика N|Синтетика W/, 'в ленте только отзывы выбора');
  assert.match(block.element.querySelectorAll('.problem-table__head').find((node) => readableText(node).startsWith('Доля')).title, /жалобы выбора от всех оценок среза/, 'база выбора названа в шапке');
  pick(key('negative', 3)).dispatch('click');
  check(key('negative', 3), ['Острая'], 'ячейка: негатив, накал 3');
  check(key('neutral'), ['Пожелания'], 'строка: нейтрально');
  check(key(undefined, 1), ['Частая'], 'колонка: накал 1');
  check(key(undefined, undefined, 'Усталость'), ['Частая'], 'чип точной эмоции');
  assert.match(block.element.querySelector('.emotion-map__chips-caption').title, /меньшей уверенностью/, 'подсказка о точности эмоции');
  const main = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(main, context(false));
  assert.equal(main.element.querySelector('.emotion-map'), null, 'на главной матрицы нет');
});
