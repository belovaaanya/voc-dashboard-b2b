/* Компактная закреплённая шапка: вид по прокрутке, раскрытие фильтров, фокус и перерисовка (docs/ui-shell.md) */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FakeElement, installFakeDocument, readableText } from './fake-dom.js';
import { channelDimensions } from '../site/js/core/dimensions.js';
import { renderHeader } from '../site/js/shell/header.js';
import { compactHeader } from '../site/js/shell/header-compact.js';
import { roleAvatar } from '../site/js/components/role-avatar.js';

const period = { from: '2026-05-01', to: '2026-05-31' };
const reference = { operations: { 'АБМ': { one: { product: 'Product A', kp: 'Direction' } } } };
const rows = [{ channel: 'АБМ', segment: 'S', role: 'R', operations: ['one'], domain: 'Domain', device_os: 'ios' }];

function page(overrides = {}) {
  const document = installFakeDocument();
  const host = new FakeElement('div');
  const outside = new FakeElement('button');
  document.body.append(host, outside);
  let changed = () => {};
  const timers = [];
  const win = { document, setTimeout: (callback) => timers.push(callback), MutationObserver: class { constructor(callback) { changed = callback; } observe() {} } };
  const setStuck = compactHeader(host, win);
  const context = {
    channels: ['АБМ', 'НИБ'], dimensions: channelDimensions(rows, 'АБМ', reference), state: { channel: 'АБМ', filters: {} },
    period, label: (_dimension, value) => value, reference, manifest: { period },
    titleHost: new FakeElement('div'), metaHost: new FakeElement('div'), pageTitle: { text: 'Главная' },
    onChannelChange() {}, onPeriodChange() {}, onFilterChange() {}, ...overrides,
  };
  const draw = (next = {}) => {
    renderHeader(host, { ...context, ...next });
    changed();
  };
  draw();
  const toggle = () => host.querySelector('[data-action="header-filters"]');
  const filter = (key) => host.querySelectorAll('.filters__control').find((node) => node.dataset.dimension === key);
  return {
    document, host, outside, draw, setStuck, toggle, filter,
    press: () => host.dispatch('click', { target: toggle() }),
    openFilter: (key) => { filter(key).click(); changed(); },
    pointerOutside: () => { document.dispatch('pointerdown', { target: outside }); changed(); },
    escape: () => { document.dispatch('keydown', { key: 'Escape', defaultPrevented: false }); changed(); },
    settle: () => changed(),
    /* Настоящий порядок: наблюдатель просыпается между pointerdown и click, таймер — после click */
    pressInside: (control) => {
      host.dispatch('pointerdown', { target: control });
      document.dispatch('pointerdown', { target: control });
      changed();
      const visible = !host.hasAttribute('data-compact') || host.hasAttribute('data-filters-open');
      document.dispatch('pointerup', { target: control });
      if (visible) control.click();
      changed();
      for (const callback of timers.splice(0)) callback();
      return visible;
    },
    view: () => (!host.hasAttribute('data-compact') ? 'full' : host.hasAttribute('data-filters-open') ? 'open' : 'compact'),
  };
}

test('прокрутка за строку заголовка прячет фильтры в кнопку, возврат к верху показывает строку', () => {
  const header = page();
  assert.equal(header.view(), 'full');
  header.setStuck(true);
  assert.equal(header.view(), 'compact');
  assert.equal(header.toggle().getAttribute('aria-expanded'), 'false');
  header.press();
  assert.equal(header.view(), 'open');
  assert.equal(header.toggle().getAttribute('aria-expanded'), 'true');
  header.setStuck(false);
  assert.equal(header.view(), 'full');
  header.setStuck(true);
  assert.equal(header.view(), 'compact', 'возврат к верху сворачивает раскрытую строку');
});

test('раскрытую строку сворачивают кнопка, Escape, клик вне шапки и уход фокуса на страницу', () => {
  const ways = {
    кнопка: (header) => header.press(),
    escape: (header) => header.escape(),
    'клик вне': (header) => header.pointerOutside(),
    'Tab на страницу': (header) => header.host.dispatch('focusout', { relatedTarget: header.outside }),
  };
  for (const [name, collapse] of Object.entries(ways)) {
    const header = page();
    header.setStuck(true);
    header.press();
    collapse(header);
    assert.equal(header.view(), 'compact', name);
  }
  const header = page();
  header.setStuck(true);
  header.press();
  header.document.dispatch('pointerdown', { target: header.filter('segment') });
  header.host.dispatch('focusout', { relatedTarget: header.filter('segment') });
  header.host.dispatch('focusout', { relatedTarget: null });
  assert.equal(header.view(), 'open', 'клик и фокус внутри шапки строку не сворачивают');
});

test('открытое окно фильтра держит вид шапки, пока его не закроют', () => {
  const header = page();
  header.openFilter('segment');
  header.setStuck(true);
  assert.equal(header.view(), 'full', 'прокрутка не уносит окно вместе с контролом');
  assert.equal(header.filter('segment').getAttribute('aria-expanded'), 'true');
  header.pointerOutside();
  assert.equal(header.view(), 'compact', 'окно закрыто — вид догоняет прокрутку');
});

test('нажатие на соседний контрол при открытом окне доходит до него, строка прячется после', () => {
  const header = page();
  header.openFilter('segment');
  header.setStuck(true);
  assert.equal(header.pressInside(header.filter('trigger')), true, 'строка видна до конца нажатия');
  assert.equal(header.filter('trigger').getAttribute('aria-expanded'), 'true');
  assert.equal(header.view(), 'full', 'новое окно тоже держит строку');
  header.pressInside(header.host.querySelector('[data-action="cashback"]'));
  assert.equal(header.view(), 'compact');
});

test('у верха страницы вид полный и с открытым окном', () => {
  const header = page();
  header.setStuck(true);
  header.press();
  header.openFilter('segment');
  header.setStuck(false);
  assert.equal(header.view(), 'full');
  assert.equal(header.filter('segment').getAttribute('aria-expanded'), 'true');
});

test('снятый под шапкой срез отдаёт фокус кнопке «Фильтры», пока строка свёрнута', () => {
  const focusAfterClear = (prepare) => {
    const metaHost = new FakeElement('div');
    const header = page({ metaHost, homeView: true, state: { channel: 'АБМ', filters: { segment: ['S'] } } });
    prepare(header);
    document.activeElement = null;
    const chip = metaHost.querySelector('.focus-chip');
    (chip.listeners.click ? chip : chip.querySelector('.focus-chip__clear')).click();
    return document.activeElement === header.toggle();
  };
  assert.equal(focusAfterClear((header) => header.setStuck(true)), true);
  assert.equal(focusAfterClear(() => {}), false, 'в полном виде кнопка скрыта');
  assert.equal(focusAfterClear((header) => { header.setStuck(true); header.press(); }), false, 'в раскрытой строке фокус — на фильтре');
});

test('Escape сначала закрывает окно фильтра, затем строку; клик вне закрывает оба', () => {
  const header = page();
  header.setStuck(true);
  header.press();
  header.openFilter('segment');
  header.escape();
  assert.equal(header.filter('segment').getAttribute('aria-expanded'), 'false');
  assert.equal(header.view(), 'open');
  header.escape();
  assert.equal(header.view(), 'compact');
  header.press();
  header.openFilter('segment');
  header.pointerOutside();
  assert.equal(header.filter('segment').getAttribute('aria-expanded'), 'false');
  assert.equal(header.view(), 'compact');
});

test('фокус переходит со скрытого контрола на видимый и обратно, чужой фокус не трогается', () => {
  const header = page();
  header.filter('segment').focus();
  header.setStuck(true);
  assert.equal(document.activeElement, header.toggle());
  header.setStuck(false);
  assert.equal(document.activeElement.getAttribute('aria-selected'), 'true', 'наверху — на выбранный канал');
  header.outside.focus();
  header.setStuck(true);
  header.setStuck(false);
  assert.equal(document.activeElement, header.outside);
});

test('перерисовка после выбора фильтра сохраняет раскрытую строку, кнопку и фокус', () => {
  const header = page();
  header.setStuck(true);
  header.press();
  const toggle = header.toggle();
  header.filter('segment').focus();
  header.draw({ state: { channel: 'АБМ', filters: { segment: ['S'] } } });
  assert.equal(header.view(), 'open');
  assert.equal(header.toggle(), toggle, 'узел кнопки тот же');
  assert.equal(document.activeElement, header.filter('segment'));
  header.host.querySelector('.filters--period').querySelector('.control-popover__preset').focus();
  header.draw({ period: { from: '2026-05-10', to: '2026-05-31' } });
  assert.equal(document.activeElement, header.host.querySelector('.filters__control--period'), 'выбор периода фокус не теряет');
  toggle.focus();
  header.draw();
  assert.equal(document.activeElement, toggle);
});

test('наблюдатель не будит сам себя: повторная сверка вида ничего не пишет', () => {
  const header = page();
  for (const stuck of [false, true]) {
    header.setStuck(stuck);
    const writes = [];
    const write = header.toggle().setAttribute;
    header.toggle().setAttribute = function setAttribute(name, value) { writes.push(name); write.call(this, name, value); };
    header.settle();
    assert.deepEqual(writes, [], 'запись aria-expanded снова вызвала бы MutationObserver и повесила страницу');
    delete header.toggle().setAttribute;
  }
  header.press();
  assert.equal(header.toggle().getAttribute('aria-expanded'), 'true', 'positive control: смена вида пишет атрибут');
});

test('в компактном виде — имя страницы, канал и число фильтров страницы, без даты', () => {
  const filters = { segment: ['S'], role: ['R'], trigger: ['one'], os: ['ios'] };
  const compact = (overrides) => readableText(page({ state: { channel: 'АБМ', filters }, ...overrides }).host.querySelector('.shell-head__compact'));
  assert.equal(compact({}), 'ГлавнаяАБМФильтры, выбрано: 4');
  assert.equal(compact({ slim: true }), 'ГлавнаяАБМФильтры, выбрано: 2', 'на «Главной» ролей действуют сегмент и ОС');
  assert.equal(compact({ periodOnly: true }), 'ГлавнаяАБМФильтры, выбрано: 1');
  assert.equal(compact({ channelOnly: true }), 'ГлавнаяАБМФильтры');
  assert.equal(compact({ state: { channel: 'АБМ', filters: {} } }), 'ГлавнаяАБМФильтры');
  const role = page({ pageTitle: { text: 'Бухгалтер', compactMarker: roleAvatar('Бухгалтер', 'shell-head__compact-avatar') } });
  assert.ok(role.host.querySelector('.shell-head__compact').querySelector('.role-avatar__image'), 'на странице роли — портрет');
});

const SHELL = readFileSync(new URL('../site/css/shell.css', import.meta.url), 'utf8');
const body = (css, selector) => css.slice(css.indexOf(`\n${selector} {`)).split('}')[0];

function compactLayout(css) {
  assert.match(body(css, '.shell-head__compact'), /position: absolute;[\s\S]*visibility: hidden;/, 'компактный вид вне потока и скрыт');
  assert.match(body(css, '#header[data-compact]:not([data-filters-open]) .shell-head__bar'), /visibility: hidden;/, 'фильтры скрыты и с клавиатуры, но держат высоту');
  assert.match(body(css, '.shell-head__bar'), /position: relative;/, 'раскрытая строка сдвинута без потока');
  assert.match(body(css, '#header[data-filters-open] .shell-head__bar'), /top: calc\(/, 'раскрытая строка — под компактной');
}

test('фокус на контроле шапки не сбрасывает прокрутку: отступ под шапку на неё саму не действует', () => {
  const controls = (css) => assert.match(body(css, '#header :is(button, input, [tabindex]):not(.control-popover *)'), /scroll-margin-top: calc\(-1 \* var\(--header-height, 0px\)\);/);
  controls(SHELL);
  assert.throws(() => controls(SHELL.replace('scroll-margin-top: calc(-1 * var(--header-height, 0px));', '')));
});

test('высота шапки в потоке одна во всех видах, скрытое недоступно с клавиатуры', () => {
  compactLayout(SHELL);
  const hiddenBar = '#header[data-compact]:not([data-filters-open]) .shell-head__bar {\n  ';
  assert.throws(() => compactLayout(SHELL.replace(`${hiddenBar}visibility: hidden;`, `${hiddenBar}display: none;`)), 'display: none схлопнул бы шапку');
  assert.throws(() => compactLayout(SHELL.replace(`${hiddenBar}visibility: hidden;`, `${hiddenBar}opacity: 0;`)), 'прозрачные фильтры остались бы в порядке Tab');
});

/* Смена видов при прокрутке (D-56): только opacity и transform, длительности — токены, разворот на полпути не рвёт движение */
function swapMotion(css) {
  const row = body(css, '.shell-head__row');
  const lists = [row.match(/--head-swap-in: ([^;]+);/)?.[1], row.match(/--head-swap-out:([^;]+);/)?.[1]];
  assert.ok(lists.every(Boolean), 'оба списка переходов заданы на строке');
  for (const list of lists) {
    for (const part of list.split(',')) {
      const [property, duration] = part.trim().split(/\s+/);
      assert.ok(['opacity', 'transform', 'visibility', 'top'].includes(property), `двигается только opacity и transform: ${property}`);
      if (['visibility', 'top'].includes(property)) assert.equal(duration, '0s', `${property} не анимируется, а меняется скачком`);
      else assert.match(duration, /^var\(--motion-/, `длительность ${property} — токен`);
    }
  }
  assert.match(lists[1], /visibility 0s var\(--motion-fast\)/, 'уходящий вид скрывается, когда погас');
  assert.match(lists[1], /top 0s var\(--motion-fast\)/, 'свёрнутая строка встаёт на место, когда погасла');
  assert.match(body(css, '#header::before'), /inset-block-end 0s var\(--motion-fast\)/, 'полоса под свёрнутой строкой держится, пока та гаснет');
  for (const selector of ['.shell-head__compact', '#header[data-compact]:not([data-filters-open]) .shell-head__bar']) {
    assert.match(body(css, selector), /pointer-events: none;/, `${selector}: гаснущий вид не принимает клик`);
  }
  for (const selector of ['.shell-head__compact', '#header[data-compact]:not([data-filters-open]) .shell-head__bar']) {
    assert.match(body(css, selector), /transition: var\(--head-swap-out\);/, `${selector}: уходит быстрым переходом`);
  }
  for (const selector of ['.shell-head__bar', '#header[data-compact] .shell-head__compact']) {
    assert.match(body(css, selector), /transition: var\(--head-swap-in\);/, `${selector}: приходит переходом`);
  }
  assert.doesNotMatch(css, /animation: header-swap/, 'keyframes при развороте прокрутки начались бы заново');
  assert.match(css, /prefers-reduced-motion: reduce\)[\s\S]*?transition: none !important;/, 'без движения при prefers-reduced-motion');
}

test('фильтры и компактная строка сменяются переходом opacity и transform на токенах движения', () => {
  swapMotion(SHELL);
  assert.throws(() => swapMotion(SHELL.replace('--head-swap-in: opacity', '--head-swap-in: height')), 'height двигал бы сетку');
  assert.throws(() => swapMotion(SHELL.replace('--head-swap-in: opacity var(--motion-base)', '--head-swap-in: opacity 220ms')), 'длительность без токена');
  assert.throws(() => swapMotion(SHELL.replace('visibility 0s var(--motion-fast)', 'visibility 0s')), 'фильтры исчезли бы до того, как погасли');
  assert.throws(() => swapMotion(SHELL.replace('top 0s var(--motion-fast)', 'top var(--motion-base) var(--ease-standard)')), 'top анимировал бы раскладку');
  assert.throws(() => swapMotion(SHELL.replace(',\n    top 0s var(--motion-fast)', '')), 'строка прыгнула бы вверх до того, как погасла');
  assert.throws(() => swapMotion(SHELL.replace('inset-block-end 0s var(--motion-fast)', 'inset-block-end 0s')), 'полоса укоротилась бы раньше строки');
  assert.throws(() => swapMotion(SHELL.replace('transform: translateY(calc(-1 * var(--space-2)));\n  pointer-events: none;', 'transform: translateY(calc(-1 * var(--space-2)));')), 'гаснущие фильтры ловили бы клик');
  assert.throws(() => swapMotion(SHELL.replace('  pointer-events: none;\n  transition: var(--head-swap-out);\n}\n\n#header[data-compact] .shell-head__compact', '  pointer-events: none;\n}\n\n#header[data-compact] .shell-head__compact')), 'компактный вид без перехода');
});
