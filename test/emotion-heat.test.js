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
  assert.deepEqual(byId.L3.signals, ['Повтор'], 'оценка 3 — не скрытый негатив; false — не признак; повтор — признак');
  assert.deepEqual(byId.C5.signals, [], 'накал 1 — не острая; сарказм не показывается — не проверен');
  assert.deepEqual(byId.P5.signals, [], 'позитив с накалом — не негатив');
  assert.equal(byId.H5.emotionQuote, 'выдуманная цитата');
  const ids = (list) => list.map(({ vocCcode }) => vocCcode).sort();
  assert.deepEqual(ids(filterVerbatimRows(detail, { signals: [HIDDEN_NEGATIVE] })), ['H4', 'H5']);
  assert.deepEqual(ids(filterVerbatimRows(detail, { emotion: ['Злость'], intensity: ['Острый'] })), ['H4', 'L3'], 'эмоция и накал — «и»');
  assert.deepEqual(ids(filterVerbatimRows(detail, { emotion: ['Злость'], intensity: ['Острый'], signals: [HIDDEN_NEGATIVE] })), ['H4'], 'три фильтра');
  assert.deepEqual(verbatimFilterOptions(detail, 'intensity'), ['Выраженный', 'Острый', 'Слабый'], 'накал в фильтре — словами');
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
  const { renderVerbatimCards } = await import('../site/js/blocks/verbatim-cards.js');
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
  assert.match(block.element.querySelectorAll('.problem-table__heat')[0].title, /накалённые из размеченных комментариев/, 'подсказка называет M');
  assert.match(heat()[1], /^20,0\s%$/, '2 острых из 10');
  assert.match(heat()[2], /^100,0\s%$/);
  assert.equal(heat()[3], '3 из 3', 'негатива меньше 5 — острые из размеченных без доли');
  const sortBy = (label) => block.element.querySelectorAll('.problem-table__head').find((node) => readableText(node) === label).querySelector('.sort-button');
  try {
    sortBy('Накал').dispatch('click');
    assert.deepEqual(names(), ['Острая', 'Частая', 'Ревью', 'Мало'], 'сначала накалённые; малый негатив — в конце, по числу острых');
    sortBy('Накал').dispatch('click');
    assert.deepEqual(names(), ['Частая', 'Острая', 'Мало', 'Ревью'], 'повторный клик — по возрастанию доли; малый негатив всё равно в конце');
  } finally {
    sortBy('Проблематика').dispatch('click');
  }
  assert.deepEqual(names(), ['Ревью', 'Частая', 'Острая', 'Мало'], 'positive control: «Проблематика» возвращает порядок по жалобам');
  const main = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(main, context(false));
  assert.ok(!main.element.querySelectorAll('.problem-table__head').map(readableText).includes('Накал'), 'на главной накала нет');
  assert.equal(main.element.querySelectorAll('.sort-button').length, 2, 'на главной сортируют только «Проблематика» и «Функ. область»');
});

test('J-348 полоса зон: четыре зоны накала только по негативному тону; доли от суммы зон', async () => {
  const { heatZones, inHeatZone } = await import('../site/js/core/verbatim.js');
  const rows = [
    labelled('Злость', 3), labelled('Разочарование', 3), labelled('Тревога', 1), labelled('Усталость', 0),
    labelled('Удовлетворение', 3), labelled('Пожелание', 2), labelled('Нет', 0), rating({}),
    labelled('Недоверие', null),
  ];
  const { total, zones } = heatZones(rows);
  assert.equal(total, 4, 'позитив, нейтральное, без эмоции и без накала — вне полосы');
  assert.deepEqual(zones.map(({ zone, count }) => [zone, count]), [[0, 1], [1, 1], [2, 0], [3, 2]]);
  assert.equal(zones[3].share, 50);
  assert.equal(inHeatZone(rows[0], 3), true);
  assert.equal(inHeatZone(rows[4], 3), false, 'удовлетворение с накалом 3 — не зона негатива');
});

test('J-348 зона сужает жалобы строк, а доля и урон — от всего среза', () => {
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

test('J-348 плитки над таблицей «Для аналитика»: столбик накала и тон кольца сужают топ и ленту, повторное нажатие снимает; пустые состояния; на главной плиток нет', async () => {
  const { readableText } = await import('./fake-dom.js');
  const { createBlock } = await import('../site/js/shell/block.js');
  const { renderVerbatimCards } = await import('../site/js/blocks/verbatim-cards.js');
  const current = [
    ...Array.from({ length: 3 }, (_, index) => labelled('Злость', 3, { voc_ccode: `A${index}`, mark: 1, domain: 'ФО', problem: 'Острая' })),
    ...Array.from({ length: 5 }, (_, index) => labelled('Усталость', 1, { voc_ccode: `B${index}`, mark: 2, domain: 'ФО', problem: 'Частая' })),
    ...Array.from({ length: 2 }, (_, index) => labelled('Пожелание', 0, { voc_ccode: `W${index}`, mark: 3, domain: 'ФО', problem: 'Пожелания' })),
  ];
  const items = (expertise) => Object.fromEntries(current.map(({ voc_ccode: id }, index) => [id, {
    client_comment: `Синтетика ${id}`,
    ...(expertise ? { oslk_expertise_name: index % 2 ? 'Экспертиза: клиент объяснил причину.' : 'Выявить причину снижения не удалось' } : {}),
  }]));
  const context = (analyst, rows = current, expertise = true) => ({
    rows, slice: rows, previousSlice: [],
    state: { channel: 'АБМ', filters: {}, focus: null },
    period: { from: '2026-05-01', to: '2026-05-31', preset: 'month', complete: true }, previousPeriod: null,
    periodControl: { manifestPeriod: { from: '2026-05-01', to: '2026-05-31' } },
    label: (dimension, code) => code,
    /* J-?: «Статистика обзвона» и «Эмоции» в разработке — плитки ссылаются на них в режиме разработчика */
    developer: true,
    verbatim: { status: 'ready', data: { items: items(expertise) }, error: null },
    requestVerbatim() {},
    analyst,
  });
  const block = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(block, context(true));
  const tiles = () => block.element.querySelectorAll('.problem-tile');
  assert.deepEqual(tiles().map((node) => readableText(node.querySelector('.problem-tile__title'))), ['Накал', 'Обзвон', 'Эмоции']);
  const names = () => block.element.querySelectorAll('.problem-table__name').map(readableText).sort();
  const pick = (key) => ['.problem-tile__bar', '.problem-tile__tone'].flatMap((selector) => block.element.querySelectorAll(selector))
    .find((node) => node.dataset.pick === key);
  const all = ['Острая', 'Пожелания', 'Частая'];
  assert.deepEqual(names(), all);
  const check = (key, expected, message) => {
    pick(key).dispatch('click');
    assert.equal(pick(key).getAttribute('aria-pressed'), 'true');
    assert.deepEqual(names(), expected, message);
    pick(key).dispatch('click');
    assert.equal(pick(key).getAttribute('aria-pressed'), 'false', 'повторное нажатие снимает выбор');
    assert.deepEqual(names(), all);
  };
  check('zone-3', ['Острая'], 'столбик накала 3');
  check('tone-neutral', ['Пожелания'], 'тон «Нейтрально» в кольце');
  pick('zone-3').dispatch('click');
  const feed = readableText(block.element.querySelector('.problem-spotlight__quotes'));
  assert.match(feed, /Синтетика A0/);
  assert.doesNotMatch(feed, /Синтетика B|Синтетика W/, 'в ленте только отзывы выбора');
  assert.match(block.element.querySelectorAll('.problem-table__head').find((node) => readableText(node).startsWith('Доля')).title, /жалобы выбора от всех оценок среза/);
  pick('zone-3').dispatch('click');
  const heat = readableText(tiles()[0].querySelector('.problem-tile__value'));
  assert.match(heat, /^Накалённых:/);
  assert.deepEqual(block.element.querySelectorAll('.problem-tile__bar-label').map(readableText), ['Нет', 'Слабый', 'Выраженный', 'Острый'], 'накал словами, 0 — «Нет»: строки воронкой');
  const funnel = tiles()[1].querySelectorAll('.problem-tile__step');
  assert.deepEqual(funnel.map((row) => readableText(row.querySelector('.problem-tile__step-label'))), ['Оценки 1–3', 'Попытки', 'Успешные'], 'обзвон — воронка от базы 1–3');
  assert.match(readableText(funnel[0]), /100,0\s%/, 'база — 100 %');
  assert.match(readableText(funnel[2]), /\(\d+,\d\s%\sот\sпопыток\)/, 'у успешных — доля от попыток в скобках');
  assert.ok(tiles()[2].querySelector('.plan-days__ring'), 'эмоции — кольцо «Дней относительно плана»');
  assert.ok(block.element.querySelector('.problem-tile__details'), 'обзвон ведёт к «Статистике обзвона»');
  const product = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(product, { ...context(true), developer: false });
  assert.equal(product.element.querySelector('.problem-tile__details'), null, 'у продакта «Статистики обзвона» нет — и ссылки на неё');
  assert.ok(product.element.querySelector('.problem-tile__step'), 'positive control: воронка обзвона у продакта на месте');
  assert.match(readableText(tiles()[2]), /Чаще: Усталость, Злость/, 'частые негативные эмоции строкой');

  const bare = createBlock({ id: 'test', title: 'Топ проблем' });
  const unlabeled = current.map(({ emotion, emotion_intensity: intensity, ...row }) => row);
  renderVerbatimCards(bare, context(true, unlabeled, false));
  const bareText = bare.element.querySelectorAll('.problem-tile').map(readableText);
  assert.match(bareText[0], /Эмоции\sне\sразмечены/);
  assert.match(bareText[1], /Нет\sданных\sобзвона/);
  assert.match(bareText[2], /Эмоции\sне\sразмечены/);

  const main = createBlock({ id: 'test', title: 'Топ проблем' });
  renderVerbatimCards(main, context(false));
  assert.equal(main.element.querySelector('.problem-tiles'), null, 'на главной плиток нет');
});

test('накал словами — одна константа: 0 «Нет», 1 «Слабый», 2 «Выраженный», 3 «Острый»; накалённые — от «Выраженного»', async () => {
  const { INTENSITY_LABELS, INTENSITY_HINTS, intensityLabel, SHARP_INTENSITY } = await import('../site/js/core/verbatim.js');
  assert.deepEqual(INTENSITY_LABELS, ['Нет', 'Слабый', 'Выраженный', 'Острый']);
  assert.equal(INTENSITY_HINTS.length, 4);
  assert.match(INTENSITY_HINTS[3], /угроза уйти, деньги под угрозой, ругань/);
  assert.equal(intensityLabel(2), 'Выраженный');
  assert.equal(intensityLabel(null), null);
  assert.equal(INTENSITY_LABELS[SHARP_INTENSITY], 'Выраженный', 'накалённые — с «Выраженного», «Острый» — только 3');
});

test('«Повтор» — тег и фильтр, как «Угроза уйти» и «Деньги под угрозой»', async () => {
  const rows = [labelled('Злость', 3, { voc_ccode: 'R1', mark: 1, repeat_issue: true, churn_threat: true, money_at_risk: true })];
  const [row] = buildVerbatimRows(rows, { items: { R1: { client_comment: 'Синтетика R1' } } }, {});
  assert.deepEqual(row.signals, ['Угроза уйти', 'Повтор', 'Деньги под угрозой']);
  assert.ok(verbatimFilterOptions([row], 'signals').includes('Повтор'));
});

test('месяц начала разметки — из context.emotions.labelledFrom, без него — по данным среза', async () => {
  const { emotionsNoteFor } = await import('../site/js/core/verbatim.js');
  const period = { from: '2026-07-01', to: '2026-10-31' };
  const rows = [labelled('Злость', 3, { appeal_date: '2026-09-03' })];
  assert.equal(emotionsNoteFor({ period, rows, emotions: { labelledFrom: '2026-08-01' } }), 'Эмоции размечены с августа');
  assert.equal(emotionsNoteFor({ period, rows }), 'Эмоции размечены с сентября');
  assert.equal(emotionsNoteFor({ period: { from: '2026-09-01' }, rows, emotions: { labelledFrom: '2026-08' } }), null);
});

test('разметка с сентября: подпись блока, когда период шапки раньше; месяцы без разметки не считаются накалом 0', async () => {
  const { emotionsLabelledSince, emotionsSinceNote, heatOf: heat } = await import('../site/js/core/verbatim.js');
  const rows = [rating({ appeal_date: '2026-07-10' }), rating({ appeal_date: '2026-08-02' }),
    labelled('Злость', 3, { appeal_date: '2026-09-03' }), labelled('Нет', 0, { appeal_date: '2026-10-01' })];
  assert.equal(emotionsLabelledSince(rows), '2026-09');
  assert.equal(emotionsSinceNote({ from: '2026-07-01', to: '2026-10-31' }, '2026-09'), 'Эмоции размечены с сентября');
  assert.equal(emotionsSinceNote({ from: '2026-09-01', to: '2026-10-31' }, '2026-09'), null, 'период внутри разметки — без подписи');
  assert.equal(emotionsSinceNote({ from: '2026-07-01', to: '2026-10-31' }, null), null);
  assert.equal(heat(rows).labelled, 2, 'июль и август без разметки — не в базе, а не накал 0');
});
