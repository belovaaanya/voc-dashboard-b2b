/* Сегментный переключатель (C-03): одна сборка на все табы дашборда — каналы, масштаб, виды, сортировки */

import { element } from '../dom.js';

const STEPS = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/* Перерисованный блок уносит нажатый таб из DOM: фокус получает выбранный таб того же переключателя в той же карточке */
function restoreFocus(host, label, tab) {
  if (tab.isConnected) return;
  const scope = host?.isConnected ? host : document;
  const group = [...scope.querySelectorAll('.segmented[role="tablist"]')].find((node) => node.getAttribute('aria-label') === label);
  group?.querySelector('[aria-selected="true"]')?.focus();
}

function targetIndex(key, index, count) {
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return STEPS[key] ? (index + STEPS[key] + count) % count : null;
}

/* Табы по образцу ARIA APG: в порядке Tab один выбранный таб, стрелки, Home и End сразу выбирают соседний */
export function segmented({ label, options, selected, onSelect, size = 'sm' }) {
  const group = element('div', size === 'lg' ? 'segmented segmented--lg' : 'segmented');
  group.setAttribute('role', 'tablist');
  group.setAttribute('aria-label', label);
  const focusable = options.some(({ value }) => value === selected) ? selected : options[0]?.value;
  const select = (value, tab) => {
    const host = group.closest('.card, #header');
    onSelect(value);
    restoreFocus(host, label, tab);
  };

  options.forEach((option, index) => {
    const tab = element('button', 'segmented__tab', option.label);
    tab.type = 'button';
    tab.dataset.label = option.label;
    tab.tabIndex = option.value === focusable ? 0 : -1;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(option.value === selected));
    tab.addEventListener('click', () => select(option.value, tab));
    tab.addEventListener('keydown', (event) => {
      const target = targetIndex(event.key, index, options.length);
      if (target === null) return;
      event.preventDefault();
      select(options[target].value, tab);
    });
    group.append(tab);
  });
  return group;
}
