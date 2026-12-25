/* Весь main.js на минимальном DOM по фикстуре: поведение перерисовки страницы целиком, без браузера */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FakeElement, installFakeDocument } from '../fake-dom.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SITE = path.join(ROOT, 'site');

/** Минимальный браузер для main.js; `fixture` — без выгрузки `site/data`, `reference` и `ratings` правят справочник и оценки фикстуры, `hostname` — хост страницы. */
/* `search` — адрес при запуске; без него — «Главная» (роли канала) */
export function installBrowser({ fixture = true, reference = (value) => value, ratings = (value) => value, ratings21 = null, voc21 = true, period21 = null, hostname, search: initialSearch = '' } = {}) {
  const document = installFakeDocument();
  const hosts = {};
  const host = (id, parent = document.body) => {
    hosts[id] = new FakeElement('div');
    hosts[id].id = id;
    parent.append(hosts[id]);
    return hosts[id];
  };
  ['side-nav', 'page-title', 'header', 'page-meta', 'metrics', 'rail-top'].forEach((id) => host(id));
  /* J-40: график, антидрайверы и календарь — в слоте группы аналитики, main.js переносит их в карточку группы */
  const analysis = host('analysis');
  ['main', 'drivers', 'rail-main', 'problems'].forEach((id) => host(id, analysis));
  /* Таблица прямой речи — колонка только режима аналитика, отдельной карточкой */
  host('analyst-top');
  host('full');
  /* J-151: страницы дайджеста и ролей — свои слоты */
  ['digest-top', 'digest-segments', 'digest-dko', 'digest-side', 'roles', 'role-tiles', 'incidents', 'rollout', 'features', 'voc-compare'].forEach((id) => host(id));
  Object.assign(document, {
    getElementById: (id) => hosts[id] ?? null,
    documentElement: new FakeElement('html'),
    querySelector: (selector) => document.body.querySelector(selector),
    querySelectorAll: (selector) => document.body.querySelectorAll(selector),
    fonts: { ready: Promise.resolve() },
  });
  Object.assign(FakeElement.prototype, {
    insertBefore(node) { this.append(node); return node; },
    replaceWith(node) {
      const parent = this.parentElement;
      if (!parent) return;
      const index = parent.nodes.indexOf(this);
      node.remove?.();
      parent.nodes.splice(index, 1, node);
      node.parentElement = parent;
      this.parentElement = null;
    },
    animate() { return { finished: Promise.resolve(), cancel() {} }; },
    getAnimations() { return []; },
    scrollIntoView() {},
    hasAttribute(name) { return name in this.attributes; },
    toggleAttribute(name, force = !(name in this.attributes)) {
      if (force) this.attributes[name] = '';
      else delete this.attributes[name];
    },
  });
  const serialize = (node) => (node instanceof FakeElement
    ? `<${node.tag}${Object.entries(node.attributes).map(([name, value]) => ` ${name}="${value}"`).join('')}>${node.nodes.map(serialize).join('')}</${node.tag}>`
    : node.textContent);
  Object.defineProperty(FakeElement.prototype, 'innerHTML', { get() { return this.nodes.map(serialize).join(''); }, configurable: true });
  for (const name of ['offsetHeight', 'offsetWidth', 'clientWidth', 'clientHeight', 'scrollHeight', 'scrollWidth']) {
    Object.defineProperty(FakeElement.prototype, name, { get: () => 0, configurable: true });
  }

  /* Обе выгрузки оценок с теми же строками, пока `ratings21` не правит вторую: страницы ролей с VOC 2.1 в фикстуре не пусты */
  const withVoc21 = (manifest) => (!voc21 || manifest.period_21 ? manifest : { ...manifest, period_21: period21 ?? manifest.period,
    files: [...manifest.files, ...manifest.files.filter(({ role }) => role === 'ratings' || role === 'verbatim').map((file) => ({ ...file, role: `${file.role}-21`, ...(ratings21 && file.role === 'ratings' ? { name: `${file.name}#21` } : {}) }))] });
  let search = initialSearch;
  /* На локальном хосте каркас опрашивает приложение (обновление, данные) долгими таймерами: они не держат процесс теста */
  if (hostname && !globalThis.setTimeout.unrefsLong) {
    const plainTimeout = globalThis.setTimeout;
    globalThis.setTimeout = Object.assign((callback, ms, ...args) => {
      const timer = plainTimeout(callback, ms, ...args);
      if (ms > 1000) timer.unref?.();
      return timer;
    }, { unrefsLong: true });
  }
  const listeners = {};
  const navigate = (url) => { search = String(url).replace(/^[^?]*/, ''); };
  Object.assign(globalThis, {
    window: globalThis,
    Node: FakeElement,
    Element: FakeElement,
    HTMLElement: FakeElement,
    SVGElement: FakeElement,
    /* `hostname: 'localhost'` — локальный сайт start.sh: режим разработчика (core/features.js) */
    location: { get search() { return search; }, pathname: '/', hostname, reload() {} },
    history: { replaceState: (_state, _title, url) => navigate(url), pushState: (_state, _title, url) => navigate(url) },
    addEventListener: (type, listener) => (listeners[type] ??= []).push(listener),
    removeEventListener() {},
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (callback) => setTimeout(() => callback(performance.now()), 0),
    cancelAnimationFrame: clearTimeout,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    /* Без выгрузки загрузчик уходит на фикстуру; LLM-шлюза нет — «Главный вывод» расчётный */
    fetch: async (url) => {
      /* Локальный сайт start.sh явно подтверждает режим разработчика (tools/local_server.py) */
      if (hostname && String(url) === 'api/developer') return { ok: true, status: 200, json: async () => ({ developer: true }) };
      const text = fixture && String(url).startsWith('data/') ? null
        : await readFile(path.join(SITE, String(url).replace(/#21$/, '')), 'utf8').catch(() => null);
      const parse = () => (/manifest\.json$/.test(String(url)) ? withVoc21(JSON.parse(text)) : /\/reference\./.test(String(url)) ? reference(JSON.parse(text))
        : /#21$/.test(String(url)) ? ratings21(JSON.parse(text)) : /\/ratings\./.test(String(url)) ? ratings(JSON.parse(text)) : JSON.parse(text));
      return { ok: text !== null, status: text === null ? 404 : 200, json: async () => parse() };
    },
  });
  const go = (query) => {
    navigate(query);
    for (const listener of listeners.popstate ?? []) listener({});
  };
  return { document, go, search: () => search };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

/** Запускает main.js; `reference` правит справочник фикстуры, `settle` ждёт, пока не останется скелетов отложенных блоков. */
export async function startDashboard(options) {
  const browser = installBrowser(options);
  const { document } = browser;
  const pending = () => document.body.querySelectorAll('.state--loading').length > 0 || !document.body.querySelector('.card');
  const settle = async () => {
    for (let attempt = 0; attempt < 30000 && pending(); attempt += 1) await tick();
    for (let attempt = 0; attempt < 20; attempt += 1) await tick();
    if (pending()) throw new Error('дашборд не дошёл до отрисовки');
  };
  await import(pathToFileURL(path.join(SITE, 'js', 'main.js')));
  await settle();
  return { ...browser, settle };
}
