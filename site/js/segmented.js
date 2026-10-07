/* Сегментный переключатель (C-03): одна сборка на все табы дашборда — каналы, масштаб, виды, сортировки */

import { element } from './dom.js';

/*
  Блок перерисовывается целиком, и нажатый таб пропадает из DOM: фокус переходит
  на выбранный таб нового переключателя с тем же aria-label
*/
function restoreFocus(label, tab) {
  if (tab.isConnected) return;
  const groups = [...document.querySelectorAll('.segmented[role="tablist"]')].filter((group) => group.getAttribute('aria-label') === label);
  groups.at(-1)?.querySelector('[aria-selected="true"]')?.focus();
}

export function segmented({ label, options, selected, onSelect, size = 'sm' }) {
  const group = element('div', size === 'lg' ? 'segmented segmented--lg' : 'segmented');
  group.setAttribute('role', 'tablist');
  group.setAttribute('aria-label', label);
  for (const option of options) {
    const tab = element('button', 'segmented__tab', option.label);
    tab.type = 'button';
    tab.dataset.label = option.label;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(option.value === selected));
    tab.addEventListener('click', () => {
      onSelect(option.value);
      restoreFocus(label, tab);
    });
    group.append(tab);
  }
  return group;
}
