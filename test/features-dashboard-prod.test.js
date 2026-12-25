/** J-?: весь main.js в режиме продакта (Pages, приложение без флага): страницы и карточки «в разработке», прямые ссылки. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startDashboard } from './helpers/dashboard-harness.js';

const DEVELOPER = false;
/* В фикстуре нет ролей: страницам ролей — роль у каждой оценки */
const ROLES = ['Предприниматель', 'Предприниматель', 'Бухгалтер'];
const ratings = (rows) => rows.map((row, index) => ({ ...row, role: ROLES[index % ROLES.length] }));
const { document, go, search, settle } = await startDashboard({ hostname: undefined, ratings });
const card = (name) => document.body.querySelector(`.card--${name}`);
const navPages = () => document.getElementById('side-nav').querySelectorAll('.side-nav__link').map((node) => node.dataset.page).filter(Boolean);
const pageParam = () => new URLSearchParams(search()).get('page');
const marks = () => document.body.querySelectorAll('.shell-head__heading').flatMap((node) => [...node.querySelectorAll('.tag')]).map((node) => node.textContent);
const PRODUCT_PAGES = ['roles', 'role-owner', 'role-accountant', 'role-finexpert', 'role-boss', 'features', 'rollout'];
const DEVELOPER_PAGES = ['digest', 'voc', 'analyst', 'incidents', 'voc-compare'];

test('меню: продакт видит «Главную», страницы ролей, «Раскатки АБМ» и «Сравнение выборок»; остальное — в режиме разработчика', () => {
  assert.deepEqual(navPages(), DEVELOPER ? [...PRODUCT_PAGES, ...DEVELOPER_PAGES] : PRODUCT_PAGES);
  assert.equal(Boolean(document.getElementById('side-nav').querySelector('[data-action="view-mode"]')), DEVELOPER);
});

test('адрес без page — «Главная»: страница ролей канала', async () => {
  go('?');
  await settle();
  assert.equal(pageParam(), null);
  assert.ok(card('roles').querySelector('.card__body').textContent.trim().length > 0, 'страница ролей нарисована');
  assert.equal(document.getElementById('side-nav').querySelector('[aria-current="page"]').dataset.page, 'roles');
});

const titleTag = () => document.getElementById('page-title').querySelector('.shell-head__title')?.parentElement.querySelector('.tag')?.textContent ?? null;

test('«VOC-дайджест» — в разработке: продакту прямая ссылка открывает «Главную», разработчику — тот же канал и месяц', async () => {
  go('?page=digest&channel=НИБ&month=2026-04');
  await settle();
  if (!DEVELOPER) {
    assert.equal(pageParam(), null, 'страницы нет — «Главная»');
    return;
  }
  assert.equal(pageParam(), 'digest');
  const shared = new URLSearchParams(search());
  assert.deepEqual([shared.get('channel'), shared.get('month')], ['НИБ', '2026-04'], 'адрес, который копирует «Поделиться»');
  assert.match(document.getElementById('header').textContent, /Апрель 2026/, 'месяц восстановлен в шапке');
  assert.ok(document.getElementById('side-nav').querySelector('[data-action="copy-link"]'), '«Поделиться» есть и на странице дайджеста');
  const summary = card('digest-summary');
  assert.equal(summary.querySelector('.card__body').textContent.trim().length > 0, true, 'дайджест нарисован');
  assert.equal(card('digest-dko').querySelector('.card__body').textContent.length > 0, true);
  assert.equal(titleTag(), 'В разработке', 'статус страницы — у h1 шапки');
  assert.equal(summary.querySelector('.card__status').querySelector('.tag'), null, 'у первой карточки метки нет: её заголовок скрыт');
});

test('прежняя главная и «Для аналитика» открываются только в режиме разработчика', async () => {
  for (const page of ['voc', 'analyst']) {
    go(`?page=${page}`);
    await settle();
    assert.equal(pageParam(), DEVELOPER ? page : null, page);
  }
});

test('страница роли: вид главной по оценкам роли, имя роли с портретом вместо «Для продакта», без фильтра «Роли»', async () => {
  go('?page=role-accountant&channel=НИБ&role=Предприниматель');
  await settle();
  assert.equal(pageParam(), 'role-accountant');
  const title = document.body.querySelector('.shell-head__title');
  assert.equal(title.textContent, 'Бухгалтер');
  assert.match(title.querySelector('.role-avatar').querySelector('img').src, /buhgalter/);
  assert.equal(new URLSearchParams(search()).get('role'), null, 'фильтр роли из ссылки снят');
  assert.equal(new URLSearchParams(search()).get('role-focus'), null, 'роль задаёт page');
  assert.ok(card('metric-big').querySelector('.card__body').textContent.trim().length > 0, 'positive control: карточки метрик нарисованы');
  assert.doesNotMatch(card('analysis').querySelector('.card__title').textContent, /Бухгалтер/, 'роль не повторяется в заголовке группы');
  assert.deepEqual(marks(), [], 'страница в проде — без метки');
});

test('переход между страницами ролей через меню снимает выбранный день: он относился к оценкам прежней роли', async () => {
  const link = (page) => document.getElementById('side-nav').querySelectorAll('.side-nav__link').find((node) => node.dataset.page === page);
  const open = async (page) => {
    link(page).dispatch('click', { button: 0, detail: 1, metaKey: false, ctrlKey: false, shiftKey: false });
    await settle();
  };
  go('?page=role-accountant&channel=НИБ&preset=month&from=2026-04-01&to=2026-04-30&focus=2026-04-08');
  await settle();
  assert.equal(new URLSearchParams(search()).get('focus'), '2026-04-08', 'positive control: день выбран');
  await open('role-owner');
  assert.equal(pageParam(), 'role-owner');
  assert.equal(new URLSearchParams(search()).get('focus'), null);
  assert.equal(new URLSearchParams(search()).get('channel'), 'НИБ', 'срез шапки переходит');
});

test('«Раскатки АБМ» — бета: страница открывается в обоих режимах, метка «Бета» у заголовка страницы', async () => {
  go('?page=features&channel=АБМ');
  await settle();
  assert.equal(pageParam(), 'features');
  assert.equal(titleTag(), 'Бета');
  assert.equal(card('feature-rollouts').querySelector('.card__status').querySelector('.tag'), null);
});

test('«Сравнение выборок» — бета, открыта в обоих режимах; отложенная «Роли 2» — ни в каком', async () => {
  for (const [page, shown] of [['rollout', true], ['roles2', false]]) {
    go(`?page=${page}`);
    /* `settle` ждёт и скрытые карточки: без пинов в фикстуре у «Сравнения выборок» остаётся скелет */
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(pageParam(), shown ? page : null, page);
  }
});

test('«Эмоции» и «Статистика обзвона» — только в режиме разработчика, «Путь до оценки» — бета', async () => {
  go('?page=analyst');
  await settle();
  for (const name of ['emotions', 'call-stats']) {
    assert.equal(card(name).hidden, !DEVELOPER, name);
    assert.equal(card(name).querySelector('.card__status')?.querySelector('.tag')?.textContent ?? null, DEVELOPER ? 'В разработке' : null, name);
  }
  assert.equal(card('rating-path').querySelector('.card__status').querySelector('.tag').textContent, 'Бета');
});
