/*
  Поле поиска блока: label с именем для screen reader и input type=search. Имя одно — скрытым текстом label,
  без aria-label поверх: он перекрывал бы label, и два имени расходились. Placeholder — пример запроса, не имя
*/

import { element } from '../ui/dom.js';

/** `onInput(value)` — на каждый ввод; поле возвращается вместе с input, чтобы вызывающий ставил в него фокус. */
export function searchField({ className, inputClass, label, placeholder, value = '', onInput }) {
  const field = element('label', className);
  const input = element('input', inputClass);
  input.type = 'search';
  input.placeholder = placeholder;
  input.value = value;
  input.addEventListener('input', () => onInput(input.value));
  field.append(element('span', 'visually-hidden', label), input);
  return { field, input };
}
