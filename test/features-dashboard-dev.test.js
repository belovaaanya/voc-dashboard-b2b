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
  assert.deepEqual(navPages(), DEVELOPER ? ['voc', 'analyst', 'roles', 'roles2', 'rollout', 'digest', 'incidents'] : ['voc', 'analyst', 'roles']);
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

test('«Эмоции», «Статистика обзвона» и «Путь до оценки» в «Для аналитика» — только в режиме разработчика, с меткой', async () => {
  go('?page=analyst');
  await settle();
  for (const name of ['emotions', 'call-stats', 'rating-path']) {
    assert.equal(card(name).hidden, !DEVELOPER, name);
    assert.equal(card(name).querySelector('.card__status')?.querySelector('.tag')?.textContent ?? null, DEVELOPER ? 'В разработке' : null, name);
  }
  assert.equal(card('verbatim-table').hidden, false, 'positive control: таблица прямой речи в проде');
  assert.equal(card('verbatim-table').querySelector('.card__status')?.querySelector('.tag'), null);
});

test('«Топ проблем» отсылает к блоку «Эмоции» только там, где он виден', async () => {
  go('?page=analyst');
  await settle();
  const title = card('verbatim').querySelector('.problem-tile--emotions').querySelector('.problem-tile__title');
  assert.match(title.title, /Тон размеченных комментариев/, 'positive control: подсказка плитки на месте');
  assert.equal(title.title.includes('в блоке «Эмоции» ниже'), DEVELOPER);
  /* Кнопки «Подробно» к «Статистике обзвона» в фикстуре нет вовсе: данных обзвона нет — её условие проверено вручную */
});
