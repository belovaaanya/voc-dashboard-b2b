/*
  Прокрутка внутри карточки переживает перерисовку блока: лента, календарь, карта и таблицы остаются там, где их
  оставили. Прокрученные узлы записывает один слушатель — перерисовка не обходит тело в поисках прокрутки
*/
const scrolled = new Set();
globalThis.document?.addEventListener?.('scroll', (event) => {
  if (event.target?.classList) scrolled.add(event.target);
}, { capture: true, passive: true });

/* Узел той же роли в новом содержимом: тот же класс и тот же порядковый номер среди таких узлов тела */
const keyOf = (body, node) => {
  if (node === body) return { selector: null, index: 0 };
  const selector = `.${[...node.classList].join('.')}`;
  return { selector, index: [...body.querySelectorAll(selector)].indexOf(node) };
};

/** Запоминает прокрутку тела и прокрученных областей в нём; возвращённая функция ставит её туда, где блок не выставил свою. */
export function keepScroll(body) {
  const saved = [];
  for (const node of scrolled) {
    if (!node.isConnected) scrolled.delete(node);
    else if (body && (node === body || body.contains(node)) && (node.scrollTop || node.scrollLeft) && (node === body || node.classList.length)) {
      saved.push({ ...keyOf(body, node), top: node.scrollTop, left: node.scrollLeft });
    }
  }
  if (!saved.length) return () => {};
  return () => {
    for (const { selector, index, top, left } of saved) {
      const node = selector ? body.querySelectorAll(selector)[index] : body;
      if (!node) continue;
      if (top && !node.scrollTop) node.scrollTop = top;
      if (left && !node.scrollLeft) node.scrollLeft = left;
      scrolled.add(node);
    }
  };
}
