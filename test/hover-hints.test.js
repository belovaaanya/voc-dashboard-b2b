/** Подсказка при наведении не повторяет видимое (docs/ui-texts.md, «Подсказки»): обрезаемый текст и табы. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeElement, installFakeDocument } from './fake-dom.js';

installFakeDocument();
const { closeHoverTooltip, hintText, shownInFull, titleTooltips } = await import('../site/js/components/hover-tooltip.js');
const { overflowTitle, withOverflowTitle } = await import('../site/js/ui/dom.js');
const { platformTabs } = await import('../site/js/components/platform-tabs.js');
const { sideToggle } = await import('../site/js/components/side-toggle.js');
const { periodPicker } = await import('../site/js/components/period-picker.js');

const FULL = 'Экспорт выписки из раздела «Счета»';

function withStyles(run) {
  globalThis.getComputedStyle = (node) => node.look ?? {};
  globalThis.innerWidth = 800;
  globalThis.innerHeight = 600;
  try {
    run();
  } finally {
    closeHoverTooltip();
    for (const key of ['getComputedStyle', 'innerWidth', 'innerHeight']) delete globalThis[key];
  }
}

/* Подпись с многоточием: `full` — ширина текста, `shown` — ширина места */
function label(full, shown) {
  const node = document.createElement('span');
  node.textContent = FULL;
  withOverflowTitle(node);
  Object.assign(node, { look: { textOverflow: 'ellipsis' }, scrollWidth: full, clientWidth: shown, scrollHeight: 16, clientHeight: 16 });
  const [hint] = node.childNodes;
  /* Тестовый DOM не связывает свойство `title` с атрибутом */
  hint.setAttribute('title', hint.title);
  return { node, hint };
}

test('обрезанная подпись показывает полный текст, целиком видимая — нет; нативная подсказка браузера тоже молчит', () => withStyles(() => {
  const root = new FakeElement('main');
  document.body.append(root);
  titleTooltips(root);
  const cut = label(300, 120);
  const whole = label(120, 120);
  root.append(cut.node, whole.node);
  const panel = () => document.body.querySelector('.summary-tooltip');

  root.dispatch('pointerover', { target: cut.hint, pointerType: 'mouse', clientX: 40 });
  assert.equal(panel()?.textContent, FULL);
  assert.equal(cut.hint.getAttribute('aria-description'), FULL, 'positive control');

  root.dispatch('pointerover', { target: whole.hint, pointerType: 'mouse', clientX: 40 });
  assert.equal(panel(), null);
  assert.equal(whole.hint.getAttribute('title'), '', 'пустой title гасит подсказку браузера');
  assert.equal(whole.hint.hasAttribute('aria-description'), false, 'screen reader не слышит видимый текст второй раз');
  root.dispatch('pointerout', { target: whole.hint, relatedTarget: null });
  assert.equal(whole.hint.getAttribute('title'), FULL);
  root.remove();
}));

test('обрезка в две строки, внутри ячейки и посередине текста — тоже обрезка; обычная подсказка не проверяется', () => withStyles(() => {
  const clamped = overflowTitle(Object.assign(document.createElement('span'), { textContent: FULL }));
  Object.assign(clamped, { look: { webkitLineClamp: '2' }, scrollHeight: 48, clientHeight: 32 });
  assert.equal(shownInFull(clamped, FULL), false);
  Object.assign(clamped, { scrollHeight: 32 });
  assert.equal(shownInFull(clamped, FULL), true, 'positive control: две строки поместились');

  const cell = document.createElement('td');
  const button = Object.assign(document.createElement('button'), { textContent: FULL, look: { textOverflow: 'ellipsis' }, scrollWidth: 300, clientWidth: 120 });
  cell.append(button);
  overflowTitle(cell, FULL);
  assert.equal(shownInFull(cell, FULL), false);

  const middle = overflowTitle(Object.assign(document.createElement('span'), { textContent: FULL }));
  middle.textContent = 'Экспорт…«Счета»';
  assert.equal(shownInFull(middle, FULL), false);

  const other = document.createElement('span');
  other.title = 'Мало оценок';
  other.textContent = 'Мало оценок';
  assert.equal(shownInFull(other, 'Мало оценок'), false, 'правило — только у overflowTitle');
}));

test('неразрывный пробел и теги через « · » — тот же видимый текст', () => withStyles(() => {
  const note = overflowTitle(Object.assign(document.createElement('p'), { textContent: 'Для среза нет\u00a0плана' }), 'Для среза нет плана');
  assert.equal(shownInFull(note, 'Для среза нет плана'), true);
  const cell = document.createElement('td');
  for (const name of ['Повтор', 'Угроза уйти']) cell.append(Object.assign(document.createElement('span'), { textContent: name }));
  overflowTitle(cell, 'Повтор · Угроза уйти');
  assert.equal(shownInFull(cell, 'Повтор · Угроза уйти'), true);
}));

test('обрезанное имя строки — первой строкой её подсказки, видимое целиком — нет', () => withStyles(() => {
  const row = document.createElement('li');
  row.dataset.overflowLead = FULL;
  const name = Object.assign(document.createElement('span'), { textContent: FULL, look: { webkitLineClamp: '2' }, scrollHeight: 48, clientHeight: 32 });
  row.append(name);
  assert.equal(hintText(row, 'VOC 4,90'), `${FULL}\nVOC 4,90`);
  name.scrollHeight = 32;
  assert.equal(hintText(row, 'VOC 4,90'), 'VOC 4,90');
}));

const titles = (node) => [node, ...node.querySelectorAll('*')].map((item) => item.title).filter(Boolean);

test('«Все / Android / iOS» — без подсказок, имя переключателя на месте', () => {
  const dimension = { key: 'os', title: 'Опер. система', allCaption: 'Все опер. системы', options: ['Android', 'iOS'] };
  const tabs = platformTabs({ dimensions: [dimension], filters: {}, onChange() {} });
  assert.deepEqual([...tabs.children].map((tab) => tab.textContent), ['Все', 'Android', 'iOS']);
  assert.deepEqual(titles(tabs), []);
  assert.equal(tabs.getAttribute('aria-label'), 'Опер. система');
});

test('кнопка колонки: иконка называет действие подсказкой, с видимой подписью подсказки нет', () => {
  let hidden = false;
  const button = sideToggle({ label: 'Календарь событий', controls: 'x', isHidden: () => hidden, onToggle: () => { hidden = !hidden; } });
  assert.match(button.title, /^Скрыть: календарь событий/);
  button.dispatch('click');
  assert.equal(button.hasAttribute('title') && Boolean(button.title), false);
  assert.equal(button.getAttribute('aria-label'), 'Показать: календарь событий');
});

test('шорткаты периода: подсказка — только причина недоступности, полное имя — у screen reader', () => {
  const picker = periodPicker({ id: 'p', period: { from: '2026-05-01', to: '2026-05-31', preset: 'month' }, manifestPeriod: { from: '2026-04-01', to: '2026-05-31' }, onChange() {} });
  const buttons = picker.querySelectorAll('[data-preset]');
  const named = (preset) => buttons.find((node) => node.dataset.preset === preset);
  assert.ok(!named('month').title);
  assert.match(named('month').getAttribute('aria-label'), /^Текущий месяц: май 2026/);
  assert.match(named('previous-quarter').title, /нет данных в выгрузке$/);
});
