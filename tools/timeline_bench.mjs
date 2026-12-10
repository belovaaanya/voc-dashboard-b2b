/* Замер перетаскивания таймлайна «Динамики VOC» в headless Chrome — docs/ui-shell.md#скорость */

import { fileURLToPath } from 'node:url';

import { READY, ensureData, launchChrome, serveSite } from './visual_audit.mjs';
import { summarizeFrames, summarizeTrace } from './scroll_bench.mjs';

const CATEGORIES = ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink', 'benchmark'];
const THEMES = ['dark', 'light'];
const MEASURE_TIMEOUT_MS = 180_000;
const VALUE_FLAGS = ['--theme', '--width', '--height', '--runs', '--steps', '--interval', '--cpu'];

export function parseArgs(argv) {
  const args = { themes: ['dark'], width: 1600, height: 1000, runs: 2, steps: 40, interval: 16, cpu: 4, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i + 1];
    if (argv[i] === '--json') {
      args.json = true;
      continue;
    }
    if (!VALUE_FLAGS.includes(argv[i])) throw new Error(`Неизвестный аргумент: ${argv[i]}`);
    if (value === undefined) throw new Error(`${argv[i]}: нет значения`);
    if (argv[i] === '--theme') args.themes = value.split(',');
    else args[argv[i].slice(2)] = Number(value);
    i += 1;
  }
  for (const theme of args.themes) if (!THEMES.includes(theme)) throw new Error(`Неизвестная тема: ${theme}`);
  for (const key of ['width', 'height', 'runs', 'steps', 'interval', 'cpu']) {
    if (!(args[key] > 0)) throw new Error(`--${key}: нужно число > 0`);
  }
  return args;
}

/* На каждом кадре — отпечаток графика и URL: число разных значений за жест доказывает обновление во время drag, без вывода данных */
const RECORD = `(() => {
  window.__frames = [];
  window.__tasks = [];
  new PerformanceObserver((list) => window.__tasks.push(...list.getEntries().map(({ startTime, duration }) => ({ startTime, duration })))).observe({ type: 'longtask' });
  window.__charts = new Set();
  window.__urls = new Set();
  const chart = () => [...document.querySelectorAll('.chart-stage .chart-axis-label')].map((node) => node.textContent).join('|');
  let last = performance.now();
  const tick = (now) => {
    window.__frames.push({ at: now, interval: now - last });
    last = now;
    window.__charts.add(chart());
    window.__urls.add(location.search);
    if (window.__recording) requestAnimationFrame(tick);
  };
  window.__recording = true;
  window.__history = history.length;
  requestAnimationFrame((now) => { last = now; requestAnimationFrame(tick); });
})()`;
/* Кадры и долгие задачи жеста — до отпускания; отпускание (запись в историю и отложенные блоки) — отдельно */
const STOP = `(window.__recording = false, {
  frames: window.__frames.slice(2).filter(({ at }) => at <= window.__released).map(({ interval }) => interval),
  dragTasks: window.__tasks.filter(({ startTime }) => startTime < window.__released).map(({ duration }) => duration),
  dropTasks: window.__tasks.filter(({ startTime }) => startTime >= window.__released).map(({ duration }) => duration),
  charts: window.__charts.size, urls: window.__urls.size, entries: history.length - window.__history,
})`;
const HANDLE = `(() => {
  const handle = document.querySelector('.chart-timeline__handle[data-edge="to"]');
  handle.scrollIntoView({ block: 'center' });
  const svg = handle.ownerSVGElement.getBoundingClientRect();
  const box = handle.getBoundingClientRect();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, left: svg.left + 10 };
})()`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function dragRun(browser, args) {
  await browser.evaluate('window.scrollTo(0, 0)');
  const start = await browser.evaluate(HANDLE);
  await sleep(300);
  const mouse = (type, x, extra = {}) => browser.send('Input.dispatchMouseEvent', { type, x, y: start.y, button: 'left', buttons: 1, ...extra });
  const events = [];
  const collect = ({ value }) => events.push(...value);
  browser.on('Tracing.dataCollected', collect);
  const complete = new Promise((resolve) => browser.on('Tracing.tracingComplete', resolve));
  await browser.send('Tracing.start', { traceConfig: { includedCategories: CATEGORIES, excludedCategories: ['*'] }, transferMode: 'ReportEvents' });
  await browser.evaluate(RECORD);
  await mouse('mouseMoved', start.x, { buttons: 0, button: 'none' });
  await mouse('mousePressed', start.x, { clickCount: 1 });
  /* Ручка «до» идёт влево на половину пути до левого края: каждый шаг — новая дата */
  const distance = (start.x - start.left) / 2;
  for (let step = 1; step <= args.steps; step += 1) {
    await mouse('mouseMoved', start.x - distance * step / args.steps);
    await sleep(args.interval);
  }
  await browser.evaluate('window.__released = performance.now()');
  await mouse('mouseReleased', start.x - distance, { clickCount: 1, buttons: 0 });
  await browser.evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 300))))');
  const recorded = await browser.evaluate(STOP);
  await browser.send('Tracing.end');
  await complete;
  browser.off('Tracing.dataCollected', collect);
  const round = (value) => Math.round(value);
  return {
    ...summarizeFrames(recorded.frames),
    dragLongTasks: recorded.dragTasks.length, dragTaskMax: round(Math.max(0, ...recorded.dragTasks)),
    dropTaskMax: round(Math.max(0, ...recorded.dropTasks)), traceLongTasks: summarizeTrace(events).longTasks,
    charts: recorded.charts, urls: recorded.urls, entries: recorded.entries,
  };
}

async function measure(browser, origin, theme, args) {
  await browser.send('Page.enable');
  await browser.send('Emulation.setDeviceMetricsOverride', { width: args.width, height: args.height, deviceScaleFactor: 1, mobile: false });
  const { identifier } = await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: theme === 'light' ? "localStorage.setItem('voc.theme', 'light')" : "localStorage.removeItem('voc.theme')",
  });
  const runs = [];
  for (let run = 0; run < args.runs; run += 1) {
    await browser.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await browser.send('Page.navigate', { url: `${origin}/?page=voc` });
    await browser.evaluate(READY);
    await sleep(1500);
    await browser.send('Emulation.setCPUThrottlingRate', { rate: args.cpu });
    runs.push(await dragRun(browser, args));
  }
  await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  return { theme, runs };
}

function print(results, args) {
  console.log(`Drag ручки таймлайна: ${args.steps} шагов по ${args.interval} мс, ${args.width}×${args.height}, процессор ÷${args.cpu}`);
  for (const { theme, runs } of results) {
    runs.forEach((run, index) => console.log(`${theme} #${index + 1}: drag — кадров ${run.frames} · p50 ${run.frameP50} мс · p95 ${run.frameP95} мс · max ${run.frameMax} мс`
      + ` · задач > 50 мс ${run.dragLongTasks} (max ${run.dragTaskMax} мс) · отпускание — max задачи ${run.dropTaskMax} мс`
      + ` · состояний графика ${run.charts} · URL ${run.urls} · записей истории ${run.entries}`));
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  ensureData();
  const server = await serveSite();
  const results = [];
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    for (const theme of args.themes) {
      const browser = await launchChrome({ live: true });
      try {
        let timer;
        const timeout = new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`${theme}: замер не уложился в ${MEASURE_TIMEOUT_MS / 1000} с`)), MEASURE_TIMEOUT_MS);
        });
        results.push(await Promise.race([measure(browser, origin, theme, args), timeout]).finally(() => clearTimeout(timer)));
      } finally {
        await browser.close();
      }
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
  if (args.json) console.log(JSON.stringify(results, null, 2));
  else print(results, args);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
