/* Ползунок числового порога: подпись и значение строкой, под ними нативный range — мышь, касание и клавиатура */

import { element } from '../ui/dom.js';

/**
 * `onInput` — каждый шаг перетаскивания, `onChange` — отпускание или шаг клавиатуры: запись в URL только там.
 * `setValue` обновляет ползунок на месте: пересборка узла прервала бы перетаскивание и унесла фокус.
 */
export function slider({ label, title, min, max, step, value, format, onInput, onChange }) {
  const field = element('label', 'slider');
  const shown = element('output', 'slider__value');
  const input = element('input', 'slider__input');
  input.type = 'range';
  Object.entries({ min, max, step }).forEach(([name, limit]) => input.setAttribute(name, String(limit)));
  input.setAttribute('aria-label', label);
  /* На самом поле — ещё и описание для screen reader: имя у него своё */
  if (title) field.title = input.title = title;
  shown.setAttribute('aria-hidden', 'true');
  const show = (next) => {
    shown.textContent = format(next);
    input.setAttribute('aria-valuetext', format(next));
    input.style.setProperty('--slider-fill', String((next - min) / (max - min)));
  };
  const setValue = (next) => {
    if (Number(input.value) !== next) input.value = String(next);
    show(next);
  };
  input.addEventListener('input', () => {
    show(Number(input.value));
    onInput(Number(input.value));
  });
  input.addEventListener('change', () => onChange(Number(input.value)));
  const head = element('span', 'slider__head');
  head.append(element('span', 'slider__label', label), shown);
  field.append(head, input);
  setValue(value);
  return { field, input, setValue };
}
