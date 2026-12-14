/** J-182: один popover фильтра на шапку и колонки таблицы детализации (components/filter-popover.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeElement, installFakeDocument } from './fake-dom.js';
import { filterPopover } from '../site/js/components/filter-popover.js';

installFakeDocument();

function setup(overrides = {}) {
  const item = new FakeElement('div');
  const trigger = new FakeElement('button');
  item.append(trigger);
  const calls = [];
  const { panel, close } = filterPopover({
    item, trigger, id: 'filter-segment-popover', title: 'Сегменты', options: ['ММБ', 'СБ', 'КИБ'], selected: ['СБ'],
    optionLabel: (value) => `полн. ${value}`,
    onApply: (values) => calls.push(['apply', values]),
    onReset: () => calls.push(['reset']),
    ...overrides,
  });
  const checkbox = (value) => panel.querySelectorAll('.control-popover__checkbox').find((input) => input.value === value);
  return { item, trigger, panel, close, calls, checkbox };
}

test('FP-1 dialog с именем, заголовком и legend; список — полными подписями, выбранное отмечено', () => {
  const { item, trigger, panel, checkbox } = setup();
  assert.equal(panel.parentElement, item, 'inline: panel внутри item');
  assert.equal(panel.getAttribute('role'), 'dialog');
  assert.equal(panel.getAttribute('aria-label'), 'Фильтр: Сегменты');
  assert.equal(panel.attributes.id, 'filter-segment-popover');
  assert.equal(trigger.getAttribute('aria-haspopup'), 'dialog');
  assert.equal(panel.querySelector('.control-popover__title').textContent, 'Сегменты');
  assert.equal(panel.querySelector('legend').textContent, 'Сегменты');
  assert.deepEqual(panel.querySelectorAll('.control-popover__option').map((option) => option.textContent), ['полн. ММБ', 'полн. СБ', 'полн. КИБ']);
  assert.equal(checkbox('СБ').checked, true);
  assert.equal(checkbox('ММБ').checked, false);
  assert.equal(checkbox('ММБ').attributes.id, 'filter-segment-popover-0', 'без optionId — от id окна');
  assert.ok(panel.classList.contains('glass'));
});

test('FP-2 выбор меняет только draft; «Применить» отдаёт draft, «Сбросить» — пустой выбор', () => {
  const { panel, calls, checkbox } = setup();
  checkbox('ММБ').dispatch('change');
  checkbox('СБ').dispatch('change');
  assert.deepEqual(calls, [], 'до «Применить» срез не меняется');
  panel.querySelector('.control-popover__apply').dispatch('click');
  assert.deepEqual(calls, [['apply', ['ММБ']]]);
  panel.querySelector('.control-popover__reset').dispatch('click');
  assert.deepEqual(calls.at(-1), ['reset']);
});

test('FP-3 returnFocus возвращает фокус на триггер, без него — нет', () => {
  const kept = setup({ returnFocus: true });
  kept.trigger.dispatch('click');
  assert.equal(kept.panel.hidden, false);
  kept.panel.querySelector('.control-popover__apply').dispatch('click');
  assert.equal(kept.panel.hidden, true);
  assert.equal(document.activeElement, kept.trigger);
  document.activeElement = null;
  const plain = setup();
  plain.trigger.dispatch('click');
  plain.panel.querySelector('.control-popover__apply').dispatch('click');
  assert.equal(plain.panel.hidden, true);
  assert.equal(document.activeElement, null, 'фокус ставит вызывающий после перерисовки');
});

test('FP-4 свой список выбора заменяет чекбоксы и пишет draft; panel вне item — для таблицы', () => {
  let push;
  const custom = new FakeElement('div');
  const { item, panel, calls } = setup({ inline: false, className: 'verbatim-popover', choices: (onDraft) => { push = onDraft; return custom; } });
  assert.equal(panel.parentElement, null, 'panel вставляет вызывающий');
  assert.ok(!item.contains(panel));
  assert.ok(panel.classList.contains('verbatim-popover') && panel.classList.contains('glass'));
  assert.equal(panel.querySelector('.control-popover__choices'), null);
  push(['A', 'B']);
  panel.querySelector('.control-popover__apply').dispatch('click');
  assert.deepEqual(calls, [['apply', ['A', 'B']]]);
});

test('FP-5 optionId задаёт id чекбоксов отдельно от окна: в шапке — filter-<ключ>-<i>, как до J-182', () => {
  const { checkbox } = setup({ optionId: 'filter-segment' });
  assert.equal(checkbox('КИБ').attributes.id, 'filter-segment-2');
});

test('FP: недоступное значение видно с причиной, но не выбирается', () => {
  const { panel, calls, checkbox } = setup({ unavailable: new Map([['КИБ', 'данные — в Кубе']]) });
  const off = checkbox('КИБ');
  assert.equal(off.getAttribute('aria-disabled'), 'true');
  assert.equal(off.getAttribute('aria-label'), 'полн. КИБ');
  assert.equal(panel.querySelector('.control-popover__reason').textContent, 'данные — в Кубе');
  let prevented = false;
  off.dispatch('click', { preventDefault: () => { prevented = true; } });
  assert.ok(prevented, 'клик и пробел не ставят галочку');
  off.dispatch('change');
  checkbox('ММБ').dispatch('change');
  panel.querySelector('.control-popover__apply').dispatch('click');
  assert.deepEqual(calls, [['apply', ['СБ', 'ММБ']]], 'positive control: доступное выбирается');
});
