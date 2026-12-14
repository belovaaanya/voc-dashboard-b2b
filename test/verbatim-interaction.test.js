import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument, readableText } from './fake-dom.js';
import { rating } from './helpers/ratings.js';

installFakeDocument();
const { createBlock } = await import('../site/js/shell/block.js');
const { renderVerbatimCards } = await import('../site/js/blocks/verbatim-cards.js');
const period = { from: '2026-05-01', to: '2026-05-31' };
const rows = Array.from({ length: 12 }, (_, index) => rating({ voc_ccode: `P${index}`, mark: 1, problem: `Тема ${String(index).padStart(2, '0')}`, domain: `ФО ${String(index).padStart(2, '0')}`, category: `ДКО ${index}`, category_group: `Группа ${String(index).padStart(2, '0')}` }));
rows.push(rating({ voc_ccode: 'other', appeal_date: '2026-05-03', problem: 'Тема 00', domain: 'ФО 00', category: 'ДКО 0', category_group: 'Группа 00', segment: 'КИБ', mark: 3 }));
const data = { items: Object.fromEntries(rows.map((row) => [row.voc_ccode, { client_comment: `Синтетическая цитата ${row.voc_ccode}` }])) };
function context() {
  /* Раздел «Для аналитика»: все колонки и режимы таблицы; главная — отдельным тестом в verbatim-cuts */
  return { analyst: true, rows, slice: rows, previousSlice: [], period, state: { channel: 'АБМ', filters: {}, focus: null },
    verbatim: { status: 'ready', data }, label: (_, code) => code, requestVerbatim() {},
    select: ({ from, to }) => ({ rows: rows.filter((row) => row.appeal_date >= from && row.appeal_date <= to), period: { from, to } }) };
}
/* Название проблемы в строке таблицы — кнопка выбора (J-114) */
const cards = (block) => block.element.querySelectorAll('.problem-table__name');
const rowsOf = (block) => block.element.querySelectorAll('.problem-table__row');
/* В fake DOM событие не всплывает: клик по названию доходит до строки, как в браузере */
const click = (node) => { for (let current = node; current; current = current.parentElement) current.dispatch('click'); };
const more = (block) => block.element.querySelector('.verbatim-problems__more');
const tab = (block, label) => block.element.querySelectorAll('.segmented__tab').find((node) => node.dataset.label === label);

const feedTexts = (block) => block.element.querySelectorAll('.verbatim-feed__quote').map((node) => node.textContent);
/* J-119: ключ строки «ФО и проблематика» — пара; в проверках — название проблемы */
const problemOf = (key) => key.split('\u001f').pop();
const pressed = (block) => cards(block).filter((card) => card.getAttribute('aria-pressed') === 'true').map((card) => problemOf(card.dataset.problemKey));
const selectedRows = (block) => rowsOf(block).filter((row) => row.classList.contains('is-selected')).map((row) => problemOf(row.dataset.problemKey));

test('J-113 первая проблема выбрана сразу, лента — её комментарии от свежих к старым со звёздами, датой и сегментом', () => {
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, context());
  assert.equal(cards(block).length, 10, 'J-128: сначала десять значений');
  assert.equal(rowsOf(block).length, 10);
  assert.deepEqual(pressed(block), ['Тема 00']);
  assert.deepEqual(selectedRows(block), ['Тема 00'], 'выбранная строка — с подложкой');
  assert.deepEqual(feedTexts(block), ['«Синтетическая цитата other»', '«Синтетическая цитата P0»']);
  const [first] = block.element.querySelectorAll('.verbatim-feed__item');
  assert.equal(first.querySelectorAll('.verbatim-card__star--filled').length, 3);
  assert.match(readableText(first.querySelector('.verbatim-feed__source')), /^03\.05\.26 · КИБ · .*Отправка платежа/);
  assert.equal(block.element.querySelector('.problem-spotlight__quotes').getAttribute('aria-label'), 'Комментарии: Тема 00');
  assert.equal(cards(block)[0].getAttribute('aria-controls'), block.element.querySelector('.problem-spotlight').getAttribute('id'), 'строка управляет карточкой над таблицей');
});

test('J-113 клик по строке выбирает проблему: лента меняется, фокус остаётся на строке, выбор — aria-pressed', () => {
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, context());
  cards(block)[2].focus();
  click(cards(block)[2]);
  assert.deepEqual(pressed(block), ['Тема 02']);
  assert.deepEqual(selectedRows(block), ['Тема 02']);
  assert.deepEqual(feedTexts(block), ['«Синтетическая цитата P2»']);
  assert.equal(document.activeElement, cards(block)[2]);
  assert.equal((cards(block)[2].tagName ?? cards(block)[2].tag).toLowerCase(), 'button', 'название — кнопка: Enter и Space работают без своих обработчиков');
  rowsOf(block)[4].dispatch('click');
  assert.deepEqual(pressed(block), ['Тема 04'], 'клик по любой ячейке строки тоже выбирает');
});

test('J-128 «Показать ещё» добавляет десять, «Скрыть» возвращает десять; скрытая выбранная проблема уступает выбор первой', () => {
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, context());
  const hide = () => block.element.querySelector('.verbatim-problems__collapse');
  assert.equal(hide(), null);
  more(block).dispatch('click');
  assert.equal(cards(block).length, 12);
  assert.equal(document.activeElement, cards(block)[10]);
  assert.equal(more(block), null);
  click(cards(block)[11]);
  assert.deepEqual(pressed(block), ['Тема 11']);
  hide().dispatch('click');
  assert.equal(cards(block).length, 10);
  assert.deepEqual(pressed(block), ['Тема 00']);
  assert.deepEqual(feedTexts(block), ['«Синтетическая цитата other»', '«Синтетическая цитата P0»']);
});

test('карточка выбранной проблемы показывает 4 цитаты и добавляет по 4, фокус — на первой новой; «Скрыть» возвращает 4', () => {
  const many = Array.from({ length: 45 }, (_, index) => rating({ voc_ccode: `F${index}`, mark: 2, problem: 'Тема F', appeal_date: `2026-05-${String(1 + (index % 28)).padStart(2, '0')}` }));
  const texts = { items: Object.fromEntries(many.map((row) => [row.voc_ccode, { client_comment: `Отзыв ${row.voc_ccode}` }])) };
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, { ...context(), rows: many, slice: many, verbatim: { status: 'ready', data: texts } });
  const entries = () => block.element.querySelectorAll('.verbatim-feed__item');
  const feedMore = () => block.element.querySelector('.verbatim-feed__more');
  assert.equal(entries().length, 4);
  feedMore().dispatch('click');
  assert.equal(entries().length, 8);
  assert.equal(document.activeElement, entries()[4]);
  for (let index = 0; index < 9; index += 1) feedMore().dispatch('click');
  assert.equal(entries().length, 44);
  feedMore().dispatch('click');
  assert.equal(entries().length, 45);
  const dates = entries().map((node) => node.querySelector('time').getAttribute('datetime'));
  assert.deepEqual(dates, [...dates].sort().reverse(), 'свежие сверху');
  assert.equal(feedMore(), null);
  const feedHide = () => block.element.querySelector('.verbatim-feed__collapse');
  feedHide().dispatch('click');
  assert.equal(entries().length, 4, '«Скрыть» возвращает 4');
  assert.equal(feedHide(), null, 'при 4 показанных «Скрыть» нет');
  assert.equal(document.activeElement, feedMore());
});

test('смена среза и разреза сбрасывает раскрытие и выбор; день графика и режим чисел их не трогают (J-49)', () => {
  const block = createBlock({ title: 'Топ проблем' });
  let ctx = context();
  const expanded = () => { more(block).dispatch('click'); assert.equal(cards(block).length, 12); };
  renderVerbatimCards(block, ctx);
  expanded();
  click(cards(block)[11]);
  tab(block, 'Категория негатива').dispatch('click');
  assert.equal(cards(block).length, 10);
  assert.deepEqual(pressed(block), [problemOf(cards(block)[0].dataset.problemKey)]);
  tab(block, 'Функ. область и проблематика').dispatch('click');
  expanded();
  tab(block, 'Доля').dispatch('click');
  assert.equal(cards(block).length, 12, 'J-142: динамика раскрытие не сбрасывает');
  tab(block, 'Частотность').dispatch('click');
  for (const state of [{ channel: 'НИБ' }, { filters: { segment: ['ММБ'] } }, { driver: { cut: 'trigger', key: 'Отправка платежа' } }]) {
    ctx = { ...ctx, state: { ...ctx.state, ...state } };
    renderVerbatimCards(block, ctx);
    assert.equal(cards(block).length, 10, `сброс: ${Object.keys(state)[0]}`);
    expanded();
  }
  click(cards(block)[11]);
  renderVerbatimCards(block, { ...ctx, state: { ...ctx.state, focus: '2026-05-01' } });
  assert.equal(cards(block).length, 12, 'J-49: день графика блок не меняет и раскрытие не сбрасывает');
  assert.deepEqual(pressed(block), ['Тема 11'], 'и выбор проблемы тоже');
});

test('перерисовка того же среза сохраняет выбор; проблема, которой больше нет, уступает выбор первой', () => {
  const block = createBlock({ title: 'Топ проблем' });
  const ctx = context();
  renderVerbatimCards(block, ctx);
  click(cards(block)[3]);
  renderVerbatimCards(block, ctx);
  assert.deepEqual(pressed(block), ['Тема 03']);
  const narrowed = rows.filter((row) => row.voc_ccode !== 'P3');
  renderVerbatimCards(block, { ...ctx, rows: narrowed, slice: narrowed });
  assert.deepEqual(pressed(block), ['Тема 00']);
});

test('J-128 частотность — числом в колонке на каждый шаг, пустой шаг — серым прочерком', () => {
  const heat = [
    ...Array.from({ length: 4 }, (_, index) => rating({ voc_ccode: `H${index}`, mark: 1, problem: 'Тема H', appeal_date: '2026-05-01' })),
    rating({ voc_ccode: 'H4', mark: 1, problem: 'Тема H', appeal_date: '2026-05-20' }),
    rating({ voc_ccode: 'L0', mark: 2, problem: 'Тема L', appeal_date: '2026-05-20' }),
  ];
  const texts = { items: Object.fromEntries(heat.map((row) => [row.voc_ccode, { client_comment: `Отзыв ${row.voc_ccode}` }])) };
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, { ...context(), rows: heat, slice: heat, verbatim: { status: 'ready', data: texts } });
  const table = block.element.querySelector('.problem-table');
  const head = [...table.querySelector('thead').lastElementChild.children].map((cell) => cell.textContent);
  /* J-142: динамика — правой частью таблицы, после «Есть ли закономерность?» */
  const first = head.indexOf('Есть ли закономерность?') + 1;
  const steps = head.slice(first);
  assert.ok(steps.length > 1 && steps.every((text) => /^\d{2}(\.\d{2})?–\d{2}\.\d{2}$|^\d{2}\.\d{2}$/.test(text)), 'J-131: колонка на шаг, подпись без года');
  const cells = (row) => [...row.children].slice(first, first + steps.length).map(readableText);
  const [hot, low] = rowsOf(block);
  assert.equal(cells(hot)[0], '4', 'число жалоб шага');
  assert.ok(cells(low).includes('—'), 'positive control: у второй темы есть пустой шаг');
  const empty = [...low.children].slice(first, first + steps.length).find((cell) => readableText(cell) === '—');
  assert.match(empty.attributes.class, /problem-table__none/, 'прочерк — серым');
  assert.equal(table.querySelectorAll('.mini-bars').length, 0, 'мини-графиков больше нет');
  assert.equal(table.querySelectorAll('.sparkline').length, 0, 'линий в таблице нет: динамика — только числами');
});

test('J-120, J-190 частая версия — у iOS и Android своя, доля от жалоб своей ОС, процент в подсказке', () => {
  const versioned = [
    rating({ voc_ccode: 'V1', mark: 1, problem: 'Тема V', device_os: 'ios' }),
    rating({ voc_ccode: 'V2', mark: 1, problem: 'Тема V', device_os: 'ios' }),
    rating({ voc_ccode: 'V3', mark: 1, problem: 'Тема V', device_os: 'ios' }),
    rating({ voc_ccode: 'V4', mark: 1, problem: 'Тема V', device_os: 'ios' }),
    rating({ voc_ccode: 'A1', mark: 1, problem: 'Тема V', device_os: 'and' }),
    rating({ voc_ccode: 'A2', mark: 1, problem: 'Тема V', device_os: 'and' }),
  ];
  const versions = { V1: '5.12.0', V2: '5.12.0', V3: '5.12.0', V4: '5.11.2', A1: '12.3.1', A2: '12.3.0' };
  const texts = { items: Object.fromEntries(versioned.map((row) => [row.voc_ccode, { client_comment: `Отзыв ${row.voc_ccode}`, app_version: versions[row.voc_ccode] }])) };
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, { ...context(), rows: versioned, slice: versioned, verbatim: { status: 'ready', data: texts } });
  const heads = [...new Set(block.element.querySelectorAll('.problem-table__head').map((node) => node.textContent))];
  const ios = heads.indexOf('Версия iOS') - 1;
  assert.deepEqual(heads.slice(ios, ios + 4), ['iOS', 'Версия iOS', 'Android', 'Версия Android']);
  const [iosCell, androidCell] = block.element.querySelectorAll('.problem-table__version');
  assert.equal(iosCell.querySelector('.problem-table__version-body').children[0].textContent, '5.12.0');
  const pie = iosCell.querySelector('.share-pie');
  /* 3 из 4 жалоб iOS, а не 3 из 6 всех жалоб проблемы */
  assert.equal(pie.style.getPropertyValue('--share'), '75%');
  assert.match(pie.getAttribute('aria-label'), /^iOS 5\.12\.0: 75,0\s%/);
  assert.equal(androidCell.querySelector('.share-pie').style.getPropertyValue('--share'), '50%');
  assert.doesNotMatch(iosCell.textContent, /%/, 'процента текстом в ячейке нет');
});

test('J-114 у комментария ленты — ОС и версия приложения, когда они есть', () => {
  const device = [
    rating({ voc_ccode: 'D1', mark: 1, problem: 'Тема D', appeal_date: '2026-05-02', device_os: 'ios' }),
    rating({ voc_ccode: 'D2', mark: 1, problem: 'Тема D', appeal_date: '2026-05-01' }),
  ];
  const texts = { items: { D1: { client_comment: 'Отзыв D1', app_version: '5.12.0' }, D2: { client_comment: 'Отзыв D2' } } };
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, { ...context(), rows: device, slice: device, verbatim: { status: 'ready', data: texts } });
  const sources = block.element.querySelectorAll('.verbatim-feed__source').map((node) => node.textContent);
  assert.deepEqual(sources, ['02.05.26 · ММБ · iOS версия 5.12.0 · Отправка платежа', '01.05.26 · ММБ · Отправка платежа']);
});

test('у цитаты — время и пины клиента из выгрузки; нет поля — ни значения, ни пустого разделителя', () => {
  const quoted = [
    rating({ voc_ccode: 'T1', mark: 1, problem: 'Тема T', appeal_date: '2026-05-02' }),
    rating({ voc_ccode: 'T2', mark: 1, problem: 'Тема T', appeal_date: '2026-05-01' }),
    rating({ voc_ccode: 'T3', mark: 2, problem: 'Тема T', appeal_date: '2026-05-01' }),
  ];
  const texts = { items: {
    T1: { client_comment: 'Отзыв T1', appeal_time: '09:05', legalclientid: 'ТЕСТ-U-0000123', legclientauthorizedpersonid: 'ТЕСТ-X-0000123' },
    T2: { client_comment: 'Отзыв T2', legclientauthorizedpersonid: 'ТЕСТ-X-0000456' },
    T3: { client_comment: 'Отзыв T3' },
  } };
  const block = createBlock({ title: 'Топ проблем' });
  const label = (key, code) => (key === 'segment' ? `${code} полностью` : code);
  renderVerbatimCards(block, { ...context(), rows: quoted, slice: quoted, label, verbatim: { status: 'ready', data: texts } });
  const sources = block.element.querySelectorAll('.verbatim-feed__source');
  assert.deepEqual(sources.map(readableText), [
    '02.05.26 09:05 · ММБ — ММБ полностью · Пины ТЕСТ-U-0000123 / ТЕСТ-X-0000123 · Отправка платежа',
    '01.05.26 · ММБ — ММБ полностью · Пин ТЕСТ-X-0000456 · Отправка платежа',
    '01.05.26 · ММБ — ММБ полностью · Отправка платежа',
  ]);
  assert.equal(sources[0].querySelector('time').getAttribute('datetime'), '2026-05-02T09:05');
  assert.equal(sources[1].querySelector('time').getAttribute('datetime'), '2026-05-01', 'без времени — только дата');
  const titles = sources.flatMap((node) => node.querySelectorAll('span').map((child) => child.title).filter(Boolean));
  assert.ok(titles.some((title) => title.includes('ММБ полностью')), 'подсказка сегмента на месте');
  assert.ok(!titles.some((title) => /ТЕСТ-/.test(title)), 'пины не уходят в подсказку');
});

test('у цитаты — «Скопировать отзыв»: текст, оценка, дата со временем, сегмент, пины и признаки', async () => {
  const { feedEntry } = await import('../site/js/blocks/verbatim-cards.js');
  const copied = [];
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (text) => copied.push(text) } } });
  const node = feedEntry({ id: 'T', comment: 'Отзыв T', date: '2026-05-02', time: '09:05', rating: 2, segment: 'ММБ', uPin: 'ТЕСТ-U-0000123', xPin: 'ТЕСТ-X-0000123',
    products: ['ЭЦП'], triggers: ['Подписание'] }, (_key, code) => code);
  const button = node.querySelector('.verbatim-table__copy');
  assert.doesNotMatch(`${button.title} ${button.getAttribute('aria-label')}`, /ТЕСТ-/, 'пины не уходят в подсказку');
  button.click();
  await new Promise((resolve) => setImmediate(resolve));
  Object.defineProperty(globalThis, 'navigator', saved);
  assert.deepEqual(copied, ['«Отзыв T»\nОценка 2 · 02.05.26 09:05 · ММБ · Пины ТЕСТ-U-0000123 / ТЕСТ-X-0000123 · ЭЦП · Подписание']);
});

test('«Открыть таблицу отзывов» — слой во весь экран с таблицей детализации выбранной проблемы; Escape сворачивает', () => {
  const block = createBlock({ title: 'Топ проблем' });
  document.documentElement ??= document.createElement('html');
  const host = document.createElement('main');
  host.append(block.element);
  renderVerbatimCards(block, context());
  const expand = () => block.element.querySelector('[data-action="reviews-expand"]');
  assert.equal(expand().getAttribute('aria-label'), 'Открыть таблицу отзывов');
  assert.ok(block.element.querySelector('.problem-table'), 'до клика таблица на месте');
  expand().click();
  assert.equal(block.isExpanded(), true);
  assert.equal(block.element.querySelector('.problem-table'), null, 'в слое — только выбранная проблема');
  const table = block.element.querySelector('.verbatim-table');
  assert.ok(table.querySelectorAll('.verbatim-head__sort').length >= 10, 'колонки — как у таблицы аналитика');
  const comments = table.querySelectorAll('.verbatim-table__text--comment').map((cell) => cell.textContent);
  assert.equal(comments.length, 2, 'только отзывы выбранной проблемы');
  assert.ok(['Синтетическая цитата other', 'Синтетическая цитата P0'].every((text) => comments.some((comment) => comment.includes(text))));
  assert.equal(expand().getAttribute('aria-label'), 'Свернуть таблицу отзывов');
  assert.equal(document.activeElement, expand(), 'фокус — на кнопке');
  document.dispatch('keydown', { key: 'Escape' });
  assert.equal(block.isExpanded(), false);
  assert.ok(block.element.querySelector('.problem-table'), 'свёрнутая — снова с таблицей');
  assert.equal(expand().getAttribute('aria-label'), 'Открыть таблицу отзывов');
});

test('смена периода в слое: та же проблема и её поиск; нет её в новом срезе — слой сворачивается', () => {
  document.documentElement ??= document.createElement('html');
  const block = createBlock({ title: 'Топ проблем' });
  document.createElement('main').append(block.element);
  renderVerbatimCards(block, context());
  click(rowsOf(block)[1].querySelector('.problem-table__name'));
  block.element.querySelector('[data-action="reviews-expand"]').click();
  const name = () => block.element.querySelector('.problem-spotlight__title').textContent;
  const search = () => block.element.querySelector('.search-field__input');
  const opened = name();
  search().value = 'цитата';
  search().dispatch('input');
  const next = { ...context(), period: { from: period.from, to: '2026-05-30' } };
  renderVerbatimCards(block, next);
  assert.deepEqual([block.isExpanded(), name(), search().value], [true, opened, 'цитата']);
  const rest = rows.filter((row) => !opened.endsWith(row.problem));
  assert.ok(rest.length > 0 && rest.length < rows.length, 'в новом срезе остались другие проблемы');
  renderVerbatimCards(block, { ...next, rows: rest, slice: rest, state: { ...next.state, filters: { segment: ['X'] } } });
  assert.equal(block.isExpanded(), false);
});

test('развёрнутая таблица отзывов сворачивается, если в новом срезе нет выбранной проблемы: слой без «Свернуть» не остаётся', () => {
  document.documentElement ??= document.createElement('html');
  const block = createBlock({ title: 'Топ проблем' });
  document.createElement('main').append(block.element);
  renderVerbatimCards(block, context());
  block.element.querySelector('[data-action="reviews-expand"]').click();
  assert.equal(block.isExpanded(), true);
  const unmarked = [rating({ voc_ccode: 'U1', mark: 2 })];
  renderVerbatimCards(block, { ...context(), rows: unmarked, slice: unmarked, verbatim: { status: 'ready', data: { items: { U1: { client_comment: 'Без разметки' } } } } });
  assert.equal(block.element.querySelector('[data-action="reviews-expand"]'), null, 'проблемы нет — нет и кнопки');
  assert.equal(block.isExpanded(), false);
  assert.equal(document.documentElement.classList.contains('has-expanded-card'), false, 'страница снова прокручивается');
});

test('J-131 подпись шага — без года: в одном месяце «01–07.05», через месяц «28.04–04.05», один день — «31.05»', async () => {
  const { shortBucket } = await import('../site/js/blocks/verbatim-cards.js');
  assert.equal(shortBucket({ from: '2026-05-01', to: '2026-05-07' }), '01–07.05');
  assert.equal(shortBucket({ from: '2026-04-28', to: '2026-05-04' }), '28.04–04.05');
  assert.equal(shortBucket({ from: '2026-05-31', to: '2026-05-31' }), '31.05');
});

test('выбор строки не пересобирает таблицу: прокрутка страницы и фокус на месте (WebKit прижимал прокрутку к низу)', () => {
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, context());
  /* Модель окна без scroll anchoring: удаление строк укорачивает страницу, и прокрутка прижимается к её низу */
  const view = { scrollY: 900 };
  const tbody = block.element.querySelector('tbody');
  const replace = tbody.replaceChildren.bind(tbody);
  tbody.replaceChildren = (...nodes) => { view.scrollY = Math.min(view.scrollY, 400); return replace(...nodes); };
  const before = rowsOf(block);
  cards(block)[3].focus();
  click(cards(block)[3]);
  assert.equal(view.scrollY, 900, 'прокрутка страницы не сдвинулась');
  assert.deepEqual(rowsOf(block), before, 'строки те же узлы');
  assert.deepEqual(selectedRows(block), ['Тема 03']);
  assert.equal(document.activeElement, cards(block)[3], 'фокус на нажатой строке');
  rowsOf(block)[5].dispatch('click');
  assert.equal(view.scrollY, 900);
  assert.deepEqual(pressed(block), ['Тема 05']);
  assert.equal(document.activeElement, cards(block)[5], 'клик по ячейке — фокус на названии строки');
});

test('«Показать ещё» дописывает строки к тем же узлам: прокрутка страницы на месте', () => {
  const block = createBlock({ title: 'Топ проблем' });
  renderVerbatimCards(block, context());
  const view = { scrollY: 900 };
  const tbody = block.element.querySelector('tbody');
  const replace = tbody.replaceChildren.bind(tbody);
  tbody.replaceChildren = (...nodes) => { view.scrollY = Math.min(view.scrollY, 400); return replace(...nodes); };
  const before = rowsOf(block);
  more(block).dispatch('click');
  assert.equal(view.scrollY, 900, 'прокрутка страницы не сдвинулась');
  assert.equal(rowsOf(block).length, 12);
  assert.deepEqual(rowsOf(block).slice(0, 10), before, 'первые строки — те же узлы');
  assert.equal(document.activeElement, cards(block)[10], 'фокус на первой новой строке');
});
