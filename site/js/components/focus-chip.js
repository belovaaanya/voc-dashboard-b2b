/* Выбранная дата в шапке блока, который она сузила: текст даты и сброс одной кнопкой (`D-31`, `R-41`) */

import { element } from '../dom.js';
import { formatDate } from '../format.js';

export function focusChip(context, detail) {
  const date = formatDate(context.state.focus);
  const clear = element('button', 'focus-chip', `Дата ${date} ×`);
  clear.type = 'button';
  clear.dataset.action = 'focus-clear';
  clear.setAttribute('aria-label', [`Сбросить выбранную дату ${date}`, detail].filter(Boolean).join('. '));
  if (detail) clear.title = detail;
  clear.addEventListener('click', () => context.setState({ ...context.state, focus: null, detailEvent: null }));
  return clear;
}
