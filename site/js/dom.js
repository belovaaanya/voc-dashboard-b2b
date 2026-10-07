/* Один помощник построения узлов на весь дашборд: блоки пишутся параллельно, и своя копия в каждом расходится. */

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/* Пропускает отсутствующие узлы: часть карточки не рисуется вовсе — нет плана, нет дельты */
export function appendAll(parent, ...nodes) {
  for (const node of nodes) {
    if (node) parent.append(node);
  }
  return parent;
}

/* Код в тесном месте (D-53): подсказка — на видимом коде, скрытом от screen reader, иначе подпись прочтётся ещё раз описанием; имя — из скрытого текста */
export function withFullLabel(node, full) {
  if (!full || node.textContent.includes(full)) return node;
  const shown = element('span');
  shown.title = full;
  shown.setAttribute('aria-hidden', 'true');
  shown.append(...node.childNodes);
  node.append(shown, element('span', 'visually-hidden', `${shown.textContent} — ${full}`));
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svgNode(tag, className, attributes = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  if (className) node.setAttribute('class', className);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}
