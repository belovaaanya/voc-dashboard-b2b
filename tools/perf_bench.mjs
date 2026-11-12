/* Замер JS дашборда без layout браузера, только время — docs/ui-shell.md#скорость */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');

/* Сценарии — переходы по URL, как назад/вперёд в браузере: каждый перестраивает весь дашборд */
export const SCENARIOS = [
  ['channel', '?channel=НИБ'],
  ['channel-back', '?channel=АБМ'],
  ['period', '?channel=АБМ&preset=custom&from=2026-04-01&to=2026-04-30'],
  ['filter', '?channel=АБМ&segment=ММБ'],
  ['focus', '?channel=АБМ&focus=2026-05-21'],
  ['repeat', '?channel=АБМ'],
];

function parseArgs(argv) {
  const args = { runs: 3, json: false, child: false, fixture: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--runs') args.runs = Number(argv[(i += 1)]);
    else if (argv[i] === '--json') args.json = true;
    else if (argv[i] === '--child') args.child = true;
    else if (argv[i] === '--fixture') args.fixture = true;
    else throw new Error(`Неизвестный аргумент: ${argv[i]}`);
  }
  if (!Number.isInteger(args.runs) || args.runs < 1) throw new Error('--runs: нужно целое число ≥ 1');
  return args;
}

async function installBrowser({ fixture }) {
  const { installFakeDocument, FakeElement } = await import(pathToFileURL(path.join(ROOT, 'test', 'fake-dom.js')));
  const document = installFakeDocument();
  const hosts = {};
  const host = (id, parent = document.body) => {
    hosts[id] = new FakeElement('div');
    hosts[id].id = id;
    parent.append(hosts[id]);
    return hosts[id];
  };
  ['side-nav', 'header', 'metrics', 'rail-top'].forEach((id) => host(id));
  /* J-40: график, антидрайверы и календарь — в слоте группы аналитики, main.js переносит их в карточку группы */
  const analysis = host('analysis');
  ['main', 'drivers', 'rail-main', 'problems'].forEach((id) => host(id, analysis));
  host('full', host('verbatim'));
  /* J-151: страницы дайджеста и ролей — свои слоты; на главной они скрыты и не считаются */
  ['digest-top', 'digest-segments', 'digest-dko', 'digest-side', 'roles'].forEach((id) => host(id));
  Object.assign(document, {
    getElementById: (id) => hosts[id] ?? null,
    documentElement: new FakeElement('html'),
    querySelector: (selector) => document.body.querySelector(selector),
    querySelectorAll: (selector) => document.body.querySelectorAll(selector),
    fonts: { ready: Promise.resolve() },
  });
  Object.assign(FakeElement.prototype, {
    removeEventListener() {},
    insertBefore(node) { this.append(node); return node; },
    replaceWith(node) {
      const parent = this.parentElement;
      if (!parent) return;
      const index = parent.children.indexOf(this);
      node.remove?.();
      parent.children.splice(index, 1, node);
      node.parentElement = parent;
      this.parentElement = null;
    },
    animate() { return { finished: Promise.resolve(), cancel() {} }; },
    scrollIntoView() {},
    hasAttribute(name) { return name in this.attributes; },
    toggleAttribute(name, force = !(name in this.attributes)) {
      if (force) this.attributes[name] = '';
      else delete this.attributes[name];
    },
  });
  for (const name of ['offsetHeight', 'offsetWidth', 'clientWidth', 'clientHeight', 'scrollHeight', 'scrollWidth']) {
    Object.defineProperty(FakeElement.prototype, name, { get: () => 0, configurable: true });
  }

  let search = '';
  const listeners = {};
  const navigate = (url) => { search = String(url).replace(/^[^?]*/, ''); };
  Object.assign(globalThis, {
    window: globalThis,
    Node: FakeElement,
    Element: FakeElement,
    HTMLElement: FakeElement,
    SVGElement: FakeElement,
    location: { get search() { return search; }, pathname: '/' },
    history: { replaceState: (_state, _title, url) => navigate(url), pushState: (_state, _title, url) => navigate(url) },
    addEventListener: (type, listener) => (listeners[type] ??= []).push(listener),
    removeEventListener() {},
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (callback) => setTimeout(() => callback(performance.now()), 0),
    cancelAnimationFrame: clearTimeout,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    /* LLM-шлюза нет: «Главный вывод» уходит в расчётный, сеть в замер не попадает */
    fetch: async (url) => {
      /* Без выгрузки загрузчик сам уходит на фикстуру, как на опубликованной странице */
      const text = fixture && String(url).startsWith('data/') ? null
        : await readFile(path.join(SITE, String(url)), 'utf8').catch(() => null);
      return { ok: text !== null, status: text === null ? 404 : 200, json: async () => JSON.parse(text) };
    },
  });

  const go = (query) => {
    navigate(query);
    for (const listener of listeners.popstate ?? []) listener({});
  };
  return { document, go };
}

async function measureOnce(options) {
  const { document, go } = await installBrowser(options);
  const pending = () => document.body.querySelectorAll('.state--loading').length > 0
    || !document.body.querySelector('.card');
  const errors = () => document.body.querySelectorAll('.state--error').length;

  const started = performance.now();
  await import(pathToFileURL(path.join(SITE, 'js', 'main.js')));
  /* paint — показан график, load — готово всё, включая отложенные блоки и прямую речь */
  const painted = () => {
    const chart = document.body.querySelector('.card--dynamics');
    return Boolean(chart) && !chart.querySelector('.state--loading');
  };
  let paint = null;
  for (let attempt = 0; attempt < 30000 && pending(); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    if (paint === null && painted()) paint = performance.now() - started;
  }
  if (pending()) throw new Error('дашборд не дошёл до отрисовки');
  const timings = { paint: paint ?? performance.now() - started, load: performance.now() - started };

  /* `<шаг>` — до обновления страницы, `<шаг>-full` — с отложенным кадром; его ошибки тоже считаются */
  for (const [name, query] of SCENARIOS) {
    const start = performance.now();
    go(query);
    timings[name] = performance.now() - start;
    for (let attempt = 0; attempt < 30000 && pending(); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 1));
    if (pending()) throw new Error(`${name}: отложенные блоки не дорисовались`);
    timings[`${name}-full`] = performance.now() - start;
    if (errors()) throw new Error(`${name}: блоков в состоянии ошибки: ${errors()}`);
  }
  if (errors()) throw new Error(`блоков в состоянии ошибки: ${errors()}`);
  return timings;
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.child) {
    process.stdout.write(JSON.stringify(await measureOnce(args)));
    return;
  }
  if (!args.fixture && !existsSync(path.join(SITE, 'data', 'manifest.json'))) {
    throw new Error('нет site/data/manifest.json — сначала python3 tools/xlsx_to_json.py');
  }
  /* Каждый прогон — новый процесс: кэши модулей прошлого прогона не должны ускорять следующий */
  const runs = [];
  for (let run = 0; run < args.runs; run += 1) {
    const flags = ['--child', ...(args.fixture ? ['--fixture'] : [])];
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...flags], { encoding: 'utf8', maxBuffer: 1 << 24 });
    if (child.status !== 0) throw new Error(child.stderr.trim().split('\n').slice(-3).join('\n'));
    runs.push(JSON.parse(child.stdout));
  }
  const result = Object.fromEntries(Object.keys(runs[0]).map((name) => [name, Math.round(median(runs.map((run) => run[name])))]));
  if (args.json) {
    console.log(JSON.stringify(result));
    return;
  }
  console.log(`медиана ${args.runs} прогонов, мс`);
  for (const [name, ms] of Object.entries(result)) console.log(`${name.padEnd(14)}${String(ms).padStart(6)}`);
}

main().catch((error) => {
  console.error(`Ошибка: ${error.message}`);
  process.exit(1);
});
