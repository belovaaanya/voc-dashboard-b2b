/* Панель «здесь пусто и почему» внутри блока (D-34); раскладку задаёт класс блока */

import { bindShortWords } from '../core/format.js';
import { element } from '../ui/dom.js';

/* J-43: строка служебного состояния — без висячего предлога, как заголовок (typography §5) */
export function stateText(kind, text) {
  return element('p', `state__${kind}`, bindShortWords(text));
}

/** `quiet` — тихая подпись в малом месте (портрет роли, график): без отступов абзаца и без role=status — это не событие. */
export function statusPanel(className, { title, detail = null, action = null, extra = [], quiet = false }) {
  const panel = element('div', quiet ? `${className} state--quiet` : className);
  if (!quiet) panel.setAttribute('role', 'status');
  panel.append(stateText('title', title));
  if (detail) panel.append(stateText('detail', detail));
  if (action) {
    const button = element('button', action.className, action.text);
    button.type = 'button';
    button.addEventListener('click', action.onClick);
    panel.append(button);
  }
  panel.append(...extra);
  return panel;
}

/** Строка «ничего не нашлось» во всю ширину таблицы; отступ и выравнивание задаёт класс блока. */
export function emptyTableRow(columns, text, className) {
  const row = element('tr');
  const cell = element('td', className, text);
  cell.colSpan = columns;
  row.append(cell);
  return row;
}
