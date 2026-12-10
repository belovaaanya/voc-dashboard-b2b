/* Смена страницы меню — к началу страницы; фильтр в шапке — прокрутка на месте (main.js целиком на фикстуре) */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDashboard } from './helpers/dashboard-harness.js';

const { document, settle } = await startDashboard({ hostname: 'localhost', search: '?page=voc' });
const scrolls = [];
globalThis.scrollTo = (options) => scrolls.push(options);
const link = (page) => document.getElementById('side-nav').querySelectorAll('.side-nav__link').find((node) => node.dataset.page === page);
const click = (node) => node.dispatch('click', { button: 0, detail: 1, metaKey: false, ctrlKey: false, shiftKey: false });

test('переход «Для аналитика» → «Главная» и обратно через меню — к началу страницы', async () => {
  for (const page of ['analyst', 'voc']) {
    scrolls.length = 0;
    click(link(page));
    await settle();
    assert.deepEqual(scrolls, [{ top: 0 }], `страница ${page} читается с начала`);
  }
});

test('выбор канала в шапке не трогает прокрутку страницы', async () => {
  scrolls.length = 0;
  const tab = document.getElementById('header').querySelectorAll('.segmented__tab').find((node) => node.getAttribute('aria-selected') !== 'true' && node.getAttribute('aria-checked') !== 'true' && !node.classList.contains('is-active'));
  assert.ok(tab, 'есть другой канал');
  click(tab);
  await settle();
  assert.deepEqual(scrolls, []);
});
