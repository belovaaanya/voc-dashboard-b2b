/*
  Переключатель страниц ролей рядом с заголовком роли (встреча 9.12): четыре портрета, переход в один клик. Текущая роль —
  портрет в кольце (`aria-current`), имя её уже в заголовке; остальные приглушены, имя — в подсказке и доступном имени
*/

import { element } from '../ui/dom.js';
import { roleAvatar } from '../components/role-avatar.js';
import { hoverTooltip } from '../components/hover-tooltip.js';
import { ROLE_PAGES } from '../state/url-state.js';
import { pageLink } from './page-link.js';

export function roleSwitch(current, onNavigate) {
  const nav = element('nav', 'role-switch');
  nav.setAttribute('aria-label', 'Страницы ролей');
  for (const [page, role] of Object.entries(ROLE_PAGES)) {
    const link = pageLink(page, 'role-switch__item', { onNavigate, current });
    link.dataset.action = `role-switch-${page}`;
    link.setAttribute('aria-label', role);
    link.append(roleAvatar(role, 'role-switch__avatar'));
    if (page !== current) {
      hoverTooltip(link, [role]);
      /* Подсказка повторяет доступное имя — без описания screen reader не читает имя дважды */
      link.removeAttribute('aria-description');
    }
    nav.append(link);
  }
  return nav;
}
