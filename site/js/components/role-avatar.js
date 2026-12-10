/* Портрет роли — круг; роль без портрета — круг с иконкой (J-166). Размер задаёт место: карточка роли, заголовок, меню */
import { element } from '../ui/dom.js';
import { icon } from '../ui/icons.js';

const ROLE_PORTRAITS = {
  'Альфа-Босс': 'img/roles/alfa-boss.webp',
  'Фин.эксперт': 'img/roles/fin-expert.webp',
  'Предприниматель': 'img/roles/predprinimatel.webp',
  'Бухгалтер': 'img/roles/buhgalter.webp',
};

/** Портрет роли; `className` — место в сетке хоста. Оформление: роль названа рядом текстом. */
export function roleAvatar(role, className = null) {
  const avatar = element('span', className ? `role-avatar ${className}` : 'role-avatar');
  const portrait = ROLE_PORTRAITS[role];
  if (portrait) {
    avatar.classList.add('role-avatar--portrait');
    const image = element('img', 'role-avatar__image');
    Object.assign(image, { src: portrait, alt: '', loading: 'lazy', decoding: 'async', width: 400, height: 400 });
    avatar.append(image);
  } else avatar.append(icon('users', 'role-avatar__icon'));
  return avatar;
}
