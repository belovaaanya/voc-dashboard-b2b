/** J-?: весь main.js в режиме разработчика (локальный сайт start.sh): страницы и карточки «в разработке», прямые ссылки. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDashboard } from './helpers/dashboard-harness.js';

const DEVELOPER = true;
/* На локальном хосте каркас опрашивает приложение (обновление, данные) долгими таймерами: они не держат процесс теста */
const plainTimeout = globalThis.setTimeout;
globalThis.setTimeout = (callback, ms, ...args) => {
  const timer = plainTimeout(callback, ms, ...args);
  if (ms > 1000) timer.unref?.();
  return timer;
};
const { document, go, search, settle } = await startDashboard({ hostname: 'localhost' });
const card = (name) => document.body.querySelector(`.card--${name}`);
const navPages = () => document.getElementById('side-nav').querySelectorAll('.side-nav__link').map((node) => node.dataset.page).filter(Boolean);

test('меню: дайджест только в режиме разработчика', () => {
  assert.deepEqual(navPages(), DEVELOPER ? ['voc', 'analyst', 'roles', 'roles2', 'rollout', 'features', 'digest', 'incidents'] : ['voc', 'analyst', 'roles', 'roles2', 'rollout']);
  assert.equal(Boolean(document.getElementById('side-nav').querySelector('[data-action="view-mode"]')), DEVELOPER);
});

test('прямая ссылка ?page=digest открывает дайджест только в режиме разработчика', async () => {
  go('?page=digest');
  await settle();
  assert.equal(new URLSearchParams(search()).get('page'), DEVELOPER ? 'digest' : null, 'адрес переписан на главную');
  const summary = card('digest-summary');
  assert.equal(summary.querySelector('.card__body').textContent.trim().length > 0, DEVELOPER, 'дайджест нарисован только в режиме разработчика');
  assert.equal(card('digest-dko').querySelector('.card__body').textContent.length > 0, DEVELOPER, 'карточки дайджеста не считаются у продакта');
  assert.equal(summary.querySelector('.card__status')?.querySelector('.tag')?.textContent ?? null, DEVELOPER ? 'В разработке' : null);
});

test('«Эмоции» и «Статистика обзвона» в «Для аналитика» — только в режиме разработчика, «Путь до оценки» — бета у всех', async () => {
  go('?page=analyst');
  await settle();
  for (const name of ['emotions', 'call-stats']) {
    assert.equal(card(name).hidden, !DEVELOPER, name);
    assert.equal(card(name).querySelector('.card__status')?.querySelector('.tag')?.textContent ?? null, DEVELOPER ? 'В разработке' : null, name);
  }
  assert.equal(card('rating-path').hidden, false);
  assert.equal(card('rating-path').querySelector('.card__status').querySelector('.tag').textContent, 'Бета');
  assert.equal(card('verbatim-table').hidden, false, 'positive control: таблица прямой речи в проде');
  assert.equal(card('verbatim-table').querySelector('.card__status')?.querySelector('.tag'), null);
});

test('«Топ проблем» отсылает к блоку «Эмоции» только там, где он виден', async () => {
  go('?page=analyst');
  await settle();
  const title = card('verbatim').querySelector('.problem-tile--emotions').querySelector('.problem-tile__title');
  assert.match(title.title, /Тон размеченных комментариев/, 'positive control: подсказка плитки на месте');
  assert.equal(title.title.includes('в блоке «Эмоции» выше'), DEVELOPER);
  /* Кнопки «Подробно» к «Статистике обзвона» в фикстуре нет вовсе: данных обзвона нет — её условие проверено вручную */
});

test('«Раскатки» — бета: страница открывается в обоих режимах, метка «Бета» у первой карточки', async () => {
  go('?page=rollout');
  /* `settle` ждёт и скрытые карточки: без пинов в фикстуре у них остаётся скелет */
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(new URLSearchParams(search()).get('page'), 'rollout');
  assert.equal(card('rollout').querySelector('.card__status').querySelector('.tag').textContent, 'Бета');
  assert.equal(card('rollout-compare').querySelector('.card__status').querySelector('.tag'), null, 'метка только у первой карточки страницы');
});

test('«Роли 2» — бета: метка после заголовка страницы, на главной её нет', async () => {
  const marks = () => document.body.querySelectorAll('.shell-head__meta').flatMap((node) => [...node.querySelectorAll('.tag')]).map((node) => node.textContent);
  go('?page=roles2');
  await settle();
  assert.equal(new URLSearchParams(search()).get('page'), 'roles2');
  assert.deepEqual(marks(), ['Бета']);
  go('?');
  await settle();
  assert.deepEqual(marks(), []);
});
