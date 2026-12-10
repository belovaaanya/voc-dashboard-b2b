/*
  Ссылка на страницу дашборда — настоящая ссылка с текущим срезом из адреса (меняется только `page`): в новой вкладке
  открывается тот же канал, период и фильтры; обычный клик переключает страницу без перезагрузки
*/

import { element } from '../ui/dom.js';
import { HOME_PAGE } from '../state/url-state.js';

export function pageHref(search, page) {
  const params = new URLSearchParams(search);
  if (page === HOME_PAGE) params.delete('page');
  else params.set('page', page);
  const query = params.toString();
  return query ? `?${query}` : '?';
}

/** Без `onNavigate` (меню до загрузки данных) и с модификатором клика ссылка переходит сама. */
export function pageLink(page, className, { onNavigate = null, current = null } = {}) {
  const link = element('a', className);
  link.href = pageHref(globalThis.location?.search ?? '', page);
  link.dataset.page = page;
  if (page === current) link.setAttribute('aria-current', 'page');
  link.addEventListener('click', (event) => {
    if (!onNavigate || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button === 1) return;
    event.preventDefault();
    if (page !== current) onNavigate(page);
  });
  return link;
}
