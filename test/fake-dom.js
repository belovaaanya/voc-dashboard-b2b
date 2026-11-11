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

class FakeText {
  constructor(text) {
    Object.assign(this, { textContent: text, children: [], attributes: {}, parentElement: null });
  }

  querySelectorAll() { return []; }
}

export class FakeElement {
  constructor(tag) {
    const properties = {};
    Object.assign(this, { tag, children: [], attributes: {}, listeners: {}, dataset: {}, parentElement: null });
    this.style = { setProperty: (name, value) => { properties[name] = value; }, getPropertyValue: (name) => properties[name] ?? '' };
  }

  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }

  /* Текст — дочерний узел, как в DOM: обёртка содержимого переносит и его */
  get textContent() { return this.children.map((child) => child.textContent).join(''); }

  set textContent(value) { this.replaceChildren(...(value ? [String(value)] : [])); }

  get childNodes() { return [...this.children]; }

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

  removeAttribute(name) { delete this.attributes[name]; }

  append(...nodes) {
    for (const node of nodes) {
      const child = typeof node === 'string' ? new FakeText(node) : node;
      if (child.parentElement) child.parentElement.children = child.parentElement.children.filter((other) => other !== child);
      child.parentElement = this;
      this.children.push(child);
    }
  }

  appendChild(node) {
    this.append(node);
    return node;
  }

  removeAttribute(name) { delete this.attributes[name]; }

  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this);
    this.parentElement = null;
  }

  replaceChildren(...nodes) {
    for (const node of this.children) node.parentElement = null;
    this.children = [];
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
    return this.children.flatMap((child) => [...(matches(child, selector) ? [child] : []), ...child.querySelectorAll(selector)]);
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
  return node instanceof FakeText ? node.textContent : node.children.map(readableText).join('');
}
