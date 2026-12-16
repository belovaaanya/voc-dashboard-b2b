/*
  Срез по роли там, где роль считается по договорённости `roleRule`, а не по колонке выгрузки: «Роли 2» и страницы ролей
  (docs/blocks-role-focus.md), фильтр «Роли» страницы «Сравнение выборок» (docs/blocks-rollout.md)
*/
import { ROLE_ORDER, markupRule, roleRule } from './digest.js';
import { recentCache } from './recent.js';

/** Выбранная роль: из четырёх и с данными в выгрузке; иначе — первая такая (Предприниматель). */
export function focusedRole(requested, channel) {
  const available = ROLE_ORDER.filter((role) => !roleRule(channel, role).external);
  return available.includes(requested) ? requested : available[0];
}

const narrowed = recentCache(ROLE_ORDER.length * 4);

/** Оценки роли в канале; `markup` — только по разметке роли (VOC 2.1). Та же роль — тот же массив: кэши блоков живут по ссылке на срез. */
export function rowsOfRole(rows, channel, role, { markup = false } = {}) {
  return narrowed(rows, JSON.stringify([channel, role, markup]), () => {
    const { match } = markup ? markupRule(role) : roleRule(channel, role);
    return rows.filter((row) => row.channel === channel && match(row));
  });
}

export const NO_ROLE = 'Без роли';
const CHOICES = [...[...ROLE_ORDER].sort((left, right) => left.localeCompare(right, 'ru')), NO_ROLE];

function ruleDimension(dimension, channel) {
  const rules = ROLE_ORDER.map((role) => [role, roleRule(channel, role)]);
  const unavailable = new Map(rules.filter(([, { external }]) => external).map(([role]) => [role, 'данные — в Кубе']));
  return {
    ...dimension,
    cacheKey: 'role-rule',
    options: CHOICES.filter((value) => !unavailable.has(value)),
    listed: CHOICES,
    unavailable,
    values: (row) => [...rules.filter(([, { match }]) => match(row)).map(([role]) => role), ...(row.role ? [] : [NO_ROLE])],
    /* Подсказка чипа: оценки СБ и КИБ без роли входят в оба пункта */
    hint: (value) => {
      if (value === NO_ROLE) return ['Без роли: оценки без роли во всех сегментах,', 'СБ и КИБ из них есть и у Фин.эксперта'];
      const { rule, special } = roleRule(channel, value);
      return special ? [`${value}:`, ...rule.flat()] : null;
    },
  };
}

const ruled = recentCache(4);

/** Измерения с фильтром «Роли» по договорённости 19.11: четыре роли и «Без роли»; нет ролей в канале — без изменений. */
export function withRoleRules(dimensions, channel) {
  return ruled(dimensions, channel, () => dimensions.map((dimension) => (dimension.key === 'role' ? ruleDimension(dimension, channel) : dimension)));
}
