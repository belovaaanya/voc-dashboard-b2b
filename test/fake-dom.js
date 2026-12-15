/* Минимальный DOM для поведенческих тестов: ровно то, что трогают компоненты, — без jsdom в зависимостях */
/* data-* — и атрибутом, и через dataset, как в DOM: селектор `[data-action="…"]` видит оба способа записи */
const attribute = (node, name) => node.attributes[name]
  ?? (name.startsWith('data-') ? node.dataset?.[name.slice(5).replace(/-(\w)/g, (_, letter) => letter.toUpperCase())] : undefined);
const matches = (node, selector) => selector.split(',').some((part) => {
  const classes = [...part.matchAll(/\.([\w-]+)/g)].map(([, name]) => name);
  const ids = [...part.matchAll(/#([\w-]+)/g)].map(([, name]) => name);
  const attributes = [...part.matchAll(/\[([\w-]+)="([^"]*)"\]/g)];
  /* `[data-x]` без значения — наличие атрибута */
  const present = [...part.matchAll(/\[([\w-]+)\]/g)].map(([, name]) => name);
  const own = (node.attributes.class ?? '').split(' ');
  return classes.every((name) => own.includes(name)) && ids.every((id) => node.attributes.id === id)
    && attributes.every(([, name, value]) => attribute(node, name) === value)
    && present.every((name) => attribute(node, name) !== undefined);
});

/* `children` как HTMLCollection: индекс, length, item() и перебор, без методов массива — `.at`, `.map` в DOM нет */
function htmlCollection(nodes) {
  const collection = Object.create(null);
  nodes.forEach((node, index) => { collection[index] = node; });
  return Object.freeze(Object.assign(collection, {
    length: nodes.length,
    item: (index) => nodes[index] ?? null,
    [Symbol.iterator]: () => nodes[Symbol.iterator](),
  }));
}

class FakeText {
  constructor(text) {
    Object.assign(this, { textContent: text, nodes: [], attributes: {}, parentElement: null });
  }

  get children() { return htmlCollection([]); }

  get childNodes() { return []; }

  querySelectorAll() { return []; }
}

export class FakeElement {
  constructor(tag) {
    const properties = {};
    Object.assign(this, { tag, nodes: [], attributes: {}, listeners: {}, dataset: {}, parentElement: null });
    this.style = {
      setProperty: (name, value) => { properties[name] = value; },
      getPropertyValue: (name) => properties[name] ?? '',
      removeProperty: (name) => { delete properties[name]; },
    };
  }

  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }

  /* Текст — дочерний узел, как в DOM: обёртка содержимого переносит и его */
  get textContent() { return this.nodes.map((child) => child.textContent).join(''); }

  set textContent(value) { this.replaceChildren(...(value ? [String(value)] : [])); }

  get childNodes() { return [...this.nodes]; }

  /* Только элементы, без текстовых узлов — как в DOM */
  get children() { return htmlCollection(this.nodes.filter((node) => node instanceof FakeElement)); }

  get firstElementChild() { return this.children[0] ?? null; }

  get lastElementChild() { return this.children[this.children.length - 1] ?? null; }

  get tHead() { return this.tag === 'table' ? [...this.children].find((child) => child.tag === 'thead') ?? null : undefined; }

  get cells() { return this.tag === 'tr' ? htmlCollection([...this.children].filter((child) => ['td', 'th'].includes(child.tag))) : undefined; }

  get classList() {
    const names = () => (this.attributes.class ?? '').split(' ').filter(Boolean);
    const write = (list) => { this.attributes.class = list.join(' '); };
    return {
      contains: (name) => names().includes(name),
      add: (...added) => write([...new Set([...names(), ...added])]),
      remove: (...removed) => write(names().filter((name) => !removed.includes(name))),
      toggle: (name, force = !names().includes(name)) => {
        write(force ? [...new Set([...names(), name])] : names().filter((other) => other !== name));
        return force;
      },
    };
  }

  set className(value) { this.attributes.class = value; }

  set id(value) { this.attributes.id = value; }

  setAttribute(name, value) { this.attributes[name] = String(value); }

  getAttribute(name) { return this.attributes[name] ?? null; }
  click() { return this.dispatch('click', { button: 0, detail: 1 }); }
  toggleAttribute(name, force = !this.hasAttribute(name)) {
    if (force) this.setAttribute(name, '');
    else this.removeAttribute(name);
    return force;
  }

  hasAttribute(name) { return attribute(this, name) !== undefined; }
  get tagName() { return this.tag.toUpperCase(); }

  removeAttribute(name) { delete this.attributes[name]; }

  append(...nodes) {
    for (const node of nodes) {
      const child = typeof node === 'string' ? new FakeText(node) : node;
      if (child.parentElement) child.parentElement.nodes = child.parentElement.nodes.filter((other) => other !== child);
      child.parentElement = this;
      this.nodes.push(child);
    }
  }

  appendChild(node) {
    this.append(node);
    return node;
  }

  removeAttribute(name) { delete this.attributes[name]; }

  before(...nodes) { this.insertSiblings(0, nodes); }

  after(...nodes) { this.insertSiblings(1, nodes); }

  insertSiblings(offset, nodes) {
    const parent = this.parentElement;
    const children = nodes.map((node) => (typeof node === 'string' ? new FakeText(node) : node));
    for (const child of children) if (child.parentElement) child.parentElement.nodes = child.parentElement.nodes.filter((other) => other !== child);
    parent.nodes.splice(parent.nodes.indexOf(this) + offset, 0, ...children);
    for (const child of children) child.parentElement = parent;
  }

  /* Размер текста SVG — по числу знаков, от собственных `x` и `y`: раскладки в node нет */
  getBBox() {
    const [x, y] = ['x', 'y'].map((name) => Number(this.getAttribute(name) ?? 0));
    const width = this.textContent.length * 7;
    return { x: this.getAttribute('text-anchor') === 'end' ? x - width : x, y, width, height: 12 };
  }

  remove() {
    if (this.parentElement) this.parentElement.nodes = this.parentElement.nodes.filter((child) => child !== this);
    this.parentElement = null;
  }

  prepend(...nodes) {
    const rest = this.nodes;
    this.nodes = [];
    this.append(...nodes);
    this.nodes.push(...rest);
  }

  replaceChildren(...nodes) {
    for (const node of this.nodes) node.parentElement = null;
    this.nodes = [];
    this.append(...nodes);
  }

  get isConnected() { return this === globalThis.document.body || Boolean(this.parentElement?.isConnected); }

  contains(node) {
    for (let current = node; current; current = current.parentElement) if (current === this) return true;
    return false;
  }

  closest(selector) {
    for (let node = this; node; node = node.parentElement) if (matches(node, selector)) return node;
    return null;
  }

  querySelectorAll(selector) {
    return this.nodes.flatMap((child) => [...(matches(child, selector) ? [child] : []), ...child.querySelectorAll(selector)]);
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }

  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }

  removeEventListener(type, listener) { this.listeners[type] = (this.listeners[type] ?? []).filter((item) => item !== listener); }

  dispatch(type, init = {}) {
    const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...init };
    for (const listener of this.listeners[type] ?? []) listener(event);
    return event;
  }

  focus() { globalThis.document.activeElement = this; }
}


export function installFakeDocument() {
  globalThis.document = {
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (namespace, tag) => new FakeElement(tag),
    body: new FakeElement('body'),
    activeElement: null,
    listeners: {},
    addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); },
    removeEventListener(type, listener) { this.listeners[type] = (this.listeners[type] ?? []).filter((other) => other !== listener); },
    dispatch(type, init = {}) { for (const listener of [...(this.listeners[type] ?? [])]) listener(init); },
  };
  return globalThis.document;
}

/** Текст узла со всеми потомками, как его прочтёт screen reader без aria-hidden. */
export function readableText(node) {
  if (node.attributes['aria-hidden'] === 'true') return '';
  return node instanceof FakeText ? node.textContent : node.nodes.map(readableText).join('');
}
