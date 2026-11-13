/* Замер плавности прокрутки страницы в headless Chrome по trace DevTools — docs/ui-shell.md#скорость */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { READY, ensureData, launchChrome, serveSite } from './visual_audit.mjs';

const CATEGORIES = [
  'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame',
  'blink', 'cc', 'viz', 'gpu', 'benchmark',
];
const PAGES = { voc: '', digest: '?page=digest', roles: '?page=roles' };
const THEMES = ['dark', 'light'];
/* Кадр дольше полутора интервалов vsync — пропущенный кадр для глаза */
const LONG_FRAME_FACTOR = 1.5;
const LONG_TASK_MS = 50;
const SCROLLED_Y = 900;

export function parseArgs(argv) {
  const args = { pages: ['voc'], themes: THEMES, width: 1600, height: 1000, scale: 2, runs: 2, distance: 6000, speed: 3000, cpu: 1, json: false, shots: null };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i + 1];
    if (argv[i] === '--json') {
      args.json = true;
      continue;
    }
    if (argv[i] === '--page') args.pages = value.split(',');
    else if (argv[i] === '--theme') args.themes = value.split(',');
    else if (argv[i] === '--width') args.width = Number(value);
    else if (argv[i] === '--height') args.height = Number(value);
    else if (argv[i] === '--scale') args.scale = Number(value);
    else if (argv[i] === '--runs') args.runs = Number(value);
    else if (argv[i] === '--distance') args.distance = Number(value);
    else if (argv[i] === '--speed') args.speed = Number(value);
    else if (argv[i] === '--cpu') args.cpu = Number(value);
    else if (argv[i] === '--shots') args.shots = path.resolve(value);
    else throw new Error(`Неизвестный аргумент: ${argv[i]}`);
    i += 1;
  }
  for (const page of args.pages) if (!(page in PAGES)) throw new Error(`Неизвестная страница: ${page}`);
  for (const theme of args.themes) if (!THEMES.includes(theme)) throw new Error(`Неизвестная тема: ${theme}`);
  for (const key of ['width', 'height', 'scale', 'runs', 'distance', 'speed', 'cpu']) {
    if (!(args[key] > 0)) throw new Error(`--${key}: нужно число > 0`);
  }
  return args;
}

const quantile = (values, q) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
};
const round = (value) => Math.round(value * 10) / 10;

/* Поток рендерера страницы — тот CrRendererMain, где больше всего Paint: about:blank и служебные рендереры отбрасываются */
function rendererThreads(events) {
  const names = new Map();
  for (const event of events) {
    if (event.ph === 'M' && event.name === 'thread_name') names.set(`${event.pid}:${event.tid}`, event.args.name);
  }
  const paints = new Map();
  for (const event of events) {
    if (event.name === 'Paint' && names.get(`${event.pid}:${event.tid}`) === 'CrRendererMain') {
      paints.set(event.pid, (paints.get(event.pid) ?? 0) + 1);
    }
  }
  const [pid] = [...paints].sort((a, b) => b[1] - a[1])[0] ?? [];
  return { pid, nameOf: (event) => names.get(`${event.pid}:${event.tid}`) ?? '' };
}

/* Сводка trace: только длительности по именам событий, без содержимого страницы */
export function summarizeTrace(events) {
  const { pid, nameOf } = rendererThreads(events);
  const total = (name, thread) => events
    .filter((event) => event.pid === pid && event.name === name && event.ph === 'X' && (!thread || nameOf(event).startsWith(thread)))
    .reduce((sum, event) => sum + (event.dur ?? 0) / 1000, 0);
  const longTasks = events.filter((event) => event.pid === pid && event.name === 'RunTask' && event.ph === 'X'
    && nameOf(event) === 'CrRendererMain' && event.dur / 1000 > LONG_TASK_MS);
  /* Композиция и растр на GPU: размытие стекла и слои считаются здесь, а не в Paint */
  const gpuMs = events.filter((event) => event.name === 'GPUTask' && event.ph === 'X' && nameOf(event) === 'CrGpuMain')
    .reduce((sum, event) => sum + (event.dur ?? 0) / 1000, 0);
  const frames = events.filter((event) => event.name === 'PipelineReporter' && event.ph === 'b' && event.args?.chrome_frame_reporter);
  const states = frames.map((event) => event.args.chrome_frame_reporter.state);
  return {
    paintMs: round(total('Paint', 'CrRendererMain')),
    prePaintMs: round(total('PrePaint', 'CrRendererMain')),
    layoutMs: round(total('Layout', 'CrRendererMain')),
    styleMs: round(total('UpdateLayoutTree', 'CrRendererMain')),
    rasterMs: round(total('RasterTask')),
    gpuMs: round(gpuMs),
    paintCount: events.filter((event) => event.pid === pid && event.name === 'Paint' && event.ph === 'X').length,
    longTasks: longTasks.length,
    framesPresented: states.filter((state) => state?.startsWith('STATE_PRESENTED')).length,
    framesDropped: states.filter((state) => state === 'STATE_DROPPED').length,
  };
}

/* Интервалы rAF за время прокрутки: p95 и число кадров дольше полутора интервалов vsync */
export function summarizeFrames(intervals) {
  const vsync = quantile(intervals, 0.5);
  return {
    frames: intervals.length,
    frameP50: round(vsync),
    frameP95: round(quantile(intervals, 0.95)),
    frameMax: round(Math.max(0, ...intervals)),
    longFrames: intervals.filter((interval) => interval > vsync * LONG_FRAME_FACTOR).length,
  };
}

const RECORD_FRAMES = `(() => {
  window.__frames = [];
  let last = performance.now();
  const tick = (now) => {
    window.__frames.push(now - last);
    last = now;
    if (window.__recording) requestAnimationFrame(tick);
  };
  window.__recording = true;
  requestAnimationFrame((now) => { last = now; requestAnimationFrame(tick); });
})()`;

async function traced(browser, action) {
  const events = [];
  browser.on('Tracing.dataCollected', ({ value }) => events.push(...value));
  const complete = new Promise((resolve) => browser.on('Tracing.tracingComplete', resolve));
  await browser.send('Tracing.start', { traceConfig: { includedCategories: CATEGORIES, excludedCategories: ['*'] }, transferMode: 'ReportEvents' });
  await action();
  await browser.send('Tracing.end');
  await complete;
  return events;
}

async function scrollRun(browser, args) {
  await browser.evaluate('window.scrollTo(0, 0)');
  await browser.evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  let intervals = [];
  const events = await traced(browser, async () => {
    await browser.evaluate(RECORD_FRAMES);
    const gesture = { x: Math.round(args.width / 2), y: Math.round(args.height / 2), gestureSourceType: 'mouse', speed: args.speed };
    await browser.send('Input.synthesizeScrollGesture', { ...gesture, yDistance: -args.distance });
    await browser.send('Input.synthesizeScrollGesture', { ...gesture, yDistance: args.distance });
    intervals = await browser.evaluate('(window.__recording = false, window.__frames.slice(2))');
  });
  return { ...summarizeFrames(intervals), ...summarizeTrace(events) };
}

/* Медиана по прогонам: одиночный прогон шумит от фоновой нагрузки машины */
function median(runs) {
  return Object.fromEntries(Object.keys(runs[0]).map((key) => [key, quantile(runs.map((run) => run[key]), 0.5)]));
}

async function measure(browser, origin, page, theme, args) {
  await browser.send('Page.enable');
  await browser.send('Emulation.setDeviceMetricsOverride', { width: args.width, height: args.height, deviceScaleFactor: args.scale, mobile: false });
  await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const { identifier } = await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: theme === 'light' ? "localStorage.setItem('voc.theme', 'light')" : "localStorage.removeItem('voc.theme')",
  });
  await browser.send('Page.navigate', { url: `${origin}/${PAGES[page]}` });
  await browser.evaluate(READY);
  await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  /* Догрузка текстов и отложенные блоки не должны попасть в замер прокрутки */
  await new Promise((resolve) => setTimeout(resolve, 1500));
  /* Снимки в покое — у верха страницы и с прилипшей шапкой: прокрутка не должна менять вид стекла и подсветки */
  for (const [name, y] of args.shots ? [['top', 0], ['scrolled', SCROLLED_Y]] : []) {
    await browser.evaluate(`window.scrollTo(0, ${y})`);
    await browser.evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const { data } = await browser.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(path.join(args.shots, `${page}-${theme}-${name}.png`), Buffer.from(data, 'base64'));
  }
  /* Замедленный процессор — как на слабом ноутбуке: работа главного потока на кадре прокрутки видна в длинных кадрах */
  await browser.send('Emulation.setCPUThrottlingRate', { rate: args.cpu });
  const runs = [];
  for (let run = 0; run < args.runs; run += 1) runs.push(await scrollRun(browser, args));
  return { page, theme, ...median(runs) };
}

const COLUMNS = [
  ['frameP95', 'p95 кадра, мс'], ['longFrames', 'длинных кадров'], ['framesDropped', 'пропущено'], ['paintMs', 'Paint, мс'],
  ['paintCount', 'Paint, раз'], ['rasterMs', 'растр, мс'], ['gpuMs', 'GPU, мс'], ['longTasks', 'долгих задач'],
];

function print(results, args) {
  console.log(`Прокрутка ${args.distance} px вниз и вверх, ${args.speed} px/с, ${args.width}×${args.height} @${args.scale}x, процессор ÷${args.cpu}, медиана ${args.runs} прогонов`);
  for (const result of results) {
    console.log(`${result.page} · ${result.theme}: ${COLUMNS.map(([key, label]) => `${label} ${result[key]}`).join(' · ')}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  ensureData();
  if (args.shots) await mkdir(args.shots, { recursive: true });
  const server = await serveSite();
  const results = [];
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    for (const theme of args.themes) {
      for (const page of args.pages) {
        /* Новый Chrome на каждый замер: кэш растра прошлой страницы не помогает следующей */
        const browser = await launchChrome({ live: true });
        try {
          results.push(await measure(browser, origin, page, theme, args));
        } finally {
          await browser.close();
        }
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
