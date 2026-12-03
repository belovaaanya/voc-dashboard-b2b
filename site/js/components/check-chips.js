/* Чипы с галочкой: несколько независимых вариантов, каждый включается и выключается сам; один вариант из нескольких — `segmented` */

import { element } from '../ui/dom.js';

export const LAST_CHOICE_HINT = 'Хотя бы один вариант остаётся включённым';

function chip({ label, title, checked, locked = false, onToggle }) {
  const field = element('label', 'check-chip');
  const input = element('input', 'control-popover__checkbox');
  input.type = 'checkbox';
  input.checked = checked;
  input.disabled = locked;
  input.dataset.choice = label;
  const hint = locked ? LAST_CHOICE_HINT : title;
  if (hint) field.title = hint;
  input.addEventListener('change', () => {
    const host = input.closest('.card');
    onToggle();
    /* Перерисованный блок уносит галочку из DOM: фокус получает она же в новой разметке */
    if (!input.isConnected) [...(host?.querySelectorAll('.check-chip input') ?? [])].find((node) => node.dataset.choice === label && !node.disabled)?.focus();
  });
  field.append(input, element('span', 'check-chip__label', label));
  return field;
}

/**
 * `selected` — включённые значения, `onChange` получает новый список в порядке `options`. Последний включённый вариант не
 * выключается. `allLabel` — чип «включить всё»; выключенный, он оставляет первый вариант.
 */
export function checkChips({ label, caption, allLabel, options, selected, onChange }) {
  const group = element('div', 'check-chips');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  const values = options.map(({ value }) => value);
  const chosen = values.filter((value) => selected.includes(value));
  if (caption) {
    const text = element('span', 'check-chips__caption', caption);
    text.setAttribute('aria-hidden', 'true');
    group.append(text);
  }
  if (allLabel) {
    const all = chosen.length === values.length;
    group.append(chip({ label: allLabel, checked: all, onToggle: () => onChange(all ? values.slice(0, 1) : values) }));
  }
  for (const { value, label: name, title } of options) {
    const checked = chosen.includes(value);
    group.append(chip({
      label: name, title, checked, locked: checked && chosen.length === 1,
      onToggle: () => onChange(values.filter((other) => (other === value ? !checked : chosen.includes(other)))),
    }));
  }
  return group;
}
