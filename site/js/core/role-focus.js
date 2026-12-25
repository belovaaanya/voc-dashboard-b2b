/*
  Срез по роли: «Роли 2» и страницы ролей (docs/blocks-role-focus.md), фильтр «Роли» страницы «Сравнение выборок»
  (docs/blocks-rollout.md)
*/
import { inChannel, inRole } from './calc/filters.js';
import { ROLE_ORDER } from './digest.js';
import { recentCache } from './recent.js';

/** Выбранная роль — из четырёх; иначе — первая (Предприниматель). */
export const focusedRole = (requested) => (ROLE_ORDER.includes(requested) ? requested : ROLE_ORDER[0]);

const narrowed = recentCache(ROLE_ORDER.length * 4);

/** Оценки роли в канале. Та же роль — тот же массив: кэши блоков живут по ссылке на срез. */
export function rowsOfRole(rows, channel, role) {
  const query = { channel, role };
  return narrowed(rows, JSON.stringify([channel, role]), () => rows.filter((row) => inChannel(row, query) && inRole(row, query)));
}

export const NO_ROLE = 'Без роли';
const CHOICES = [...[...ROLE_ORDER].sort((left, right) => left.localeCompare(right, 'ru')), NO_ROLE];

const choiceDimension = (dimension) => ({
  ...dimension,
  cacheKey: 'role-choice',
  options: CHOICES,
  listed: CHOICES,
  values: (row) => (row.role ? [row.role] : [NO_ROLE]),
});

const chosen = recentCache(4);

/** Измерения, где в фильтре «Роли» — четыре роли «Главной» и «Без роли», а не все роли выгрузки. */
export function withRoleChoices(dimensions) {
  return chosen(dimensions, 'role', () => dimensions.map((dimension) => (dimension.key === 'role' ? choiceDimension(dimension) : dimension)));
}
