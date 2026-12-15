/**
 * Коды в тесных местах (D-53): видимым остаётся код, полная подпись — в подсказке
 * на коде, скрытом от screen reader, и скрытым текстом «код — подпись» в имени.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDocument, readableText } from './fake-dom.js';

installFakeDocument();
const { element, withFullLabel } = await import('../site/js/ui/dom.js');
const { createBlock } = await import('../site/js/shell/block.js');
const { filterCaption, renderChannels } = await import('../site/js/shell/header.js');
const { titleOf } = await import('../site/js/blocks/voc-channel.js');
const { vocSegment } = await import('../site/js/blocks/voc-segment.js');
const { tableRow } = await import('../site/js/blocks/verbatim-table.js');

const LABELS = { channel: { АБМ: 'Мобильный банк для бизнеса' }, segment: { ММБ: 'Малый и микробизнес' } };
const label = (key, code) => LABELS[key]?.[code] ?? code;
const SEGMENTS = { key: 'segment', title: 'Сегменты', allCaption: 'Все сегменты' };
const TRIGGERS = { key: 'trigger', title: 'Триггеры', allCaption: 'Все триггеры' };

/* Что видно глазами: всё, кроме скрытого для screen reader текста */
const visibleText = (node) => {
  if (!node.tag) return node.textContent;
  return node.attributes.class === 'visually-hidden' ? '' : node.childNodes.map(visibleText).join('');
};
const titled = (node) => [...(node.title ? [node.title] : []), ...(node.childNodes ?? []).flatMap(titled)];
const titledNodes = (node) => [...(node.title ? [node] : []), ...(node.childNodes ?? []).flatMap(titledNodes)];

function assertCoded(node, code, full) {
  assert.equal(visibleText(node), code);
  assert.equal(readableText(node), `${code} — ${full}`);
  assert.equal(node.title, undefined, 'подсказка на самом узле читается ещё раз описанием');
  assert.deepEqual(titled(node), [full]);
  assert.ok(titledNodes(node).every((shown) => shown.attributes['aria-hidden'] === 'true'), 'описание подсказки повторяет подпись из имени');
}

test('withFullLabel: код остаётся видимым, подпись — в подсказке кода и в имени', () => {
  assertCoded(withFullLabel(element('button', null, 'АБМ'), 'Мобильный банк для бизнеса'), 'АБМ', 'Мобильный банк для бизнеса');
});

test('withFullLabel ничего не добавляет, когда подписи нет или она уже видна', () => {
  for (const [text, full] of [['АБМ', undefined], ['АБМ', ''], ['СБ', 'СБ'], ['VOC СБ', 'СБ']]) {
    const node = withFullLabel(element('span', null, text), full);
    assert.deepEqual([readableText(node), titled(node)], [text, []], `${text} / ${full}`);
  }
});

test('withFullLabel повторно не дублирует подпись', () => {
  const node = element('td', null, 'ММБ');
  withFullLabel(withFullLabel(node, 'Малый и микробизнес'), 'Малый и микробизнес');
  assertCoded(node, 'ММБ', 'Малый и микробизнес');
});

test('подпись фильтра: значение без кода — полный текст в подсказке, имя без повтора', () => {
  const caption = filterCaption(TRIGGERS, { filters: { trigger: ['Экспорт выписки из раздела'] } }, label);
  assert.equal(visibleText(caption), 'Экспорт выписки из раздела');
  assert.equal(readableText(caption), 'Экспорт выписки из раздела');
  assert.deepEqual(titled(caption), ['Экспорт выписки из раздела']);
  assert.ok(titledNodes(caption).every((shown) => shown.attributes['aria-hidden'] === 'true'));
});

test('табы каналов: код на табе, полная подпись канала', () => {
  const wrap = renderChannels(['АБМ', 'НИБ'], { channel: 'АБМ' }, label, () => {});
  /* J-45: видимая подпись «Канал» скрыта от screen reader — имя группе даёт aria-label */
  assert.equal(readableText(wrap.children[0]), '');
  const [coded, plain] = wrap.querySelector('.segmented').children;
  assertCoded(coded, 'АБМ', 'Мобильный банк для бизнеса');
  assert.deepEqual([readableText(plain), titled(plain)], ['НИБ', []]);
});

test('табы каналов на странице одного канала: остальные недоступны, причина — в подсказке', () => {
  const wrap = renderChannels(['АБМ', 'НИБ'], { channel: 'АБМ' }, label, () => {}, 'АБМ');
  const [own, other] = wrap.querySelector('.segmented').children;
  assert.deepEqual([own.getAttribute('aria-disabled'), other.getAttribute('aria-disabled')], [null, 'true']);
  assert.deepEqual(titled(other), ['НИБ. На этой странице только АБМ'], 'у НИБ нет полной подписи в LABELS — код');
  const free = renderChannels(['АБМ', 'НИБ'], { channel: 'АБМ' }, label, () => {});
  assert.equal(free.querySelector('.segmented').children[1].getAttribute('aria-disabled'), null, 'positive control: без страницы одного канала');
});

test('подпись фильтра: «все», код одного значения, счётчик нескольких', () => {
  assert.equal(readableText(filterCaption(SEGMENTS, { filters: {} }, label)), 'Все сегменты');
  assertCoded(filterCaption(SEGMENTS, { filters: { segment: ['ММБ'] } }, label), 'ММБ', 'Малый и микробизнес');
  const many = filterCaption(SEGMENTS, { filters: { segment: ['ММБ', 'СБ'] } }, label);
  assert.deepEqual([readableText(many), titled(many)], ['Сегменты: 2', []]);
});

test('заголовок VOC канала: коды среза, подписи только названных кодов', () => {
  const cases = [
    [{ channel: 'АБМ', filters: {} }, { text: 'VOC АБМ', full: 'Мобильный банк для бизнеса' }],
    [{ channel: 'АБМ', filters: { segment: ['ММБ'] } }, { text: 'VOC АБМ, ММБ', full: 'Мобильный банк для бизнеса, Малый и микробизнес' }],
    [{ channel: 'АБМ', filters: { segment: ['ММБ'], trigger: ['Вход'] } }, { text: 'VOC АБМ, срез по фильтрам', full: 'Мобильный банк для бизнеса' }],
    [{ channel: 'АБМ', filters: { segment: ['ММБ', 'СБ'] } }, { text: 'VOC АБМ, срез по фильтрам', full: 'Мобильный банк для бизнеса' }],
    [{ filters: { trigger: ['Вход'] } }, { text: 'VOC канала, срез по фильтрам', full: '' }],
    [{ channel: 'НИБ', filters: { segment: ['ММБ'] } }, { text: 'VOC НИБ, ММБ', full: 'Малый и микробизнес' }],
  ];
  for (const [state, expected] of cases) assert.deepEqual(titleOf(state, [SEGMENTS, TRIGGERS], label), expected, JSON.stringify(state));
});

test('заголовок карточки: setTitle с подписью и без, перерисовка не копит подписи', () => {
  const block = createBlock({ title: 'VOC канала' });
  const heading = block.element.querySelector('.card__title');
  block.setTitle('VOC АБМ, ММБ', 'Мобильный банк для бизнеса, Малый и микробизнес');
  block.setTitle('VOC АБМ, ММБ', 'Мобильный банк для бизнеса, Малый и микробизнес');
  assertCoded(heading, 'VOC АБМ, ММБ', 'Мобильный банк для бизнеса, Малый и микробизнес');
  block.setTitle('Динамика VOC');
  assert.deepEqual([readableText(heading), titled(heading)], ['Динамика VOC', []]);
});

test('карточка сегмента: в подписи только название сегмента, без повтора «VOC»', () => {
  const titles = [];
  const block = { setHead() {}, setState() {}, setTitle: (...args) => titles.push(args) };
  const context = { segments: ['ММБ'], state: { filters: {} }, label, select: () => ({ rows: [], previous: [] }), setState() {} };
  vocSegment(0)(block, context);
  assert.deepEqual(titles, [['VOC ММБ', 'Малый и микробизнес']]);
});

test('таблица детализации: сегмент кодом, остальные короткие ячейки без подсказок', () => {
  const item = {
    date: '2026-05-31', segment: 'ММБ', triggers: ['Вход'], cps: ['КП Доступ'], domain: 'Доступ', role: 'Бухгалтер', categoryGroup: 'Сервис',
    category: 'Долго', os: 'iOS', appVersion: '5.12.0', rating: 5, comment: 'Удобно.', expertise: null,
  };
  const cells = [...tableRow(item, label).children];
  /* Порядок: дата, оценка, комментарий, сегмент, роль … версия — короткие ячейки после сегмента без подсказок */
  assertCoded(cells[4], 'ММБ', 'Малый и микробизнес');
  assert.deepEqual(cells.slice(5, 13).flatMap(titled), []);
  const [role] = [...tableRow({ ...item, role: 'Предприниматель' }, label).children].slice(5);
  assert.equal(role.title, 'Предприниматель', 'в колонке роли обрезается — нужен полный текст');
});

test('E-01 иконка периода в шапке — общая из icons.js', async () => {
  const { readFileSync } = await import('node:fs');
  const header = readFileSync(new URL('../site/js/shell/header.js', import.meta.url), 'utf8');
  const picker = readFileSync(new URL('../site/js/components/period-picker.js', import.meta.url), 'utf8');
  assert.match(header, /iconClass: 'filters__calendar-icon'/);
  assert.match(picker, /icon\('calendar', iconClass\)/);
});

test('D-26 свой период блока подчёркнут на самой подписи: кнопке-flex оформление текста не передаётся', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../site/css/shell.css', import.meta.url), 'utf8');
  const underlineFits = (styles) => assert.match(styles, /\.card__period--local \.filters__control-label\s*\{[^}]*text-decoration:\s*underline[^}]*text-underline-offset:\s*var\(--hairline\)/);
  underlineFits(css);
  /* Подпись режет выступ ради многоточия: отступ шире волоски уводит линию за край, и её не видно */
  assert.throws(() => underlineFits(css.replace('text-underline-offset: var(--hairline);', 'text-underline-offset: var(--space-1);')));
  assert.throws(() => underlineFits(css.replace('.card__period--local .filters__control-label', '.card__period--local')));
});

test('R-34 выбранный фильтр шапки — чип со значением и крестиком, крестик снимает только свой фильтр', async () => {
  const { renderHeader } = await import('../site/js/shell/header.js');
  const changes = [];
  const host = new (await import('./fake-dom.js')).FakeElement('div');
  host.replaceChildren = function (...nodes) { this.nodes = nodes; };
  renderHeader(host, {
    channels: ['АБМ'], state: { channel: 'АБМ', filters: { segment: ['ММБ'] } },
    dimensions: [
      { key: 'segment', title: 'Сегменты', allCaption: 'Все сегменты', options: ['ММБ', 'СБ'] },
      { key: 'trigger', title: 'Триггеры', allCaption: 'Все триггеры', options: ['Вход'] },
    ],
    period: { from: '2026-05-01', to: '2026-05-31' }, label, manifest: { period: { from: '2026-04-01', to: '2026-05-31' }, generated_at: '2026-06-01T00:00:00Z' },
    source: 'data', rowsInSlice: 10, onChannelChange() {}, onPeriodChange() {}, onFilterChange: (key, values) => changes.push([key, values]),
  });
  const items = host.querySelectorAll('.filters__item').filter((item) => [...item.children].some((child) => child.dataset?.dimension));
  const [segment, trigger] = items;
  assert.ok(segment.classList.contains('filters__item--chip'));
  assert.equal(trigger.classList.contains('filters__item--chip'), false, 'positive control: невыбранный фильтр без чипа');
  assert.equal(trigger.querySelector('.filters__clear'), null);
  const clear = segment.querySelector('.filters__clear');
  assert.equal(clear.getAttribute('aria-label'), 'Снять фильтр «Сегменты»');
  clear.dispatch('click');
  assert.deepEqual(changes, [['segment', []]]);
  const tail = [...segment.children].slice(-1)[0];
  assert.equal(tail, clear, 'крестик после панели: Tab от открытого триггера идёт в его dialog');
});

test('R-34 перерисовка шапки после крестика возвращает фокус на триггер того же фильтра', async () => {
  const { renderHeader } = await import('../site/js/shell/header.js');
  const { FakeElement } = await import('./fake-dom.js');
  const host = new FakeElement('div');
  const context = (filters) => ({
    channels: ['АБМ'], state: { channel: 'АБМ', filters },
    dimensions: [
      { key: 'segment', title: 'Сегменты', allCaption: 'Все сегменты', options: ['ММБ', 'СБ'] },
      { key: 'trigger', title: 'Триггеры', allCaption: 'Все триггеры', options: ['Вход'] },
    ],
    period: { from: '2026-05-01', to: '2026-05-31' }, label, manifest: { period: { from: '2026-04-01', to: '2026-05-31' }, generated_at: '2026-06-01T00:00:00Z' },
    source: 'data', rowsInSlice: 10, onChannelChange() {}, onPeriodChange() {}, onFilterChange() {},
  });
  renderHeader(host, context({ segment: ['ММБ'], trigger: ['Вход'] }));
  host.querySelector('.filters__clear').focus();
  renderHeader(host, context({ trigger: ['Вход'] }));
  const focused = document.activeElement;
  assert.ok(host.contains(focused), 'фокус остался в шапке');
  assert.equal(focused.dataset.dimension, 'segment');
  document.activeElement = null;
  renderHeader(host, context({ trigger: ['Вход'] }));
  assert.equal(document.activeElement, null, 'positive control: без фокуса в шапке перерисовка его не ставит');
});

test('договорённость 19.11: у чипа «Роли» с Фин.экспертом и с Альфа-Боссом АБМ — «i» с правилом, у обычной роли нет', async () => {
  const { renderHeader } = await import('../site/js/shell/header.js');
  const { FakeElement } = await import('./fake-dom.js');
  const roleDimension = { key: 'role', title: 'Роли', allCaption: 'Все роли', options: ['Альфа-Босс', 'Бухгалтер', 'Фин.эксперт'] };
  const { withRoleRules } = await import('../site/js/core/role-focus.js');
  const hintOf = (channel, role, byRule = false) => {
    const host = new FakeElement('div');
    host.replaceChildren = function (...nodes) { this.nodes = nodes; };
    renderHeader(host, {
      channels: [channel], state: { channel, filters: { role: [role] } },
      dimensions: byRule ? withRoleRules([roleDimension], channel) : [roleDimension],
      period: { from: '2026-05-01', to: '2026-05-31' }, label, manifest: { period: { from: '2026-04-01', to: '2026-05-31' }, generated_at: '2026-06-01T00:00:00Z' },
      source: 'data', rowsInSlice: 10, onChannelChange() {}, onPeriodChange() {}, onFilterChange() {},
    });
    return host.querySelector('.rule-hint')?.getAttribute('aria-label') ?? null;
  };
  assert.match(hintOf('НИБ', 'Фин.эксперт'), /^Договорённость от 19\.11\. На странице ролей Фин\.эксперт: Сегменты СБ и КИБ: роль Фин\.эксперт \(Альфа-Стандарт, ALFA_STANDARD\) и оценки без роли\. Фильтр — оценки с ролью Фин\.эксперт в выгрузке$/);
  assert.match(hintOf('АБМ', 'Альфа-Босс'), /Считается в Кубе: МП Альфа-Босс/);
  assert.equal(hintOf('НИБ', 'Альфа-Босс'), null, 'Альфа-Босс НИБ — по своей роли, без подсказки');
  assert.equal(hintOf('НИБ', 'Бухгалтер'), null, 'positive control: обычная роль без подсказки');
  const ruled = hintOf('НИБ', 'Фин.эксперт', true);
  assert.match(ruled, /Фин\.эксперт: Сегменты СБ и КИБ/);
  assert.doesNotMatch(ruled, /в выгрузке/, '«Сравнение выборок»: фильтр сам считает по правилу');
  assert.match(hintOf('НИБ', 'Без роли', true), /есть и у Фин\.эксперта/);
  assert.equal(hintOf('НИБ', 'Бухгалтер', true), null);
});
