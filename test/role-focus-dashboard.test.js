/** Весь main.js на «Роли 2» и табы ОС у графика: выбор плитки, один фильтр ОС, уход и возврат через меню. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDashboard } from './helpers/dashboard-harness.js';

/* На локальном хосте каркас опрашивает приложение (обновление, данные) долгими таймерами: они не держат процесс теста */
const plainTimeout = globalThis.setTimeout;
globalThis.setTimeout = (callback, ms, ...args) => {
  const timer = plainTimeout(callback, ms, ...args);
  if (ms > 1000) timer.unref?.();
  return timer;
};
/* В фикстуре нет ролей и ОС. У Альфа-Босса оценок нет */
const ROLES = ['Предприниматель', 'Предприниматель', 'Бухгалтер'];
const ratings = (rows) => rows.map((row, index) => ({
  ...row, segment: 'ММБ', role: ROLES[index % 3], ...(row.channel === 'АБМ' ? { device_os: index % 5 < 3 ? 'and' : 'ios', app_version: '15.1.0' } : {}),
}));
const { document, go, search, settle } = await startDashboard({ hostname: 'localhost', ratings });
const card = (name) => document.body.querySelector(`.card--${name}`);
const errors = () => document.body.querySelectorAll('.state--error').length;
const osTabs = (host) => host.querySelectorAll('[role="tablist"]').find((node) => node.getAttribute('aria-label') === 'Опер. система');
const tabOf = (host, label) => osTabs(host).querySelectorAll('[role="tab"]').find((node) => node.dataset.label === label);
const countOf = () => card('dynamics').querySelector('.chart-legend__count').textContent;
const param = (key) => new URLSearchParams(search()).get(key);

test('«Роли 2»: плитки ролей, выбранная одна, блоки главной — по её оценкам; у «Главной» плиток нет', async () => {
  go('?page=roles2&channel=НИБ');
  await settle();
  assert.equal(errors(), 0);
  assert.equal(param('page'), 'roles2');
  assert.equal(param('role-focus'), 'Предприниматель');
  const tiles = document.body.querySelectorAll('.card--role-tile');
  const selected = () => tiles.map((node) => node.classList.contains('inverse-card'));
  assert.deepEqual(selected(), [true, false, false, false]);
  assert.match(tiles[0].textContent, /оцен.*с ОС/);
  const title = () => card('analysis').querySelector('.card__title').textContent;
  assert.match(title(), /Предприниматель$/);
  const before = countOf();
  tiles[2].querySelector('.role-tile').click();
  await settle();
  assert.equal(param('role-focus'), 'Бухгалтер');
  assert.deepEqual(selected(), [false, false, true, false]);
  assert.match(title(), /Бухгалтер$/);
  assert.notEqual(countOf(), before);
  go('?page=voc');
  await settle();
  assert.equal(param('role-focus'), null);
  assert.doesNotMatch(title(), /Бухгалтер/);
});

test('ОС АБМ: табы у графика главной и на «Роли 2» — один фильтр страницы; у НИБ их нет', async () => {
  go('?channel=АБМ');
  await settle();
  const all = countOf();
  assert.ok(osTabs(card('dynamics')));
  assert.equal(osTabs(card('antidrivers')), undefined, 'на главной — только у графика');
  tabOf(card('dynamics'), 'iOS').click();
  await settle();
  assert.equal(param('os'), 'iOS');
  assert.notEqual(countOf(), all);
  go('?page=roles2&channel=АБМ&os=iOS');
  await settle();
  assert.equal(errors(), 0);
  const hosts = () => [document.getElementById('header'), card('dynamics'), card('antidrivers')];
  assert.deepEqual(hosts().map((host) => osTabs(host).querySelector('[aria-selected="true"]').dataset.label), ['iOS', 'iOS', 'iOS']);
  tabOf(card('antidrivers'), 'Android').click();
  await settle();
  assert.equal(param('os'), 'Android');
  assert.deepEqual(hosts().map((host) => osTabs(host).querySelector('[aria-selected="true"]').dataset.label), ['Android', 'Android', 'Android']);
  tabOf(document.getElementById('header'), 'Все').click();
  await settle();
  assert.equal(param('os'), null);
  go('?page=roles2&channel=НИБ');
  await settle();
  assert.deepEqual(hosts().map(osTabs), [undefined, undefined, undefined]);
});

test('меню: заход на «Роли 2» и уход возвращают фильтры, роль помнится, ОС идёт за зрителем', async () => {
  const open = async (page) => {
    document.getElementById('side-nav').querySelectorAll('.side-nav__link').find((node) => node.dataset.page === page).click();
    await settle();
  };
  go('?channel=АБМ&segment=ММБ&cashback=0');
  await settle();
  await open('roles2');
  assert.deepEqual([param('segment'), param('cashback')], [null, null]);
  document.body.querySelectorAll('.card--role-tile')[2].querySelector('.role-tile').click();
  tabOf(document.getElementById('header'), 'iOS').click();
  await settle();
  await open('voc');
  assert.deepEqual([param('segment'), param('cashback'), param('os'), param('role-focus')], ['ММБ', '0', 'iOS', null]);
  await open('roles2');
  assert.deepEqual([param('role-focus'), param('os')], ['Бухгалтер', 'iOS']);
});

test('роль без оценок: календарь показан; строка про кэшбек — и без базы сравнения', async () => {
  go('?page=roles2&channel=НИБ&role-focus=Бухгалтер');
  await settle();
  assert.match(document.body.textContent, /Без подтверждений категорий кэшбека/, 'строка видна и без базы сравнения');
  go('?page=roles2&channel=НИБ&role-focus=Альфа-Босс');
  await settle();
  assert.equal(param('role-focus'), 'Альфа-Босс');
  assert.ok(card('insights').querySelector('.insights__results'), 'календарь показан, а не «Нет данных»');
});

test('«Версии» на «Роли 2»: выбранная на главной ОС версий не сужает карту молча', async () => {
  const tab = (group, label) => card('antidrivers').querySelectorAll('[role="tablist"]').find((node) => node.getAttribute('aria-label') === group)
    ?.querySelectorAll('[role="tab"]').find((node) => node.dataset.label === label);
  const versions = () => card('antidrivers').querySelectorAll('.heatmap__os').map((node) => node.textContent);
  go('?channel=АБМ');
  await settle();
  tab('Разрез антидрайверов', 'Версии').click();
  tab('ОС версий', 'iOS').click();
  go('?page=roles2&channel=АБМ');
  await settle();
  assert.equal(tab('ОС версий', 'iOS'), undefined);
  assert.deepEqual([...new Set(versions())].sort(), ['And', 'iOS']);
});
