/*
  Компактная закреплённая шапка: строка заголовка ушла вверх — вместо фильтров имя страницы, канал и кнопка «Фильтры».
  Что видно, решают атрибуты `data-compact` и `data-filters-open` у `#header` (docs/ui-shell.md, «Компактная шапка»)
*/

import { element } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { closePopoverIn } from '../ui/popover.js';

const TOGGLE = '[data-action="header-filters"]';
const BAR_ID = 'header-filters';
const OPEN_POPOVER = '[aria-haspopup="dialog"][aria-expanded="true"]';
const FIRST_CONTROL = '[aria-selected="true"]';

/** Строка шапки: полная панель фильтров `bar` и компактный вид в том же месте; узлы живут между перерисовками. */
export function headerRow() {
  const row = element('div', 'shell-head__row');
  const compact = element('div', 'shell-head__compact');
  const page = element('span', 'shell-head__compact-page');
  const toggle = element('button', 'shell-head__compact-toggle');
  toggle.type = 'button';
  toggle.dataset.action = 'header-filters';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', BAR_ID);
  compact.append(page, toggle);
  const bar = element('div', 'shell-head__bar');
  bar.id = BAR_ID;
  row.append(compact, bar);

  const update = ({ name, marker = null, channel, count }) => {
    page.replaceChildren(...(marker ? [marker] : []), element('span', 'shell-head__compact-name', name), channel);
    const label = element('span', null, 'Фильтры');
    const chosen = count ? [element('span', 'visually-hidden', ', выбрано: '), element('span', 'shell-head__compact-count', String(count))] : [];
    toggle.replaceChildren(label, ...chosen, icon('chevron-down', 'shell-head__compact-icon'));
  };
  return { row, bar, update };
}

/** Фокус на контрол строки фильтров, а пока она свёрнута — на кнопку «Фильтры»: скрытый контрол фокус не примет. */
export function focusInBar(head, control) {
  const folded = head.closest('[data-compact]') && !head.closest('[data-filters-open]');
  (folded ? head.querySelector(TOGGLE) : control)?.focus();
}

/** Ведёт состояние шапки `host`; возвращает `setStuck` — прилипла ли она к верху окна. */
export function compactHeader(host, win = globalThis) {
  const { document } = win;
  let stuck = false;
  let open = false;
  let compact = false;
  let pressing = false;

  const bar = () => host.querySelector('.shell-head__bar');
  const toggle = () => host.querySelector(TOGGLE);
  const focusIn = (node) => Boolean(node?.contains(document.activeElement));

  /* Прокрутка не прячет строку, пока в ней открыто окно или не закончено нажатие: иначе пропали бы окно и клик */
  const held = () => stuck && !compact && (pressing || bar().querySelector(OPEN_POPOVER));
  const sync = () => {
    if (!bar() || held()) return;
    const barHadFocus = focusIn(bar());
    const toggleHadFocus = focusIn(toggle());
    compact = stuck;
    host.toggleAttribute('data-compact', compact);
    host.toggleAttribute('data-filters-open', compact && open);
    const expanded = String(compact && open);
    /* Запись того же значения снова разбудила бы MutationObserver — и так без конца */
    if (toggle().getAttribute('aria-expanded') !== expanded) toggle().setAttribute('aria-expanded', expanded);
    if (compact && !open && barHadFocus) toggle().focus({ preventScroll: true });
    else if (!compact && toggleHadFocus) bar().querySelector(FIRST_CONTROL)?.focus({ preventScroll: true });
  };

  const collapse = () => {
    if (!open) return;
    open = false;
    closePopoverIn(host);
    sync();
  };

  host.addEventListener('click', (event) => {
    if (!event.target.closest(TOGGLE)) return;
    closePopoverIn(host);
    open = !open;
    sync();
  });
  host.addEventListener('pointerdown', () => { pressing = true; }, true);
  /* click приходит после pointerup в той же задаче */
  const release = () => {
    if (!pressing) return;
    win.setTimeout(() => {
      pressing = false;
      sync();
    }, 0);
  };
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);
  document.addEventListener('pointerdown', (event) => {
    if (!host.contains(event.target)) collapse();
  });
  /* Safari не даёт нажатой кнопке фокус, поэтому Escape слушает документ: сначала закрывается окно фильтра, затем строка */
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !compact || !open) return;
    if (!closePopoverIn(host)) collapse();
  });
  /* Tab из раскрытой строки на страницу: строка не закрывает собой элемент с фокусом */
  host.addEventListener('focusout', ({ relatedTarget }) => {
    if (relatedTarget && !host.contains(relatedTarget)) collapse();
  });
  /* Окно фильтра закрылось или шапка перерисовалась — вид догоняет прокрутку */
  new win.MutationObserver(sync).observe(host, { subtree: true, childList: true, attributeFilter: ['aria-expanded'] });

  return (next) => {
    stuck = next;
    if (!stuck) open = false;
    sync();
  };
}
