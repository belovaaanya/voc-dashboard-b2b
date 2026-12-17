/** J-151–J-153: расчёт VOC-дайджеста — месяц, недели, группы ДКО, стабильность, детализация. */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { channelLabelSide, shareScale, trendLabelSides, weekLabelSide, labelledPoints, collidingLabels, ROLE_ORDER, roleRule, buildDigest, buildPlatforms, buildProducts, buildRoles, defaultMonth, digestWeeks, filledFrom, monthWeeks, monthsOf, shiftMonth, stabilityDamage } from '../site/js/core/digest.js';
import { calendarRange, customPeriod } from '../site/js/core/period.js';
import { rating } from './helpers/ratings.js';

const fact = (date, mark, extra = {}) => rating({ appeal_date: date, mark, segment: 'ММБ', ...extra });

const monthPeriod = (month) => ({ preset: 'month', ...calendarRange('month', `${month}-01`), complete: true });

test('J-153 weeks SHOULD fully cover the month from Monday to Sunday', () => {
  assert.deepEqual(monthWeeks('2026-05'), { from: '2026-04-27', to: '2026-05-31' }, 'май 2026: с пн 27.04 по вс 31.05');
  assert.deepEqual(monthWeeks('2026-06'), { from: '2026-06-01', to: '2026-07-05' }, '1 июня — понедельник');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
});

test('J-151 the default month SHOULD be the last complete one', () => {
  const rows = [fact('2026-04-10', 5), fact('2026-05-31', 5), fact('2026-06-03', 5)];
  assert.deepEqual(monthsOf(rows), ['2026-04', '2026-05', '2026-06']);
  assert.equal(defaultMonth(rows), '2026-05', 'июнь не закончен');
  assert.equal(defaultMonth([...rows, fact('2026-06-30', 5)]), '2026-06', 'данные до конца месяца — месяц полный');
});

test('J-153 DKO groups SHOULD skip «Прочее» and keep the most frequent categories inside each group', () => {
  const dko = (date, mark, category, group) => fact(date, mark, { dko_category: category, category_group: group, has_feedback: true });
  const rows = [
    ...Array.from({ length: 5 }, () => dko('2026-05-05', 4, 'Частая', 'Группа А')),
    dko('2026-05-05', 1, 'Редкая, но тяжёлая', 'Группа А'),
    dko('2026-05-05', 1, 'Другое', 'Прочее'),
    fact('2026-05-06', 5),
  ];
  const digest = buildDigest({ rows, month: '2026-05', reference: null, channel: 'АБМ' });
  assert.deepEqual(digest.groups.map(({ name }) => name), ['Группа А'], '«Прочее» не показывается');
  assert.deepEqual(digest.groups[0].categories.map(({ name }) => name), ['Частая', 'Редкая, но тяжёлая'], 'по числу жалоб, а не по доле');
  const [category] = digest.groups[0].categories;
  assert.ok(category.damages.at(-1) < 0, 'урон — со знаком минус');
  assert.equal(category.shares.at(-1), 5 / 7, 'доля — по числу жалоб, не по потерям (5 / 13)');
  assert.equal(digest.groups[0].share, 6 / 7, 'доля группы — по числу; «Прочее» остаётся в знаменателе');
  assert.equal(digest.segments[0].weekly.length, 5, 'пять недель мая');
  assert.ok(digest.segments.every((segment) => !('noteSource' in segment)), 'J-180: вывод сегмента только по данным, архива формулировок нет');
});

test('DKO categories SHOULD match the DKO report: the same name in two groups stays apart, renamed login categories join', () => {
  const dko = (date, mark, category, group) => fact(date, mark, { dko_category: category, category_group: group, has_feedback: true });
  const rows = [
    dko('2026-05-05', 1, 'Комиссии', 'Процессы'), dko('2026-05-05', 3, 'Комиссии', 'Продукты'), dko('2026-05-05', 1, 'Прочее', 'Продукты'),
    dko('2026-04-05', 1, 'Проблемы со входом / регистрацией в АБМ', 'Сбои'), dko('2026-05-05', 2, 'Проблемы с входом / регистрацией', 'Сбои'),
    dko('2026-05-05', 4, 'Вопросы по ФЛ', 'Вопросы по ФЛ'),
  ];
  const digest = buildDigest({ rows, month: '2026-05', reference: null, channel: 'АБМ' });
  const group = (name) => digest.groups.find((item) => item.name === name);
  const names = (name) => group(name).categories.map((category) => category.name);
  const close = (actual, expected, text) => assert.ok(Math.abs(actual - expected) < 1e-9, `${text}: ${actual}`);
  /* Потери 4 + 2 + 4 + 3 + 1 = 14 на 5 оценок: 5 − VOC = 2,8, урон — потери / 5 */
  close(group('Процессы').categories[0].damages.at(-1), -0.8, 'одно название в двух группах — две категории');
  close(group('Продукты').categories[0].damages.at(-1), -0.4, 'и во второй группе — только её жалобы');
  assert.deepEqual(names('Продукты'), ['Комиссии'], 'категория «Прочее» не выводится');
  close(group('Продукты').damage, -1.2, 'урон группы «Прочее» включает');
  assert.deepEqual(names('Сбои'), ['Проблемы с входом / регистрацией']);
  assert.ok(group('Сбои').categories[0].damages.at(-2) < 0, 'апрель под старым названием — в той же строке');
  close(group('Процессы').share, 0.2, 'доля группы — одна жалоба из пяти, хотя потерь у неё 4 из 14');
  assert.equal(digest.groups[0].name, 'Продукты', 'первая — группа с наибольшим числом жалоб');
  assert.deepEqual(names('Вопросы по ФЛ'), ['Нет категории'], 'название группы не повторяется строкой');
  close(digest.groups.reduce((sum, { damage }) => sum + damage, 0), -2.8, 'урон групп в сумме — 5 − VOC');
});

test('J-151 stability damage SHOULD use only the cross group «Сбои / тех. проблемы»', () => {
  const dko = (mark, cross) => fact('2026-05-05', mark, { dko_category: 'Категория', category_group: 'Группа', ...(cross ? { category_cross: cross } : {}) });
  const rows = [dko(1, 'Сбои / тех. проблемы'), dko(3, null), fact('2026-05-05', 5)];
  const damage = stabilityDamage(rows, null);
  assert.ok(damage < 0);
  assert.equal(stabilityDamage([dko(3, null), fact('2026-05-05', 5)], null), -0, 'без сбоев урона нет');
});

test('«iOS / Android» SHOULD give each OS VOC by month and the gap', () => {
  const rows = [
    fact('2026-05-05', 5, { device_os: 'iOS' }), fact('2026-05-05', 4, { device_os: 'Android' }),
    fact('2026-06-05', 5, { device_os: 'ios' }), fact('2026-06-05', 3, { device_os: 'AND' }),
  ];
  const detail = buildPlatforms({ rows, month: '2026-06', reference: null });
  assert.deepEqual(detail.platforms.map(({ name }) => name), ['iOS', 'Android']);
  assert.equal(detail.gap, 2);
  assert.equal(detail.previousGap, 1);
});

test('half-year line SHOULD start at the first month with VOC in any series and keep inner gaps', () => {
  assert.equal(filledFrom([null, null, 4.8, null, 4.9]), 2);
  assert.equal(filledFrom([null, null, null, 4.7], [null, 4.6, null, 4.8]), 1, 'начало — по любому ряду');
  assert.equal(filledFrom([4.8, null, 4.9]), 0);
  assert.equal(filledFrom([null, null]), 0, 'без значений — весь ряд');
});

test('mobile channel summary SHOULD draw iOS and Android with the channel: every line is labelled, the legend names the lines', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { createBlock } = await import('../site/js/shell/block.js');
  const { renderDigestSummary } = await import('../site/js/blocks/digest.js');
  const rows = [
    fact('2026-04-05', 5, { device_os: 'iOS' }), fact('2026-04-05', 4, { device_os: 'Android' }),
    fact('2026-05-05', 5, { device_os: 'iOS' }), fact('2026-05-05', 4, { device_os: 'Android' }),
  ];
  const summary = (channel) => {
    const block = createBlock({ title: 'Итог' });
    renderDigestSummary(block, { channelRows: [...rows], state: { channel }, period: monthPeriod('2026-05'), reference: null });
    return block.element;
  };
  const texts = (node, selector) => node.querySelectorAll(selector).map((item) => item.textContent);
  const mobile = summary('АБМ');
  const layers = mobile.querySelector('.digest-trend__chart').children;
  assert.equal(layers.length, 3);
  for (const layer of layers) assert.deepEqual(texts(layer, '.sparkline-labels__tick'), ['апр', 'май'], 'шкала — только месяцы с оценками');
  assert.deepEqual([...layers].map((layer) => texts(layer, '.sparkline-labels__value').length), [2, 2, 2], 'подписаны все три линии');
  assert.deepEqual([...layers].map((layer) => texts(layer, '.sparkline-labels__value--below').length).slice(0, 2), [0, 2], 'iOS — над линией, Android — под ней');
  assert.match(mobile.querySelector('.digest-trend__legend').textContent, /АБМ.*iOS.*Android/);
  const web = summary('НИБ');
  assert.equal(web.querySelector('.digest-trend__chart').children.length, 1, 'positive control: у другого канала — одна линия');
  assert.equal(web.querySelector('.digest-trend__legend'), null);
});

test('category tint SHOULD start at 2 % and grow with the share', () => {
  const shares = [0.3, 0.1, 0.05, 0.03, 0.02, 0.019];
  const scale = shareScale(shares);
  const strengths = shares.map((share) => scale(share).strength);
  assert.deepEqual(shares.map((share) => scale(share).muted), [false, false, false, false, false, true], 'порог — 2 %');
  assert.equal(strengths[0], 1, 'самая большая доля — полный тон');
  assert.ok(strengths.every((strength, index) => index === 0 || strength < strengths[index - 1]), 'меньше доля — слабее тон');
  assert.ok(shareScale([0.04, 0.03])(0.04).strength < 0.5, 'месяц без крупных долей не горит полным тоном');
  assert.deepEqual(shareScale([null, 0])(0), { strength: 0, muted: true }, 'месяц без негатива — серая плитка');
});

test('platform label SHOULD step back when it would cover the channel or the other platform', () => {
  const domain = { min: 4, max: 5 };
  const sides = (channel, ...platforms) => trendLabelSides({ channel, platforms, domain });
  assert.deepEqual(sides(4.5, 4.8, 4.2), { channel: 'above', platforms: ['above', 'below'] }, 'positive control: просторно — подписаны все');
  assert.deepEqual(sides(4.5, 4.52, 4.48).platforms.filter(Boolean).length, 1, 'линии почти сошлись — остаётся число канала и одно с другой стороны');
  assert.deepEqual(sides(4.5, 4.5, null).platforms, [null, null], 'единственная ОС совпала с каналом — второго такого же числа нет');
  assert.deepEqual(sides(4.2, 4.8, 4.79).platforms, ['above', null], 'обе ОС выше канала (есть оценки без ОС) — друг на друга не наезжают');
});

test('channel label SHOULD move below the point only when the line above is close and there is more room below', () => {
  const domain = { min: 4, max: 5 };
  const side = (channel, ...platforms) => channelLabelSide({ channel, platforms, domain });
  assert.equal(side(4.5, 4.55, 4), 'below');
  assert.equal(side(4.5, 4.9, 4.1), 'above', 'сверху просторно');
  assert.equal(side(4.5, 4.6, 4.45), 'above', 'снизу ещё теснее');
  assert.equal(side(4.5), 'above');
  assert.equal(side(null, 4.6, 4.4), 'above');
});

test('weekly line SHOULD always keep the labels of the lowest, the highest and the last point', () => {
  assert.deepEqual([...labelledPoints([4.7, 4.9, 4.6, null, 4.8])].sort(), [1, 2, 4]);
  assert.deepEqual([...labelledPoints([4.7])], [0]);
  assert.deepEqual([...labelledPoints([4.9, 4.6, 4.8, null])].sort(), [0, 1, 2], 'последняя неделя без оценок — подписана последняя известная');
});

test('weekly line SHOULD hide only the labels that collide with a kept one', () => {
  const box = (left, top = 0) => ({ left, right: left + 28, top, bottom: top + 12 });
  assert.deepEqual([...collidingLabels([box(0), box(40), box(80)], [true, false, true])], [], 'места хватает — подписаны все');
  assert.deepEqual([...collidingLabels([box(0), box(20), box(60)], [true, false, true])], [1]);
  assert.deepEqual([...collidingLabels([box(0), box(20, 30), box(60)], [true, false, true])], [], 'по высоте разошлись');
  assert.deepEqual([...collidingLabels([box(0), box(20), box(40)], [false, false, false])], [1], 'скрытая подпись место не занимает');
  assert.deepEqual([...collidingLabels([box(0), box(20)], [true, true])], [], 'ключевые остаются всегда');
  assert.deepEqual([...collidingLabels([box(0), box(29), box(80)], [true, false, true])], [1], 'просвет меньше 4 px — числа слились бы');
});

test('segment line SHOULD label every week with ratings', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { createBlock } = await import('../site/js/shell/block.js');
  const { digestSegment } = await import('../site/js/blocks/digest.js');
  const rows = [['2026-05-05', 5], ['2026-05-12', 4], ['2026-05-20', 3], ['2026-05-26', 5]].map(([date, mark]) => fact(date, mark));
  const block = createBlock({ title: 'Сегмент' });
  digestSegment(0)(block, { channelRows: rows, state: { channel: 'НИБ', filters: {} }, period: monthPeriod('2026-05'), reference: null, label: (key, code) => code });
  assert.deepEqual(block.element.querySelectorAll('.sparkline-labels__value').map((node) => node.textContent), ['5,00', '4,00', '3,00', '5,00']);
});

test('weekly line SHOULD put the label of a low point below it and the others above', () => {
  const sides = (values) => values.map((value, index) => (value === null ? null : weekLabelSide(values, index)));
  assert.deepEqual(sides([4.67, 4.69, 4.75, 4.7, 4.73]), ['below', 'above', 'above', 'below', 'above']);
  assert.deepEqual(sides([4.74, 4.64, 4.71]), ['above', 'below', 'above']);
  assert.deepEqual(sides([4.8, 4.7]), ['above', 'below'], 'последняя точка внизу — линия приходит сверху');
  assert.deepEqual(sides([4.7, null, 4.8]), ['above', null, 'above'], 'без соседей подпись на обычном месте');
  assert.deepEqual(sides([4.7, 4.7]), ['above', 'above'], 'ровная линия');
  assert.deepEqual(sides([4.9, 4.7, 4.7, 4.9]), ['above', 'below', 'below', 'above'], 'полка внизу');
});

test('segment and role lines SHOULD start at the first week with ratings', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { createBlock } = await import('../site/js/shell/block.js');
  const { digestRole, digestSegment } = await import('../site/js/blocks/digest.js');
  const rows = ['2026-05-12', '2026-05-20', '2026-05-26'].map((date) => fact(date, 5, { role: 'Предприниматель' }));
  const context = { channelRows: rows, state: { channel: 'НИБ', filters: {} }, period: monthPeriod('2026-05'), reference: null, label: (key, code) => code };
  const ticks = (block) => block.element.querySelectorAll('.sparkline-labels__tick').map((node) => node.textContent);
  const segment = createBlock({ title: 'Сегмент' });
  digestSegment(0)(segment, context);
  assert.deepEqual(ticks(segment), ['11.05', '18.05', '25.05'], 'недели 27.04 и 04.05 без оценок — не часть линии');
  const role = createBlock({ title: 'Роль' });
  digestRole(0)(role, context);
  assert.deepEqual(ticks(role), ['11.05', '18.05', '25.05']);
});

test('role tiles SHOULD share one x scale from the first point any role has ratings, as the caption', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { createBlock } = await import('../site/js/shell/block.js');
  const { digestRole, renderRoles } = await import('../site/js/blocks/digest.js');
  const rows = [
    ...['2026-05-12', '2026-05-20', '2026-05-26'].map((date) => fact(date, 5, { role: 'Предприниматель' })),
    fact('2026-05-05', 4, { role: 'Бухгалтер' }),
    /* Июнь в выгрузке — май законченный: окно недель — его недели, без сдвига */
    fact('2026-06-02', 5, { role: 'Сотрудник' }),
  ];
  const context = { channelRows: rows, state: { channel: 'НИБ', filters: {} }, period: monthPeriod('2026-05'), reference: null, label: (key, code) => code };
  const ticks = (block) => block.element.querySelectorAll('.sparkline-labels__tick').map((node) => node.textContent);
  const page = createBlock({ title: 'Роли' });
  renderRoles(page, context);
  assert.match(page.element.querySelector('.roles-caption').textContent, /недели 04\.05 — 31\.05/);
  const entrepreneur = createBlock({ title: 'Роль' });
  digestRole(0)(entrepreneur, context);
  assert.deepEqual(ticks(entrepreneur), ['04.05', '11.05', '18.05', '25.05'], 'пустая неделя 04.05 у роли — разрыв, а не обрезка');
  const accountant = createBlock({ title: 'Роль' });
  digestRole(2)(accountant, context);
  assert.deepEqual(ticks(accountant), ['04.05', '11.05', '18.05', '25.05']);
});

test('шаг «Месяцы» плитки роли: месяцы буквами, год — только через границу года', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { createBlock } = await import('../site/js/shell/block.js');
  const { digestRole, renderRoles } = await import('../site/js/blocks/digest.js');
  const axis = (dates) => {
    const rows = dates.map((date) => fact(date, 5, { role: 'Предприниматель' }));
    const context = { channelRows: rows, state: { channel: 'НИБ', filters: {} }, period: monthPeriod(dates.at(-1).slice(0, 7)), reference: null, label: (key, code) => code };
    const page = createBlock({ title: 'Роли' });
    renderRoles(page, context);
    const tab = (label) => page.element.querySelectorAll('.segmented__tab').find((node) => node.dataset.label === label);
    tab('Месяцы').click();
    const tile = createBlock({ title: 'Роль' });
    digestRole(0)(tile, context);
    tab('Недели').click();
    return tile.element.querySelectorAll('.sparkline-labels__tick').map((node) => node.textContent);
  };
  assert.deepEqual(axis(['2026-04-10', '2026-05-31']), ['апр', 'май']);
  assert.deepEqual(axis(['2025-12-10', '2026-01-31']), ['дек 25', 'янв 26']);
});

test('mobile segment SHOULD show marks 5…1 when ratings are below the «Мало оценок» threshold', () => {
  const rows = [fact('2026-05-05', 5, { segment: 'КИБ' }), fact('2026-05-06', 2, { segment: 'КИБ' })];
  const mobile = buildDigest({ rows, month: '2026-05', reference: null, channel: 'АБМ' });
  const kib = mobile.segments.find(({ code }) => code === 'КИБ');
  assert.deepEqual(kib.spread.map(({ score, count }) => [score, count]), [[5, 1], [4, 0], [3, 0], [2, 1], [1, 0]]);
  assert.equal(kib.spread[0].share, 0.5);
  const web = buildDigest({ rows, month: '2026-05', reference: null, channel: 'НИБ' });
  assert.equal(web.segments.find(({ code }) => code === 'КИБ').spread, null, 'только мобильный канал');
});

const PRODUCTS = { operations: { НИБ: Object.fromEntries(['Платежи', 'Выписка', 'Счета', 'Карты', 'Кредиты', 'Чат', 'Архив', 'Налоги', 'Лента']
  .map((product) => [`т-${product}`, { product }])) } };
const roleMonth = (list, reference = PRODUCTS) => buildRoles({ rows: list, period: monthPeriod('2026-05'), reference, channel: 'НИБ' }).roles[0];
const productRatings = (count, mark, ...products) => Array.from({ length: count }, () => fact('2026-05-10', mark,
  { channel: 'НИБ', role: 'Предприниматель', operations: products.map((product) => `т-${product}`) }));

test('role factors SHOULD be the three products that lift and the three that drop the role VOC most, by influence', () => {
  const rows = [
    ...productRatings(200, 5, 'Платежи'), ...productRatings(160, 5, 'Выписка'), ...productRatings(120, 5, 'Счета'), ...productRatings(80, 5, 'Карты'),
    ...productRatings(160, 1, 'Кредиты'), ...productRatings(120, 1, 'Чат'), ...productRatings(80, 1, 'Архив'), ...productRatings(40, 1, 'Налоги'),
  ];
  const role = roleMonth([...rows, fact('2026-04-10', 1, { channel: 'НИБ', role: 'Предприниматель', operations: ['т-Платежи'] })]);
  assert.deepEqual(role.drivers.map(({ key }) => key), ['Платежи', 'Выписка', 'Счета'], 'четвёртый не входит; прошлый месяц не считается');
  assert.deepEqual(role.antidrivers.map(({ key }) => key), ['Кредиты', 'Чат', 'Архив'], 'сильнейший — первым');
  const mean = (list) => list.reduce((sum, { mark }) => sum + mark, 0) / list.length;
  const without = mean(rows.filter(({ operations }) => !operations.includes('т-Кредиты')));
  assert.ok(Math.abs(role.antidrivers[0].influence - (mean(rows) - without)) < 1e-9, 'влияние — VOC роли минус VOC роли без продукта');
  assert.ok(Math.abs(role.antidrivers[0].vocWithout - without) < 1e-9);
});

test('digest products SHOULD use the month of the whole channel without cashback and the same influence as role tiles', async () => {
  const rows = [...productRatings(100, 5, 'Платежи'), ...productRatings(60, 1, 'Кредиты')];
  const cashback = Array.from({ length: 40 }, () => fact('2026-05-10', 5, { channel: 'НИБ', operations: ['Подтверждение категорий кэшбека'] }));
  const old = productRatings(50, 1, 'Платежи').map((row) => ({ ...row, appeal_date: '2026-04-10' }));
  const digest = buildProducts({ rows: [...rows, ...cashback, ...old], month: '2026-05', reference: PRODUCTS });
  assert.equal(digest.voc, 3.5, '(100 × 5 + 60 × 1) / 160: без кэшбэка и прошлого месяца');
  const role = roleMonth(rows);
  assert.deepEqual([digest.drivers, digest.antidrivers], [role.drivers, role.antidrivers]);

  const { installFakeDocument, readableText } = await import('./fake-dom.js');
  installFakeDocument();
  const { createBlock } = await import('../site/js/shell/block.js');
  const { renderDigestProducts } = await import('../site/js/blocks/digest.js');
  const block = createBlock({ title: 'Продукты' });
  renderDigestProducts(block, { channelRows: rows, state: { channel: 'НИБ', filters: {} }, period: monthPeriod('2026-05'), reference: PRODUCTS, label: (_key, code) => code });
  assert.deepEqual(block.element.querySelectorAll('.digest-subhead').map(readableText), ['Драйверы', 'Антидрайверы']);
  assert.match(block.element.querySelectorAll('.digest-hbars__row')[1].getAttribute('aria-label'), /^Кредиты: VOC 1,00, влияние −/);
});

test('digest products SHOULD keep a small influence unless it rounds to zero; neither digest nor roles show unmapped triggers', () => {
  const products = (rows, reference = PRODUCTS) => buildProducts({ rows, month: '2026-05', reference });
  const rows = (low) => [...productRatings(400, 5, 'Платежи'), ...productRatings(399, 5, 'Чат'), ...productRatings(low, 1, 'Чат')];
  assert.deepEqual(products(rows(1)).antidrivers.map(({ key }) => key), ['Чат'], 'на плитке роли такое влияние — около нуля');
  const flat = products([...productRatings(100, 4, 'Платежи'), ...productRatings(100, 4, 'Выписка')]);
  assert.deepEqual([flat.drivers, flat.antidrivers], [[], []]);
  const tiny = products([...productRatings(4000, 5, 'Платежи'), ...productRatings(3999, 5, 'Чат'), ...productRatings(1, 4, 'Чат')]);
  assert.deepEqual([tiny.drivers, tiny.antidrivers], [[], []], 'ненулевое влияние, которое округляется до 0,000');
  const unmapped = { operations: { НИБ: { 'т-Платежи': { product: 'Платежи' }, 'т-Чат': { product: 'Без сопоставления' } } } };
  const mixed = [...productRatings(60, 5, 'Платежи'), ...productRatings(60, 1, 'Чат')];
  assert.deepEqual([products(mixed, unmapped).antidrivers, roleMonth(mixed, unmapped).antidrivers], [[], []]);
});

test('role factors SHOULD skip ratings without a product, near-zero influence and a product covering every rating', () => {
  const unlabelled = Array.from({ length: 40 }, () => fact('2026-05-10', 1, { channel: 'НИБ', role: 'Предприниматель', operations: ['неизвестный'] }));
  const role = roleMonth([...productRatings(100, 5, 'Платежи'), ...unlabelled]);
  assert.deepEqual([role.drivers.map(({ key }) => key), role.antidrivers], [['Платежи'], []], '«Без разметки» — не антидрайвер');
  const flat = roleMonth([...productRatings(100, 4, 'Платежи'), ...productRatings(100, 4, 'Выписка')]);
  assert.deepEqual([flat.drivers, flat.antidrivers], [[], []], 'VOC без продукта тот же');
  const single = roleMonth(productRatings(100, 3, 'Платежи'));
  assert.deepEqual([single.drivers, single.antidrivers], [[], []], 'все оценки роли с продуктом — сравнивать не с чем');
});

test('role factors SHOULD drop a small but non-zero influence and the ignored «Не дозвонились», and order ties by name', () => {
  const small = (low) => roleMonth([...productRatings(400, 5, 'Платежи'), ...productRatings(399, 5, 'Чат'), ...productRatings(low, 1, 'Чат')]);
  assert.deepEqual(small(1).antidrivers, [], 'влияние −0,005 < x < 0 — около нуля');
  assert.deepEqual(small(8).antidrivers.map(({ key }) => key), ['Чат'], 'positive control: то же с заметным влиянием');
  const ignored = { operations: { НИБ: { 'т-Платежи': { product: 'Платежи' }, 'т-Чат': { product: 'Не дозвонились' } } } };
  assert.deepEqual(roleMonth([...productRatings(60, 5, 'Платежи'), ...productRatings(60, 1, 'Чат')], ignored).antidrivers, []);
  const tie = roleMonth([...productRatings(40, 5, 'Чат'), ...productRatings(40, 5, 'Архив'), ...productRatings(40, 1, 'Налоги')]);
  assert.deepEqual(tie.drivers.map(({ key }) => key), ['Архив', 'Чат']);
});

test('role factors SHOULD compare only samples of at least 30 ratings on both sides', () => {
  const dominant = (rest) => roleMonth([...productRatings(60, 5, 'Платежи'), ...productRatings(rest, 1, 'Выписка')]);
  assert.deepEqual([dominant(29).drivers, dominant(29).antidrivers], [[], []], 'рядом с продуктом роли — горстка оценок: влияние «+4» ничего не значит');
  assert.deepEqual([dominant(30).drivers.length, dominant(30).antidrivers.length], [1, 1], 'positive control: ровно порог — считаем');
});

test('roles SHOULD follow the «С кэшбеком» switch: on counts every rating, off drops cashback confirmations', () => {
  const at = (date, mark, extra = {}) => fact(date, mark, { role: 'Бухгалтер', ...extra });
  const cashback = { operations: ['Подтверждение категорий кэшбека'] };
  const rows = [at('2026-04-10', 3), at('2026-04-10', 5, cashback), at('2026-05-10', 2), at('2026-05-10', 5, cashback), at('2026-05-11', 4, cashback)];
  const role = (includeCashback) => buildRoles({ rows, period: monthPeriod('2026-05'), reference: null, channel: 'НИБ', includeCashback }).roles.find(({ role: name }) => name === 'Бухгалтер');
  const on = role(true);
  const off = role(false);
  assert.deepEqual([on.count, on.voc, on.previousCount], [3, 11 / 3, 2], 'с кэшбеком: все оценки, (2 + 5 + 4) / 3');
  assert.deepEqual([off.count, off.voc, off.previousCount], [1, 2, 1], 'без кэшбека: только оценка 2');
  assert.equal(on.monthly.at(-1).voc, on.voc, 'линия — по тем же оценкам, что число');
  assert.equal(off.monthly.at(-1).voc, off.voc);
  assert.deepEqual(role(undefined), on, 'по умолчанию — с кэшбеком, как переключатель шапки');
});

test('J-162 roles SHOULD be the four customer roles in order', () => {
  const at = (date, mark, role, extra = {}) => fact(date, mark, { role, ...extra });
  const rows = [
    at('2026-04-10', 5, 'Бухгалтер'),
    at('2026-04-10', 2, 'Бухгалтер', { problem: 'Выписка' }),
    at('2026-05-10', 4, 'Бухгалтер', { problem: 'Выписка' }),
    at('2026-05-10', 3, 'Бухгалтер', { problem: 'Выписка' }),
    at('2026-05-10', 1, 'Бухгалтер', { problem: 'Платёж' }),
    at('2026-05-10', 5, 'Бухгалтер', { problem: 'Похвала не жалоба' }),
    at('2026-05-10', 2, 'Бухгалтер', { problem: 'Баннеры' }),
    at('2026-05-10', 2, 'Бухгалтер', { problem: 'Курс валют' }),
    at('2026-01-15', 4, 'Бухгалтер'),
    at('2026-05-11', 2, 'Предприниматель'),
    at('2026-05-12', 5, 'Сотрудник'),
    at('2026-05-12', 5, null),
    at('2026-06-02', 5, 'Сотрудник'),
  ];
  const { roles, weeks } = buildRoles({ rows, period: monthPeriod('2026-05'), reference: null, channel: 'АБМ' });
  assert.deepEqual(weeks, { from: '2026-04-27', to: '2026-05-31' });
  assert.deepEqual(roles.map(({ role }) => role), ROLE_ORDER, 'четыре роли заказчика на своих местах, другие роли не показываются');
  assert.deepEqual(ROLE_ORDER, ['Предприниматель', 'Альфа-Босс', 'Бухгалтер', 'Фин.эксперт'], 'по строкам 2×2: слева Предприниматель и Бухгалтер');
  const accountant = roles[2];
  assert.equal(accountant.count, 6);
  assert.equal(accountant.countDelta, 4);
  assert.equal(accountant.weekly.length, 5, 'недели мая');
  assert.deepEqual(accountant.monthly.map(({ month }) => month), ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05'], 'полгода по выбранный месяц');
  assert.deepEqual(accountant.monthly.map(({ count }) => count), [0, 1, 0, 0, 2, 6]);
  assert.equal(roles[1].count, 0, 'роль без оценок остаётся на своём месте');
  assert.equal(accountant.sufficient, false, 'D-25: 6 оценок — «Мало оценок», роль не задаёт общую шкалу плиток');
  const owner = roles[0];
  assert.equal(owner.countDelta, null, 'J-172: в апреле у роли оценок нет — дельты нет, а не «+всё»');
  assert.equal(owner.delta, null);
  assert.deepEqual(buildRoles({ rows: [at('2026-05-12', 5, 'Сотрудник')], period: monthPeriod('2026-05'), reference: null, channel: 'АБМ' }).roles, [],
    'нет оценок четырёх ролей — плиток нет');
});

test('roles SHOULD shift the weekly window in an unfinished month: last point — last date with ratings, as many weeks as a full month', () => {
  const at = (date, role) => fact(date, 5, { role });
  const rows = [at('2026-11-03', 'Бухгалтер'), at('2026-11-11', 'Предприниматель'), at('2026-10-20', 'Бухгалтер'), at('2026-10-08', 'Бухгалтер')];
  const { weeks, weekWindow, roles, period } = buildRoles({ rows, period: monthPeriod('2026-11'), reference: null, channel: 'АБМ' });
  assert.deepEqual(roles[0].weekly.map(({ from }) => from), ['2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09'],
    'ноябрь 2026 — 6 недель (26.10–06.12); последняя — неделя 11.11, остальные — октябрь; хвоста до 06.12 нет');
  assert.deepEqual([weeks.from, weeks.to, weekWindow.count, weekWindow.shifted], ['2026-10-05', '2026-11-11', 6, true]);
  assert.equal(roles[2].weekly[0].count, 1, 'октябрьские оценки попадают в окно');
  assert.deepEqual(period, { preset: 'month', from: '2026-11-01', to: '2026-11-11', complete: false }, 'период для прогноза по темпу');
  const full = buildRoles({ rows: [at('2026-05-12', 'Бухгалтер'), at('2026-06-02', 'Бухгалтер')], period: monthPeriod('2026-05'), reference: null, channel: 'АБМ' });
  assert.deepEqual([full.roles[2].weekly.length, full.weeks.from, full.weekWindow.shifted, full.period.complete], [5, '2026-04-27', false, true],
    'после месяца данные есть — его недели, как раньше');
});

test('roles SHOULD count every rating of a period longer than a month and compare with the previous period', () => {
  const at = (date, mark) => fact(date, mark, { role: 'Бухгалтер' });
  const rows = [at('2026-01-20', 5), at('2026-07-05', 3), at('2026-09-30', 5), at('2026-10-01', 2), at('2026-11-15', 4), at('2026-12-14', 3)];
  const quarter = { preset: 'quarter', from: '2026-10-01', to: '2026-12-14', complete: false };
  const data = buildRoles({ rows, period: quarter, reference: null, channel: 'НИБ' });
  const accountant = data.roles[2];
  assert.deepEqual([accountant.count, accountant.voc], [3, 3], 'октябрь, ноябрь и декабрь, а не только декабрь');
  assert.deepEqual([accountant.previousCount, accountant.delta], [2, -1], 'идущий квартал — к прошлому кварталу целиком, как карточки метрик');
  assert.deepEqual([data.month, data.monthsOnly, data.period], [null, true, quarter]);
  assert.deepEqual([data.comparedTo.from, data.comparedTo.to], ['2026-07-01', '2026-09-30']);
  assert.deepEqual(accountant.monthly.map(({ month }) => month), ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  const custom = buildRoles({ rows, period: customPeriod('2026-10-01', '2026-11-30'), reference: null, channel: 'НИБ' });
  assert.deepEqual([custom.roles[2].count, custom.comparedTo.from, custom.comparedTo.to], [2, '2026-08-01', '2026-09-30'], 'произвольный период — к такому же числу дней');
  const year = buildRoles({ rows, period: customPeriod('2026-01-01', '2026-12-14'), reference: null, channel: 'НИБ' });
  assert.equal(year.roles[2].monthly.length, 12, 'линия покрывает весь период');
  assert.equal(year.comparedTo, null, 'до начала выгрузки сравнивать не с чем');
});

test('roles SHOULD keep a calendar month whole whether it is a preset or picked by dates, even if the channel ends earlier', () => {
  const rows = [fact('2026-11-10', 4, { role: 'Бухгалтер' }), fact('2026-12-14', 5, { role: 'Бухгалтер' })];
  const tiles = (period) => buildRoles({ rows, period, reference: null, channel: 'НИБ' });
  const preset = tiles({ preset: 'month', from: '2026-12-01', to: '2026-12-14', complete: false });
  assert.deepEqual(tiles(customPeriod('2026-12-01', '2026-12-14')), preset);
  assert.deepEqual([preset.month, preset.monthsOnly, preset.roles[2].previousCount], ['2026-12', false, 1]);
  const lagging = buildRoles({ rows, period: { preset: 'month', from: '2026-12-01', to: '2026-12-16', complete: false }, reference: null, channel: 'НИБ' });
  assert.deepEqual([lagging.month, lagging.period.to], ['2026-12', '2026-12-14'], 'прогноз — по последнюю оценку канала');
});

test('a quarter or rolling days that start on the 1st SHOULD NOT turn into a month', () => {
  const rows = ['2026-07-10', '2026-08-10', '2026-09-28', '2026-10-01', '2026-10-07'].map((date) => fact(date, 5, { role: 'Бухгалтер' }));
  const tiles = (period) => buildRoles({ rows, period, reference: null, channel: 'НИБ' });
  const quarter = tiles({ preset: 'quarter', from: '2026-10-01', to: '2026-10-07', complete: false });
  assert.deepEqual([quarter.month, quarter.roles[2].count, quarter.roles[2].previousCount, quarter.period.preset], [null, 2, 3, 'quarter'], 'к III кварталу, а не к сентябрю');
  const week = tiles({ preset: 'days-7', from: '2026-10-01', to: '2026-10-07', complete: true });
  assert.deepEqual([week.month, week.comparedTo.from, week.comparedTo.to, week.roles[2].previousCount], [null, '2026-09-24', '2026-09-30', 1]);
});

test('roles SHOULD count only the chosen days of a short period; the weekly line ends with its last week', () => {
  const rows = ['2026-12-01', '2026-12-08', '2026-12-09', '2026-12-14'].map((date) => fact(date, 5, { role: 'Бухгалтер' }));
  const { roles, weeks, weekWindow, month, comparedTo } = buildRoles({ rows, period: customPeriod('2026-12-07', '2026-12-13'), reference: null, channel: 'НИБ' });
  assert.deepEqual([month, roles[2].count, roles[2].previousCount], [null, 2, 1]);
  assert.deepEqual([weeks, weekWindow], [{ from: '2026-11-09', to: '2026-12-13' }, { count: 5, shifted: true }]);
  assert.deepEqual([comparedTo.from, comparedTo.to], ['2026-12-01', '2026-12-06'], 'подпись базы — не раньше первых оценок');
});

test('the roles caption SHOULD name the chosen period and its base; the step switch is hidden when only months fit', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { createBlock } = await import('../site/js/shell/block.js');
  const { digestRole, renderRoles } = await import('../site/js/blocks/digest.js');
  const rows = ['2026-09-10', '2026-10-10', '2026-12-14'].map((date) => fact(date, 5, { role: 'Бухгалтер' }));
  const draw = (period, render = renderRoles) => {
    const block = createBlock({ title: 'Роли' });
    render(block, { channelRows: rows, state: { channel: 'НИБ', filters: {} }, period, reference: null, label: (_key, code) => code });
    return block.element;
  };
  const quarter = { preset: 'quarter', from: '2026-10-01', to: '2026-12-14', complete: false };
  const page = draw(quarter);
  assert.match(page.querySelector('.roles-caption').textContent.replaceAll('\u00a0', ' '), /^01\.10\.26–14\.12\.26 · дельты — к 10\.09\.26–30\.09\.26 · месяцы/);
  assert.equal(page.querySelectorAll('.segmented').length, 0);
  assert.equal(draw(monthPeriod('2026-12')).querySelectorAll('.segmented').length, 1, 'positive control: у месяца переключатель есть');
  assert.match(draw(quarter, digestRole(2)).textContent, /2\sоценки/);
  assert.match(draw(quarter, digestRole(0)).textContent, /Нет\sоценок\sза\sпериод/);
});

test('roles SHOULD count the month ratings of roles outside the four tiles, top-3 by count', () => {
  const at = (date, role) => fact(date, 5, { role });
  const rows = [
    at('2026-05-10', 'Бухгалтер'),
    ...['Сотрудник', 'Сотрудник', 'Руководитель', 'Руководитель', 'Руководитель', 'Кассир', 'Аудитор', 'Аудитор'].map((role) => at('2026-05-11', role)),
    at('2026-04-11', 'Курьер'),
    at('2026-05-12', null),
  ];
  const { others } = buildRoles({ rows, period: monthPeriod('2026-05'), reference: null, channel: 'АБМ' });
  assert.equal(others.total, 8, 'только месяц, только роли вне четырёх; оценки без роли не считаются');
  assert.equal(others.roles, 4);
  assert.deepEqual(others.top, [{ role: 'Руководитель', count: 3 }, { role: 'Аудитор', count: 2 }, { role: 'Сотрудник', count: 2 }], 'три первые по числу, при равенстве — по алфавиту');
  assert.deepEqual(buildRoles({ rows: [at('2026-05-10', 'Бухгалтер')], period: monthPeriod('2026-05'), reference: null, channel: 'АБМ' }).others, { total: 0, roles: 0, top: [] },
    'все оценки — у четырёх ролей: строки нет');
});

test('digest weeks SHOULD end at the week of the last data date in an unfinished month, with as many weeks as a full month', () => {
  const finished = [fact('2026-05-31', 5)];
  assert.deepEqual(digestWeeks('2026-05', finished), monthWeeks('2026-05'), 'месяц закончился — недели, покрывающие месяц');
  const running = [fact('2026-11-09', 5)];
  const full = monthWeeks('2026-11');
  const weeks = digestWeeks('2026-11', running);
  const count = (range) => (Date.parse(range.to) - Date.parse(range.from)) / 86400000 + 1;
  assert.equal(weeks.to, '2026-11-15', 'последняя неделя — неделя 09.11, пустого хвоста нет');
  assert.equal(count(weeks), count(full), 'столько же недель, сколько у полного месяца');
  assert.ok(weeks.from < '2026-11-01', 'окно забирает последние недели октября');
});

test('digest trend SHOULD carry each month its own plan; an unfinished month gives a forecast period', () => {
  const rows = [fact('2026-10-10', 5), fact('2026-11-05', 4)];
  const reference = { plan: [
    { channel: 'АБМ', segment: null, period_from: '2026-10-01', period_to: '2026-10-31', min: 4.7, max: 4.8 },
    { channel: 'АБМ', segment: null, period_from: '2026-11-01', period_to: '2026-11-30', min: 4.75, max: 4.85 },
  ] };
  const digest = buildDigest({ rows, month: '2026-11', reference, channel: 'АБМ' });
  const plans = Object.fromEntries(digest.trend.map(({ month, plan }) => [month, plan && [plan.min, plan.max]]));
  assert.deepEqual(plans['2026-10'], [4.7, 4.8]);
  assert.deepEqual(plans['2026-11'], [4.75, 4.85]);
  assert.deepEqual(digest.period, { preset: 'month', from: '2026-11-01', to: '2026-11-05', complete: false });
});

test('roles SHOULD narrow tiles and the title to the header segment and OS filters', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { createBlock } = await import('../site/js/shell/block.js');
  const { digestRole, renderRoles } = await import('../site/js/blocks/digest.js');
  const { DIMENSIONS } = await import('../site/js/core/dimensions.js');
  const rows = [
    fact('2026-05-12', 5, { role: 'Бухгалтер', segment: 'КИБ' }),
    fact('2026-05-13', 1, { role: 'Бухгалтер', segment: 'КИБ' }),
    fact('2026-05-14', 5, { role: 'Бухгалтер', segment: 'ММБ' }),
    fact('2026-06-02', 5, { role: 'Бухгалтер', segment: 'ММБ' }),
  ];
  const context = { channelRows: rows, dimensions: DIMENSIONS, state: { channel: 'НИБ', filters: { segment: ['КИБ'] } }, period: monthPeriod('2026-05'),
    reference: null, label: (key, code) => code };
  const page = createBlock({ title: 'Роли', modifier: 'card--roles card--page-head' });
  renderRoles(page, context);
  const title = page.element.querySelector('.card__title');
  assert.match(title.textContent, /^VOC ролей · НИБ · КИБ · Май 2026/, 'канал · сегмент · месяц');
  assert.ok(title.classList.contains('visually-hidden'), 'видимый заголовок страницы — «Главная» шапки, второго нет');
  assert.match(page.element.querySelector('.roles-caption').textContent, /^Май\s2026\s·\sдельты\s—\sк\sпрошлому\sмесяцу/, 'месяц ролей виден в подписи');
  assert.match(page.element.querySelector('.roles-caption').textContent, /· недели 11\.05 — 31\.05/,
    'КИБ кончается 13.05, но выгрузка канала идёт в июнь: май законченный, окно не сдвигается');
  const accountant = createBlock({ title: 'Роль' });
  digestRole(2)(accountant, context);
  assert.match(accountant.element.querySelector('.metric__value').textContent, /^3\.00/, 'VOC только по КИБ: (5 + 1) / 2');
  assert.ok(accountant.element.querySelector('.metric__warning'), '2 оценки — общая пометка «Мало оценок»');
});


test('roles SHOULD count 1–3 ratings with feedback and their share of 1–3 per role', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { createBlock } = await import('../site/js/shell/block.js');
  const { digestRole } = await import('../site/js/blocks/digest.js');
  /* has_feedback — как его ставит импорт (tools/test_import.py): недозвон и отказ без комментария — false (J-134) */
  const accountant = (date, mark, has_feedback) => fact(date, mark, { role: 'Бухгалтер', has_feedback });
  const rows = [
    accountant('2026-05-04', 1, true), // экспертиза с установленной причиной
    accountant('2026-05-05', 2, false), // «Выяснить причину снижения не удалось, клиент не отвечает» без комментария
    accountant('2026-05-06', 3, false), // отказ от ОС без комментария
    accountant('2026-05-07', 3, true), // комментарий клиента
    accountant('2026-05-08', 5, true), // 4–5 в счёт не входят, даже с комментарием
    accountant('2026-06-01', 5, false),
  ];
  const role = buildRoles({ rows, period: monthPeriod('2026-05'), reference: null, channel: 'АБМ' }).roles[2];
  assert.deepEqual(role.feedback, { count: 2, negative: 4, share: 50 });
  assert.deepEqual(buildRoles({ rows: [accountant('2026-05-04', 2, undefined), accountant('2026-06-01', 5, true)], period: monthPeriod('2026-05'), reference: null, channel: 'АБМ' })
    .roles[2].feedback, { count: null, negative: 1, share: null }, 'признак не вычислен — нет числа, а не 0');
  assert.deepEqual(buildRoles({ rows: [accountant('2026-05-04', 5, true), accountant('2026-06-01', 5, true)], period: monthPeriod('2026-05'), reference: null, channel: 'АБМ' })
    .roles[2].feedback, { count: 0, negative: 0, share: null }, 'без оценок 1–3 доли нет');

  const context = { channelRows: rows, dimensions: [], state: { channel: 'АБМ', filters: {} }, period: monthPeriod('2026-05'), reference: null, label: (key, code) => code };
  const block = createBlock({ title: 'Роль' });
  digestRole(2)(block, context);
  const captions = block.element.querySelectorAll('.metric__caption');
  assert.equal(captions.length, 1, 'одна строка под числом: оценки и «с ОС» вместе');
  const row = block.element.querySelector('.role-card__feedback');
  assert.equal(row.parentElement, captions[0]);
  assert.match(row.textContent, /^2 с\u00a0ОС$/, 'на экране — только число с ОС, доли и значка нет; «с» не висит в конце строки');
  /* Значки — как у карточек сегментов: «!» сразу после «N оценок», «?» у дельты VOC */
  const warning = captions[0].querySelector('.metric__warning');
  assert.ok(warning, '5 оценок — малая выборка: пометка в строке оценок');
  const siblings = [...warning.parentElement.children];
  assert.match(siblings[siblings.indexOf(warning) - 1].textContent, /^5 оценок$/, '«!» сразу после «N оценок», до дельты');
  assert.match(warning.getAttribute('aria-label'), /^Мало оценок$/);
  const group = block.element.querySelector('.metric__lead-row');
  const hint = group.querySelector('.metric__forecast');
  assert.ok(hint, '«?» рядом с дельтой VOC');
  const label = hint.getAttribute('aria-label');
  assert.match(label, /^2 с ОС — 50,0\s%\sот оценок 1–3\. /);
  assert.match(label, /Входят: комментарий клиента или обзвон с установленной причиной снижения\. /);
  assert.match(label, /Не входят: недозвон и отказ от ОС без комментария$/);
  assert.equal(block.element.querySelectorAll('.metric__warning').length + block.element.querySelectorAll('.metric__forecast').length, 2, 'по одному «!» и «?»');

  const many = [...Array.from({ length: 420 }, () => accountant('2026-05-11', 5, false)), accountant('2026-05-04', 1, true), accountant('2026-06-01', 5, false)];
  digestRole(2)(block, { ...context, channelRows: many });
  assert.equal(block.element.querySelectorAll('.metric__warning').length, 0, 'выборка достаточна — без «!»');
  assert.match(block.element.querySelector('.metric__lead-row').querySelector('.metric__forecast').getAttribute('aria-label'), /^1 с ОС — 100,0\s%\sот оценок 1–3/);
  const april = [...many, ...Array.from({ length: 3 }, () => accountant('2026-04-20', 4, false))];
  digestRole(2)(block, { ...context, channelRows: april.slice(0, 3).concat(april.slice(-3)) });
  const counted = block.element.querySelector('.metric__count');
  assert.equal(counted.children[1].classList.contains('metric__warning'), true, 'с прошлым месяцем «!» — между «N оценок» и дельтой');
  assert.ok(block.element.querySelector('.metric__lead-row').querySelector('.delta--strong'), 'дельта VOC — общая крупная дельта карточек');

  digestRole(2)(block, { ...context, channelRows: [accountant('2026-05-04', 2, undefined), accountant('2026-06-01', 5, true)] });
  assert.match(block.element.querySelector('.role-card__feedback').textContent, /^— с\u00a0ОС/, 'признак не вычислен — тире');
});

test('ЛПР SHOULD be hidden on the roles page and SHOULD NOT merge into Альфа-Босс', () => {
  const at = (date, role, mark = 5) => fact(date, mark, { role });
  const rows = [at('2026-05-10', 'Альфа-Босс', 4), at('2026-05-10', 'ЛПР', 1), at('2026-05-11', 'ЛПР', 1), at('2026-05-11', 'Сотрудник')];
  /* НИБ: Альфа-Босс АБМ с 19.11 считается в Кубе, а в НИБ — по своей роли выгрузки */
  const { roles, others } = buildRoles({ rows, period: monthPeriod('2026-05'), reference: null, channel: 'НИБ' });
  assert.ok(!roles.some(({ role }) => role === 'ЛПР'), 'плитки ЛПР нет');
  assert.equal(roles.find(({ role }) => role === 'Альфа-Босс').count, 1, 'оценки ЛПР не входят в Альфа-Босс');
  assert.deepEqual(others, { total: 1, roles: 1, top: [{ role: 'Сотрудник', count: 1 }] }, 'ЛПР нет и в строке других ролей');
  const onlyLpr = buildRoles({ rows: [at('2026-05-10', 'ЛПР')], period: monthPeriod('2026-05'), reference: null, channel: 'НИБ' });
  assert.deepEqual(onlyLpr.roles, [], 'только ЛПР в канале — страница пустая, как без четырёх ролей');
  assert.equal(onlyLpr.others.total, 0);
});

test('договорённость 19.11: Фин.эксперт — СБ и КИБ, в НИБ роль и без роли, в АБМ только без роли; Альфа-Босс АБМ — в Кубе', () => {
  const at = (segment, role, mark = 5) => fact('2026-05-10', mark, { segment, role });
  const rows = [at('СБ', 'Фин.эксперт'), at('КИБ', null), at('ММБ', null), at('ММБ', 'Фин.эксперт'), at('СБ', 'Альфа-Босс', 4), at('КИБ', 'Бухгалтер')];
  const tile = (channel, name) => buildRoles({ rows, period: monthPeriod('2026-05'), reference: null, channel }).roles.find(({ role }) => role === name);
  assert.equal(tile('НИБ', 'Фин.эксперт').count, 2, 'НИБ: роль Фин.эксперт и без роли, только СБ и КИБ');
  assert.equal(tile('АБМ', 'Фин.эксперт').count, 1, 'АБМ: только без роли в СБ и КИБ');
  assert.ok(tile('НИБ', 'Фин.эксперт').rule && tile('АБМ', 'Фин.эксперт').rule, 'правило — в подсказке плитки');
  assert.equal(tile('НИБ', 'Альфа-Босс').count, 1, 'НИБ: Альфа-Босс по своей роли');
  assert.deepEqual(tile('НИБ', 'Альфа-Босс').rule, [['Оценки с ролью ALFA_BOSS', 'во всех сегментах']], 'обычная роль — тоже с правилом');
  assert.equal(roleRule('НИБ', 'Альфа-Босс').special, false, 'обычная роль — не особая: у чипа фильтра подсказки нет');
  assert.equal(roleRule('НИБ', 'Фин.эксперт').special, true);
  const boss = tile('АБМ', 'Альфа-Босс');
  assert.equal(boss.count, 0, 'АБМ: Альфа-Босс считается в Кубе — чисел из выгрузки нет');
  assert.ok(boss.external);
  assert.equal(tile('АБМ', 'Бухгалтер').count, 1, 'остальные роли — по своей роли');
  assert.equal(roleRule('ЮЛ', 'Фин.эксперт').special, false, 'канал без договорённости — роль выгрузки');
});

test('договорённость 19.11: оценка с ролью, которую не считает ни одна плитка, — в «Другие роли»; Альфа-Босс АБМ — нет', () => {
  const at = (segment, role) => fact('2026-05-10', 5, { segment, role });
  const rows = [at('СБ', 'Фин.эксперт'), at('СБ', 'Фин.эксперт'), at('КИБ', null), at('ММБ', 'Фин.эксперт'), at('СБ', 'Альфа-Босс'), at('СБ', 'Сотрудник'), at('СБ', 'Бухгалтер')];
  const others = (channel) => buildRoles({ rows, period: monthPeriod('2026-05'), reference: null, channel }).others;
  assert.deepEqual(others('АБМ'), { total: 4, roles: 2, top: [{ role: 'Фин.эксперт', count: 3 }, { role: 'Сотрудник', count: 1 }] },
    'АБМ: ALFA_STANDARD не входит в плитку Фин.эксперта — видна в других ролях; Альфа-Босс считается в Кубе — не здесь');
  assert.deepEqual(others('НИБ'), { total: 2, roles: 2, top: [{ role: 'Сотрудник', count: 1 }, { role: 'Фин.эксперт', count: 1 }] },
    'НИБ: Фин.эксперт вне СБ и КИБ — в других ролях, в СБ и КИБ — в плитке');
});

test('АБМ Alfa-Boss tile SHOULD mention the Cube once; other tiles keep their rule caption', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { createBlock } = await import('../site/js/shell/block.js');
  const { digestRole } = await import('../site/js/blocks/digest.js');
  const context = { channelRows: [fact('2026-05-10', 5, { role: 'Бухгалтер' })], state: { channel: 'АБМ', filters: {} }, period: monthPeriod('2026-05'), reference: null, label: (key, code) => code };
  const tile = (name) => {
    const block = createBlock({ title: 'Роль' });
    digestRole(ROLE_ORDER.indexOf(name))(block, context);
    return block.element;
  };
  const boss = tile('Альфа-Босс');
  assert.equal(boss.textContent.match(/Куб/g).length, 1);
  assert.equal(boss.querySelectorAll('.role-card__rule').length, 0);
  assert.equal(tile('Бухгалтер').querySelectorAll('.role-card__rule').length, 1);
});

test('дата договорённости видна строкой на плитках с особым правилом — Фин.эксперт и Альфа-Босс АБМ, у обычной роли — в подсказке', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { createBlock } = await import('../site/js/shell/block.js');
  const { digestRole } = await import('../site/js/blocks/digest.js');
  const context = { channelRows: [fact('2026-05-10', 5, { role: 'Бухгалтер' })], state: { channel: 'АБМ', filters: {} }, period: monthPeriod('2026-05'), reference: null, label: (key, code) => code };
  const agreement = (name) => {
    const block = createBlock({ title: 'Роль' });
    digestRole(ROLE_ORDER.indexOf(name))(block, context);
    return block.element.querySelectorAll('.role-card__agreement').map((node) => node.textContent);
  };
  assert.deepEqual(agreement('Фин.эксперт'), ['Договорённость от 19.11']);
  assert.deepEqual(agreement('Альфа-Босс'), ['Договорённость от 19.11'], 'у плитки «Данные — в Кубе» правила нет, дата — есть');
  assert.deepEqual(agreement('Бухгалтер'), [], 'positive control: обычная роль без строки');
});

test('плитка роли: свечение по плану как у сегментов, без него при малой выборке, пустой роли и Кубе; VOC с точкой', async () => {
  const { installFakeDocument } = await import('./fake-dom.js');
  installFakeDocument();
  const { createBlock } = await import('../site/js/shell/block.js');
  const { digestRole } = await import('../site/js/blocks/digest.js');
  const plan = [{ channel: 'АБМ', segment: null, period_from: '2026-05-01', period_to: '2026-05-31', min: 4, max: 4.5 }];
  const ratings = (count, mark) => Array.from({ length: count }, () => fact('2026-05-12', mark, { role: 'Бухгалтер' }));
  const render = (rows, index = 2) => {
    const block = createBlock({ title: 'Роль' });
    digestRole(index)(block, { channelRows: rows, dimensions: [], state: { channel: 'АБМ', filters: {} }, period: monthPeriod('2026-05'), reference: { plan }, label: (key, code) => code });
    return block.element;
  };
  assert.equal(render(ratings(420, 3)).dataset.planGlow, 'below-strong', 'VOC 3,00 при коридоре 4,00–4,50');
  assert.equal(render(ratings(420, 5)).dataset.planGlow, 'above');
  assert.equal(render(ratings(5, 3)).dataset.planGlow, undefined, 'мало оценок — без свечения (D-25)');
  assert.equal(render(ratings(420, 3), 0).dataset.planGlow, undefined, 'у роли без оценок свечения нет');
  assert.equal(render(ratings(420, 3), 1).dataset.planGlow, undefined, 'Альфа-Босс АБМ — в Кубе, без свечения');
  const value = render(ratings(420, 3)).querySelector('.metric__value');
  assert.equal(value.textContent, '3.00 — ниже плана', 'крупный VOC плитки — с точкой (исключение из D-20), слово плана на месте');
});

test('digest groups SHOULD be ordered by complaints, while damage keeps the weight of low marks', () => {
  const dko = (mark, group) => fact('2026-05-05', mark, { dko_category: 'Категория', category_group: group, has_feedback: true });
  const rows = [dko(4, 'Частая'), dko(4, 'Частая'), dko(4, 'Частая'), dko(1, 'Тяжёлая'), dko(1, 'Тяжёлая'), dko(5, 'Тяжёлая'), dko(5, 'Тяжёлая')];
  const { groups } = buildDigest({ rows, month: '2026-05', reference: null, channel: 'АБМ' });
  assert.deepEqual(groups.map(({ name, share }) => [name, share]), [['Частая', 0.6], ['Тяжёлая', 0.4]], 'оценка 5 — не жалоба');
  assert.ok(groups[1].damage < groups[0].damage, 'урон тяжёлых жалоб сильнее');
});

test('digest categories SHOULD be ordered by complaints: a 5 with a category does not lift it', () => {
  const dko = (mark, name) => fact('2026-05-05', mark, { dko_category: name, category_group: 'Группа', has_feedback: true });
  const rows = [...Array.from({ length: 5 }, () => dko(5, 'С пятёрками')), dko(4, 'С пятёрками'), dko(1, 'Жалобы'), dko(1, 'Жалобы'), dko(1, 'Жалобы')];
  const [{ categories }] = buildDigest({ rows, month: '2026-05', reference: null, channel: 'АБМ' }).groups;
  assert.deepEqual(categories.map(({ name }) => name), ['Жалобы', 'С пятёрками']);
});
