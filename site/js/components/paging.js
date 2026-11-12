/*
  Порции списка: «Показать ещё» и «Скрыть» (blocks-antidrivers — Частотность). Одни на карту антидрайверов,
  проблемы и ленту прямой речи и таблицу детализации
*/

import { element } from '../ui/dom.js';

function pagingButton(className, text, { ariaLabel, controls, section }, onClick) {
  const button = element('button', className, text);
  button.type = 'button';
  if (section !== null) button.dataset.section = section;
  if (ariaLabel) button.setAttribute('aria-label', ariaLabel);
  if (controls) button.setAttribute('aria-controls', controls);
  button.addEventListener('click', onClick);
  return button;
}

/**
  Кнопки порции для `shown` из `total`: «Показать ещё», пока показаны не все, «Скрыть» — когда раскрыто больше
  первой порции (`collapsible`). `onMore` / `onCollapse` перерисовывают и возвращают узел для фокуса.
  После раскрытия клавиатурой фокус прокручивается в видимую область, после клика указателем — нет: позиция
  чтения добавленных строк сохраняется.
*/
export function pagingButtons({
  shown, total, page, collapsible = true, moreClass, collapseClass, moreLabel = '', collapseLabel = '', controls = '', section = null,
  onMore, onCollapse = () => null,
}) {
  const buttons = [];
  if (shown < total) {
    buttons.push(pagingButton(moreClass, 'Показать ещё', { ariaLabel: moreLabel, controls, section }, (event) => {
      onMore()?.focus({ preventScroll: event.detail !== 0 });
    }));
  }
  if (collapsible && shown > page) {
    buttons.push(pagingButton(collapseClass, 'Скрыть', { ariaLabel: collapseLabel, controls, section }, () => onCollapse()?.focus()));
  }
  return buttons;
}
