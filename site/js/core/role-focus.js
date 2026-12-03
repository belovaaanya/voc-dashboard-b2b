/*
  Страница «Роли 2»: одна роль выбрана, блоки главной считаются по её оценкам. Какие оценки у роли — договорённость
  `roleRule` страницы «VOC ролей». Методика — docs/blocks-role-focus.md
*/
import { ROLE_ORDER, roleRule } from './digest.js';
import { recentCache } from './recent.js';

/** Выбранная роль: из четырёх и с данными в выгрузке; иначе — первая такая (Предприниматель). */
export function focusedRole(requested, channel) {
  const available = ROLE_ORDER.filter((role) => !roleRule(channel, role).external);
  return available.includes(requested) ? requested : available[0];
}

const narrowed = recentCache(ROLE_ORDER.length * 2);

/** Оценки роли в канале; та же роль — тот же массив: кэши блоков живут по ссылке на срез. */
export function rowsOfRole(rows, channel, role) {
  return narrowed(rows, JSON.stringify([channel, role]), () => {
    const { match } = roleRule(channel, role);
    return rows.filter((row) => row.channel === channel && match(row));
  });
}
