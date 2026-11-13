/** Общие компоненты из аудита 13.11: пара «значение + дельта», прочерк, горизонтальная прокрутка с затуханием. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDocument } from './fake-dom.js';

installFakeDocument();
const { valueDelta } = await import('../site/js/components/value-delta.js');
const { emptyValue, EMPTY_MARK } = await import('../site/js/components/empty-value.js');
const { scrollEdges, hScroll } = await import('../site/js/components/h-scroll.js');
const { delta } = await import('../site/js/components/delta.js');

test('значение и дельта — одна пара: дельта после числа, без дельты — одно значение', () => {
  const pair = valueDelta('3 677', delta({ text: '+557', direction: 'up' }));
  assert.equal(pair.attributes.class, 'value-delta');
  assert.equal(pair.children.length, 2);
  assert.ok(pair.children[1].classList.contains('value-delta__delta'), 'дельта помечена — она не сжимается');
  assert.equal(valueDelta('4,70', null).children.length, 1, 'positive control: без дельты — только значение');
});

test('прочерк «нет значения» — один вид и понятное имя для screen reader', () => {
  const mark = emptyValue();
  assert.equal(mark.textContent, EMPTY_MARK);
  assert.ok(mark.classList.contains('value-empty'));
  assert.equal(mark.getAttribute('aria-label'), 'нет данных');
  assert.equal(emptyValue('нет оценок').getAttribute('aria-label'), 'нет оценок');
});

test('прокрутка затухает только с той стороны, где есть содержимое', () => {
  assert.deepEqual(scrollEdges({ scrollLeft: 0, scrollWidth: 1500, clientWidth: 900 }), { start: false, end: true });
  assert.deepEqual(scrollEdges({ scrollLeft: 300, scrollWidth: 1500, clientWidth: 900 }), { start: true, end: true });
  assert.deepEqual(scrollEdges({ scrollLeft: 600, scrollWidth: 1500, clientWidth: 900 }), { start: true, end: false });
  assert.deepEqual(scrollEdges({ scrollLeft: 0.5, scrollWidth: 900.5, clientWidth: 900 }), { start: false, end: false }, 'дробный пиксель у края — без затухания');
  const track = hScroll(document.createElement('table'), { label: 'Таблица проблем' });
  assert.ok(track.classList.contains('h-scroll') && track.classList.contains('scroll-area'), 'полоса — общий класс каркаса');
  assert.equal(track.getAttribute('role'), 'region');
  assert.equal(track.tabIndex, 0, 'с клавиатуры область прокручивается стрелками');
});
