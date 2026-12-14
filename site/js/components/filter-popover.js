/* Popover фильтра с draft и «Сбросить» / «Применить» — controls-period-filters, «Фильтры» */

import { toggleSelectedValue } from '../state/controls.js';
import { element } from '../ui/dom.js';
import { bindPopover, popoverPanel } from '../ui/popover.js';

/* Не `disabled`: пункт остаётся в порядке Tab, чтобы с клавиатуры было слышно причину */
function markUnavailable(option, input, name, text) {
  const reason = element('span', 'control-popover__reason', text);
  reason.id = `${input.id}-reason`;
  input.setAttribute('aria-disabled', 'true');
  input.setAttribute('aria-label', name);
  input.setAttribute('aria-describedby', reason.id);
  input.addEventListener('click', (event) => event.preventDefault());
  option.classList.add('control-popover__option--unavailable');
  option.append(reason);
}

function checkboxList({ optionId, title, options, unavailable, selected, optionLabel, onToggle }) {
  const list = element('fieldset', 'control-popover__choices');
  list.append(element('legend', 'visually-hidden', title));
  for (const [index, value] of options.entries()) {
    const option = element('label', 'control-popover__option');
    const input = element('input', 'control-popover__checkbox');
    input.type = 'checkbox';
    input.value = value;
    input.checked = selected.includes(value);
    input.id = `${optionId}-${index}`;
    option.append(input, element('span', null, optionLabel(value)));
    if (unavailable.has(value)) markUnavailable(option, input, optionLabel(value), unavailable.get(value));
    else input.addEventListener('change', () => onToggle(value));
    list.append(option);
  }
  return list;
}

function actionButton(className, text, onClick) {
  const button = element('button', className, text);
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}

/* `unavailable` — значения без выбора с причиной: Map(значение → причина) */
/* `inline: false` — panel вне `item` (таблица с прокруткой); без `returnFocus` фокус ставит вызывающий */
export function filterPopover({
  item, trigger, id, optionId = id, title, options = [], unavailable = new Map(), selected = [], optionLabel = (value) => value, choices = null,
  className = '', inline = true, returnFocus = false, onApply, onReset,
}) {
  let draft = [...selected];
  const panel = popoverPanel({ id, title, label: `Фильтр: ${title}`, className });
  panel.append(choices
    ? choices((values) => { draft = values; })
    : checkboxList({ optionId, title, options, unavailable, selected, optionLabel, onToggle: (value) => { draft = toggleSelectedValue(draft, value); } }));

  const actions = element('div', 'control-popover__actions');
  let close = () => {};
  actions.append(
    actionButton('control-popover__reset', 'Сбросить', () => {
      close(returnFocus);
      onReset();
    }),
    actionButton('control-popover__apply', 'Применить', () => {
      close(returnFocus);
      onApply(draft);
    }),
  );
  panel.append(actions);

  if (inline) item.append(panel);
  close = bindPopover(item, trigger, panel);
  return { panel, close };
}
